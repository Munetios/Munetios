'use strict';
// Automatic captions, generated on SuperVidPlayer servers only:
// 1. extract audio (FFmpeg)  2. analyze loudness  3. detect sound events (local AudioSet model)
// 4. transcribe with word timestamps (local Whisper)  5. detect language  6. drop hallucinations
// 7. group words into progressively revealed cues  8. add sound-event tags as instant cues.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { captionSpeechModel, audioEventModel, configured } = require('./svp-models');
const run = promisify(execFile);
const { fixBrandWords } = require('./svp-brand-words');
const { timedWords, completeTranscript, mergeWindowWords, wordKey } = require('./svp-caption-words');

const whisperLanguages = { ar: 'arabic', da: 'danish', de: 'german', el: 'greek', en: 'english', es: 'spanish', fr: 'french', he: 'hebrew', hi: 'hindi', id: 'indonesian', it: 'italian', ja: 'japanese', ko: 'korean', nl: 'dutch', no: 'norwegian', pl: 'polish', pt: 'portuguese', ru: 'russian', sv: 'swedish', th: 'thai', tr: 'turkish', uk: 'ukrainian', vi: 'vietnamese', zh: 'chinese' };
const windowSeconds = 30;
const contextSeconds = 3;
const stepSeconds = windowSeconds - 2 * contextSeconds;
const sampleRate = 16000;

async function audioWindow(input, start, length) {
  const { stdout } = await run(process.env.FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-loglevel', 'error', '-ss', String(start), '-i', input, '-t', String(length), '-map', '0:a:0', '-af', 'aresample=16000:async=1:first_pts=0', '-ac', '1', '-f', 'f32le', 'pipe:1'],
    { encoding: 'buffer', windowsHide: true, maxBuffer: Math.ceil(length * sampleRate * 4 * 1.1) + 1024, timeout: 120000 });
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength));
}
function rms(samples, from = 0, to = samples.length) {
  let sum = 0;
  for (let index = from; index < to; index++) sum += samples[index] * samples[index];
  return to > from ? Math.sqrt(sum / (to - from)) : 0;
}

// AudioSet labels -> caption tags. Combination rules keep ambiguous events out.
const single = [
  [/^(?:Applause|Clapping)$/, '[Applause]'], [/^Cheering$/, '[Cheering]'], [/^(?:Crowd|Hubbub, speech noise, speech babble)$/, '[Crowd Noise]'],
  [/^(?:Screaming|Yell|Shout)$/, '[Screaming]'], [/^(?:Laughter|Giggle|Chuckle, chortle|Belly laugh|Baby laughter|Snicker)$/, '[Laughing]'],
  [/^Cough$/, '[Coughing]'], [/^Whispering$/, '[Whispering]'], [/^Sigh$/, '[Sighing]'], [/^(?:Crying, sobbing|Baby cry, infant cry|Whimper|Wail, moan)$/, '[Crying]'],
  [/^Gasp$/, '[Gasps]'], [/^Walk, footsteps$/, '[Footsteps]'], [/^(?:Thunder|Thunderstorm)$/, '[Thunder]'], [/^(?:Rain|Raindrop|Rain on surface)$/, '[Rain]'],
  [/^(?:Wind|Wind noise \(microphone\))$/, '[Wind]'], [/^(?:Explosion|Boom)$/, '[Explosion]'], [/^Knock$/, '[Knocking]'],
  [/^(?:Telephone bell ringing|Ringtone|Doorbell|Alarm clock|Telephone)$/, '[Ringing]'],
];
const musicLabel = /^(?:Music|Musical instrument|.* music|Song|Orchestra|Piano|Guitar|Electric guitar|Acoustic guitar|Violin, fiddle|Synthesizer|Keyboard \(musical\)|Bass guitar|Drum kit|Brass instrument|Plucked string instrument|Bowed string instrument)$/;
const beatLabel = /^(?:Drum machine|Drum|Drum kit|Bass drum|Snare drum|Hip hop music|Electronic music|Techno|Dubstep|House music|Drum and bass|Beatboxing|Trap music)$/;
const instrumentLabel = /^(?:Piano|Guitar|Electric guitar|Acoustic guitar|Violin, fiddle|Orchestra|Synthesizer|Brass instrument|Bowed string instrument|Plucked string instrument|Harp|Flute|Saxophone|Cello)$/;
const singingLabel = /^(?:Singing|Choir|Vocal music|Male singing|Female singing|Child singing|Rapping|A capella)$/;
const praiseContext = /^(?:Gospel music|Christian music|Chant|Choir|Hymn)$/;
const speechLabel = /^(?:Speech|Male speech, man speaking|Female speech, woman speaking|Child speech, kid speaking|Conversation|Narration, monologue)$/;
const noiseLabel = /^(?:Static|White noise|Hum|Noise|Environmental noise|Mains hum|Pink noise)$/;

