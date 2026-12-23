'use strict';
// FFmpeg runner with progress reporting, plus encoder selection for the rendition ladder.
const { spawn, execFile } = require('node:child_process');
const os = require('node:os');

// Runs FFmpeg and reports progress (0..1) from `-progress pipe:1`.
// Options: duration (seconds, for progress), onProgress, priority (os.setPriority value for the child,
// e.g. background rungs run below normal so the first playable rendition gets the CPU first),
// signal (AbortSignal: kills FFmpeg), plus any child_process.spawn option.
function encode(command, args, { duration = 0, onProgress = async () => {}, priority, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, ['-progress', 'pipe:1', '-nostats', ...args], { windowsHide: true, ...options });
    if (priority !== undefined && child.pid) {
      try { os.setPriority(child.pid, priority); } catch { /* not permitted on this platform: run at normal priority */ }
    }
    let buffer = '', errors = '', last = -1, updated = 0, pending = Promise.resolve(), settled = false;
    const fail = error => { if (!settled) { settled = true; reject(error); } };
    const report = value => {
      value = Math.max(0, Math.min(1, value));
      if (value <= last || (value < 1 && Date.now() - updated < 500)) return;
      last = value; updated = Date.now(); pending = pending.then(() => onProgress(value));
      pending.catch(() => child.kill());
    };
    child.stdout.on('data', chunk => {
      buffer += chunk.toString(); const lines = buffer.split(/\r?\n/); buffer = lines.pop();
      for (const line of lines) {
        const match = line.match(/^out_time_us=(\d+)$/);
        if (match && duration > 0) report(Number(match[1]) / 1000000 / duration);
        if (line === 'progress=end') report(1);
      }
    });
    child.stderr.on('data', chunk => { errors = (errors + chunk.toString()).slice(-16384); });
    child.on('error', fail);
    child.on('close', code => {
      pending.then(() => {
        if (settled) return;
        settled = true;
        code === 0 ? resolve() : reject(Object.assign(new Error(errors || 'encoding_failed'), { code: 'encoding_failed' }));
      }, fail);
    });
  });
}

// Hardware H.264 encoders. SVP_HW_ENCODER: off (default) | auto | nvenc | qsv | amf | videotoolbox.
// Off by default because at the same quality target hardware encoders produce noticeably larger files
// (NVENC at CQ 23 measured about 2x the size of libx264 CRF 23); turn it on for throughput.
// A hardware encoder is only used after a test encode succeeds, and any rung that fails on it is
// re-encoded with libx264, so playback never depends on the GPU.
const hardwareNames = { nvenc: 'h264_nvenc', qsv: 'h264_qsv', amf: 'h264_amf', videotoolbox: 'h264_videotoolbox' };
let hardwareProbe = null;

function hardwareEncoder(ffmpegPath) {
  const setting = String(process.env.SVP_HW_ENCODER || 'off').toLowerCase();
  if (!setting || setting === 'off' || setting === '0' || setting === 'false') return Promise.resolve(null);
  if (!hardwareProbe) {
    const candidates = setting === 'auto' ? Object.values(hardwareNames) : [hardwareNames[setting] || setting].filter(name => Object.values(hardwareNames).includes(name));
    hardwareProbe = (async () => {
      for (const name of candidates) {
        const works = await new Promise(resolve => execFile(ffmpegPath, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x144:d=0.2', ...videoCodecArgs(name, { crf: 23 }), '-f', 'null', '-'],
          { windowsHide: true, timeout: 20000 }, error => resolve(!error)));
        if (works) return name;
      }
      return null;
    })();
  }
  return hardwareProbe;
}

// Video codec arguments for a rendition. crf is the libx264 quality target; hardware encoders get the
// closest equivalent constant-quality mode. Every option set outputs 8-bit 4:2:0 H.264 with IDR frames at
// forced key frames, so HLS segments start on a key frame whichever encoder made them.
function videoCodecArgs(encoder, { crf = 23, preset = 'fast' } = {}) {
  switch (encoder) {
    case 'h264_nvenc': return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', String(crf), '-b:v', '0', '-forced-idr', '1', '-pix_fmt', 'yuv420p'];
    case 'h264_qsv': return ['-c:v', 'h264_qsv', '-preset', 'medium', '-global_quality', String(crf), '-forced_idr', '1', '-pix_fmt', 'nv12'];
    case 'h264_amf': return ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf + 2), '-qp_b', String(crf + 4), '-forced_idr', '1', '-pix_fmt', 'yuv420p'];
    case 'h264_videotoolbox': return ['-c:v', 'h264_videotoolbox', '-q:v', String(Math.max(1, Math.min(100, 100 - crf * 2))), '-pix_fmt', 'yuv420p'];
    default: return ['-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p'];
  }
}

module.exports = { encode, hardwareEncoder, videoCodecArgs };
