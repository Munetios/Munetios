'use strict';
// Sound tags SuperVidPlayer writes itself ([Music], [Applause]...; see supervidplayer-captions.js), translated for
// Auto-translate. A one-word tag gives the translation model too little to go on ("Applause" can come back as a
// greeting), so these use fixed wording; other tags and other languages still go through the model.
// Columns: es | fr | de | it | pt | zh-Hans | zh-Hant | ko | ar | hi
const table = `
Applause = Aplausos | Applaudissements | Applaus | Applausi | Aplausos | 掌声 | 掌聲 | 박수 | تصفيق | तालियां
Cheering = Ovaciones | Acclamations | Jubel | Acclamazioni | Gritos de alegria | 欢呼 | 歡呼 | 환호 | هتاف | जयकार
Coughing = Tos | Toux | Husten | Tosse | Tosse | 咳嗽 | 咳嗽 | 기침 | سعال | खांसी
Crowd Noise = Ruido de multitud | Bruit de foule | Menschenmenge | Rumore di folla | Barulho de multidão | 人群嘈杂声 | 人群嘈雜聲 | 군중 소음 | ضجيج حشد | भीड़ का शोर
Crying = Llanto | Pleurs | Weinen | Pianto | Choro | 哭声 | 哭聲 | 울음 | بكاء | रोना
Door Closes = Se cierra una puerta | Une porte se ferme | Tür schließt sich | Una porta si chiude | Porta se fecha | 关门声 | 關門聲 | 문 닫히는 소리 | إغلاق باب | दरवाज़ा बंद होता है
Door Opens = Se abre una puerta | Une porte s’ouvre | Tür öffnet sich | Una porta si apre | Porta se abre | 开门声 | 開門聲 | 문 열리는 소리 | فتح باب | दरवाज़ा खुलता है
Explosion = Explosión | Explosion | Explosion | Esplosione | Explosão | 爆炸声 | 爆炸聲 | 폭발음 | انفجار | धमाका
Footsteps = Pasos | Bruits de pas | Schritte | Passi | Passos | 脚步声 | 腳步聲 | 발소리 | خطوات | कदमों की आहट
Gasps = Exclamaciones ahogadas | Halètements | Nach Luft schnappen | Sussulti | Suspiros de espanto | 倒吸一口气 | 倒抽一口氣 | 놀라는 숨소리 | شهقات | हांफना
Instrumental Music = Música instrumental | Musique instrumentale | Instrumentalmusik | Musica strumentale | Música instrumental | 器乐 | 器樂 | 연주 음악 | موسيقى آلية | वाद्य संगीत
Knocking = Golpes | Coups frappés | Klopfen | Bussare | Batidas | 敲门声 | 敲門聲 | 노크 소리 | طرق | खटखटाहट
Laughing = Risas | Rires | Lachen | Risate | Risos | 笑声 | 笑聲 | 웃음 | ضحك | हंसी
Laughter = Risas | Rires | Lachen | Risate | Risos | 笑声 | 笑聲 | 웃음 | ضحك | हंसी
Music Beat = Ritmo musical | Rythme musical | Beat | Ritmo musicale | Batida musical | 音乐节拍 | 音樂節拍 | 음악 비트 | إيقاع موسيقي | संगीत की बीट
Music = Música | Musique | Musik | Musica | Música | 音乐 | 音樂 | 음악 | موسيقى | संगीत
Rain = Lluvia | Pluie | Regen | Pioggia | Chuva | 雨声 | 雨聲 | 빗소리 | مطر | बारिश
Ringing = Timbre | Sonnerie | Klingeln | Squillo | Toque | 铃声 | 鈴聲 | 벨소리 | رنين | घंटी
Screaming = Gritos | Cris | Schreien | Urla | Gritos | 尖叫声 | 尖叫聲 | 비명 | صراخ | चीख
Sighing = Suspiro | Soupir | Seufzen | Sospiro | Suspiro | 叹气 | 嘆氣 | 한숨 | تنهد | आह
Thunder = Truenos | Tonnerre | Donner | Tuono | Trovão | 雷声 | 雷聲 | 천둥 | رعد | गड़गड़ाहट
Whispering = Susurros | Chuchotements | Flüstern | Sussurri | Sussurros | 低语 | 低語 | 속삭임 | همس | फुसफुसाहट
Wind = Viento | Vent | Wind | Vento | Vento | 风声 | 風聲 | 바람 소리 | رياح | हवा
Praise = Elogios | Éloges | Lob | Elogi | Elogios | 称赞 | 稱讚 | 칭찬 | ثناء | प्रशंसा
Background Noise = Ruido de fondo | Bruit de fond | Hintergrundgeräusche | Rumore di fondo | Ruído de fundo | 背景噪音 | 背景噪音 | 배경 소음 | ضوضاء في الخلفية | पृष्ठभूमि का शोर
Inaudible = Inaudible | Inaudible | Unverständlich | Incomprensibile | Inaudível | 听不清 | 聽不清 | 들리지 않음 | غير مسموع | सुनाई नहीं दे रहा
Unclear Speech = Habla poco clara | Paroles indistinctes | Undeutliche Sprache | Parlato poco chiaro | Fala pouco clara | 话语不清 | 話語不清 | 불분명한 말소리 | كلام غير واضح | अस्पष्ट बातचीत
`;
const columns = ['es', 'fr', 'de', 'it', 'pt', 'zh-Hans', 'zh-Hant', 'ko', 'ar', 'hi'];
const tags = new Map();
for (const line of table.trim().split('\n')) {
  const [name, values] = line.split(' = ');
  tags.set(name.trim().toLowerCase(), Object.fromEntries(values.split(' | ').map((value, index) => [columns[index], value.trim()])));
}

// The fixed wording for a tag in a language, or null (then the model translates it)
function knownTag(label, language) {
  if (language === 'en') return null;
  return tags.get(String(label).trim().toLowerCase())?.[language] || null;
}

module.exports = { knownTag, columns };