function tagsFor(labels) {
  const score = pattern => Math.max(0, ...labels.filter(item => pattern.test(item.label)).map(item => item.score));
  const has = (name, minimum = 0.3) => labels.some(item => item.label === name && item.score >= minimum);
  const tags = new Set();
  const music = score(musicLabel), singing = score(singingLabel), speech = score(speechLabel);
  if (music >= 0.4) {
    if (score(beatLabel) >= 0.3) tags.add('[Music Beat]');
    else if (singing < 0.2 && speech < 0.2 && score(instrumentLabel) >= 0.3) tags.add('[Instrumental Music]');
    else tags.add('[Music]');
  }
  for (const [pattern, tag] of single) if (score(pattern) >= 0.35) tags.add(tag);
  if (has('Door') && (has('Slam', 0.25))) tags.add('[Door Closes]');
  if (has('Door') && has('Creak', 0.25) && !tags.has('[Door Closes]')) tags.add('[Door Opens]');
  // Praise: worship context (gospel, choir, chant) changes what cheering or applause means
  if (score(praiseContext) >= 0.3 && (tags.has('[Cheering]') || tags.has('[Applause]') || tags.has('[Crowd Noise]'))) {
    tags.delete('[Cheering]'); tags.delete('[Crowd Noise]'); tags.add('[Praise]');
  }
  if (!tags.size && speech < 0.2 && score(noiseLabel) >= 0.5) tags.add('[Background Noise]');
  return { tags, music, singing, speech };
}

function detectLanguage(text) {
  const sample = String(text || '').slice(0, 4000);
  const scripts = [[/[가-힯]/g, 'ko'], [/[぀-ヿ]/g, 'ja'], [/[一-鿿]/g, 'zh'], [/[؀-ۿ]/g, 'ar'], [/[ऀ-ॿ]/g, 'hi'], [/[Ѐ-ӿ]/g, 'ru'], [/[Ͱ-Ͽ]/g, 'el'], [/[֐-׿]/g, 'he'], [/[฀-๿]/g, 'th']];
  const letters = sample.replace(/[^\p{L}]/gu, '').length || 1;
  for (const [pattern, code] of scripts) if ((sample.match(pattern)?.length || 0) / letters > 0.3) return code;
  const words = sample.toLowerCase().match(/\p{L}+/gu) || [];
  const stop = {
    en: 'the and is you that it to of in this for with on are be have not was',
    es: 'el la de que y en los se del las por un para con una es no lo',
    fr: 'le la les de et des est que un une pour pas qui dans vous je',
    de: 'der die und das ist nicht ich ein eine zu mit den sie es auf',
    it: 'il di che la è e un per non una sono del con mi le',
    pt: 'o de que e do da não um uma para com os é se você',
    nl: 'de het een en van is dat niet ik je op te met zijn',
    pl: 'i nie w się na że to jest z do jak co tak',
    tr: 've bir bu da de ne için çok ben ama gibi',
    sv: 'och att det är som en på jag inte med för av',
    id: 'yang dan di itu ini dengan untuk tidak dari ada saya',
  };
  let best = null, bestScore = 0;
  for (const [code, list] of Object.entries(stop)) {
    const set = new Set(list.split(' '));
    const hits = words.filter(word => set.has(word)).length;
    if (hits > bestScore) { best = code; bestScore = hits; }
  }
  return bestScore >= 2 ? best : null;
}

const hallucinations = /^(?:thank you\.?|thanks for watching!?|please subscribe\.?|subtitles by.*|♪+|\[music\]|\(music\)|you)$/i;
const sentenceEnd = /[.!?。！？]$/;

function groupWords(words) {
  const cues = [];
  let current = null;
  for (const word of words) {
    const last = current?.words.at(-1);
    const length = current ? current.text.length + 1 + word.text.length : 0;
    if (current && (word.start - last.end > 1.2 || length > 84 || word.end - current.start > 7 || (sentenceEnd.test(last.text) && current.text.length > 30))) {
      cues.push(current); current = null;
    }
    if (!current) current = { start: word.start, end: word.end, text: word.text, words: [word] };
    else {
      current.words.push(word);
      current.text += (/^[,.!?;:%)\]}…'’]/.test(word.text) ? '' : ' ') + word.text;
      current.end = Math.max(current.end, word.end);
    }
  }
  if (current) cues.push(current);
  return cues;
}

function alignAfterSilence(words, audio, offset) {
  const frame = 0.02;
  const samples = sampleRate * frame;
  const energy = [];
  for (let start = 0; start < audio.length; start += samples) {
    energy.push(rms(audio, start, Math.min(audio.length, start + samples)));
  }
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    const at = Math.round((word.start - offset) / frame);
    const end = Math.min(energy.length, Math.ceil((word.end - offset) / frame));
    const previous = words[index - 1];
    if (previous && word.start - previous.end < 0.16) continue;
    const floor = Math.max(0, previous ? Math.ceil((previous.end - offset) / frame) : 0, at - 12);
    const level = Math.max(0.0005, Math.max(0, ...energy.slice(at, end)) * 0.035);
    const active = point => energy[point] >= level;
    if (!active(at) && !energy.slice(Math.max(0, at - 5), at).some(value => value >= level)) {
      for (let point = at; point + 2 < end; point++) {
        if (!active(point) || !active(point + 1) && !active(point + 2)) continue;
        word.start = Math.max(word.start, offset + Math.max(at, point - 1) * frame);
        break;
      }
    } else {
      for (let point = at - 1; point >= Math.max(5, floor); point--) {
        if (!active(point) || energy.slice(point - 5, point).some(value => value >= level)) continue;
        word.start = offset + point * frame;
        break;
      }
    }
  }
}

// Merge per-window tags into spans; one instant cue per span (never repeated every second)
function eventCues(windows) {
  const open = new Map(), cues = [];
  const close = (tag, span) => cues.push({ start: span.start, end: Math.min(span.end, span.start + 4), text: tag, event: true });
  for (const window of windows) {
    for (const [tag, span] of open) if (!window.tags.has(tag)) { if (window.start - span.end > 3) { close(tag, span); open.delete(tag); } }
    for (const tag of window.tags) {
      const span = open.get(tag);
      if (span) span.end = window.end;
      else open.set(tag, { start: window.start, end: window.end });
    }
  }
  for (const [tag, span] of open) close(tag, span);
  return cues;
}

async function generateCaptions(input, { duration, language, onProgress = async () => {}, isCancelled = () => false }) {
  if (!(duration > 0)) return { state: 'no_speech', cues: [], language: null };
  await onProgress(0.01);
  const speech = await captionSpeechModel();
  let events = null;
  if (configured('audioEvents')) {
    try { events = await audioEventModel(); }
    catch (error) { console.error('SuperVidPlayer audio events unavailable:', error.code || error.message); }
  }
  const forced = whisperLanguages[String(language || '').split('-')[0]] ? String(language).split('-')[0] : null;
  const words = [], windows = [];

  for (let start = 0; start < duration; start += stepSeconds) {
    if (isCancelled()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    const end = Math.min(duration, start + stepSeconds);
    const offset = Math.max(0, start - contextSeconds);
    const audio = await audioWindow(input, offset, Math.min(duration, end + contextSeconds) - offset);
    let amplitude = 0;
    for (const sample of audio) amplitude = Math.max(amplitude, Math.abs(sample));
    const originalLoudness = rms(audio);
    let gain = 1;
    if (amplitude > 0.000001 && originalLoudness > 0 && originalLoudness < 0.04) {
      gain = Math.min(0.04 / originalLoudness, 0.95 / amplitude);
      for (let i = 0; i < audio.length; i++) audio[i] *= gain;
    }
    const loudness = rms(audio);
    // Sound events on 3-second windows
    if (events && loudness > 0.0005) {
      const coreStart = Math.round((start - offset) * sampleRate);
      const coreEnd = Math.min(audio.length, Math.round((end - offset) * sampleRate));
      for (let index = coreStart; index < coreEnd; index += sampleRate * 3) {
        if (isCancelled()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
        const slice = audio.subarray(index, Math.min(coreEnd, index + sampleRate * 3));
        if (slice.length < sampleRate || rms(slice) < 0.0005) continue;
        try {
          const labels = await events(slice, { top_k: 12 });
          const result = tagsFor(labels);
          windows.push({ start: offset + index / sampleRate, end: offset + (index + slice.length) / sampleRate, ...result, loudness: rms(slice) / gain });
        } catch (error) {
          console.error('SuperVidPlayer audio events unavailable:', error.code || error.message);
          events = null;
          break;
        }
      }
    }
    // Sound classification can identify background music, but it cannot veto overlapping dialogue.
    if (loudness > 0.0003) {
      const options = { task: 'transcribe', return_timestamps: 'word', do_sample: false };
      if (forced) options.language = whisperLanguages[forced];
      const result = await speech(audio, options);
      const seconds = audio.length / sampleRate;
      let candidates = timedWords(result.chunks || [], seconds, offset);
      const transcript = String(result.text || '').trim();
      if (wordKey(transcript) && wordKey(transcript) !== candidates.map(word => wordKey(word.text)).join('')) {
        if (isCancelled()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
        const segments = await speech(audio, { ...options, return_timestamps: true });
        candidates = completeTranscript(transcript, candidates, seconds, offset, timedWords(segments.chunks || [], seconds, offset));
      }
      alignAfterSilence(candidates, audio, offset);
      const spoken = candidates.filter(word => {
        if (!hallucinations.test(word.text)) return true;
        const from = Math.max(0, Math.floor((word.start - offset - 0.08) * sampleRate));
        const to = Math.min(audio.length, Math.ceil((word.end - offset + 0.08) * sampleRate));
        return rms(audio, from, to) > 0.0003;
      });
      mergeWindowWords(words, spoken, offset);
    }
    await onProgress(Math.min(0.97, end / duration));
  }
  // Whisper misspells brand names it doesn't know (Munetios -> "monetreos")
  const cues = groupWords(fixBrandWords(words));
  const transcript = cues.map(cue => cue.text).join(' ');
  // Speech the model heard but couldn't transcribe
  for (const window of windows) {
    if (window.speech < 0.5 || cues.some(cue => cue.start < window.end && cue.end > window.start)) continue;
    window.tags.add(window.loudness < 0.003 ? '[Inaudible]' : '[Unclear Speech]');
  }
  const tagCues = eventCues(windows);
  if (!cues.length && !tagCues.length) return { state: 'no_speech', cues: [], language: null, soundEvents: Boolean(events) };
  const detected = forced || detectLanguage(transcript) || (cues.length ? null : 'zxx');
  const all = [...cues, ...tagCues].sort((a, b) => a.start - b.start || a.end - b.end);
  return { state: 'done', cues: all, language: detected || 'und', soundEvents: Boolean(events) };
}

// Chapters from the transcript: boundaries at long pauses, titles from the words spoken there
function automaticChapters(cues, duration) {
  const speech = (cues || []).filter(cue => !cue.event && cue.text);
  if (!(duration >= 180) || speech.length < 6) return [];
  const minimum = Math.max(30, duration / 20);
  const chapters = [{ start: 0, cue: speech[0] }];
  const gaps = [];
  for (let index = 1; index < speech.length; index++) gaps.push({ gap: speech[index].start - speech[index - 1].end, cue: speech[index] });
  gaps.sort((a, b) => b.gap - a.gap);
  for (const { gap, cue } of gaps) {
    if (gap < 2.5) break;
    if (chapters.every(item => Math.abs(item.start - cue.start) >= minimum) && duration - cue.start >= minimum) chapters.push({ start: cue.start, cue });
  }
  if (chapters.length < 3) return [];
  return chapters.sort((a, b) => a.start - b.start).map(({ start, cue }) => {
    let title = cue.text.split(/(?<=[.!?。！？])\s/)[0].trim();
    if (title.length > 60) title = title.slice(0, 60).replace(/\s+\S*$/, '') + '…';
    return { start: Math.floor(start), title, automatic: true };
  });
}

module.exports = { generateCaptions, automaticChapters, groupWords, detectLanguage, tagsFor, eventCues, whisperLanguages };
