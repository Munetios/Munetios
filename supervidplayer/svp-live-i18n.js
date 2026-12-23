/*!
 * SuperVidPlayer live stream strings for the player and watch page, in the 17 Munetios locales.
 * Full locales list every string in KEYS order; regional locales only list what differs from their parent
 * (en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR, pt-PT→pt-BR).
 */
(function () {
  "use strict";
  const KEYS = ["svpLiveBadge", "svpLiveGoToLive", "svpLiveEndedToast"];
  const full = {
    "en-US": ["Live", "Go to the live part", "The live stream ended. The replay will be ready soon."],
    "es-419": ["En vivo", "Ir a la parte en vivo", "Terminó la transmisión en vivo. La repetición estará lista pronto."],
    "fr-FR": ["En direct", "Revenir au direct", "Le direct est terminé. La rediffusion sera bientôt disponible."],
    "de": ["Live", "Zum Live-Teil springen", "Der Livestream ist beendet. Die Aufzeichnung ist bald verfügbar."],
    "it": ["Dal vivo", "Vai alla parte in diretta", "La diretta è terminata. La replica sarà pronta a breve."],
    "pt-BR": ["Ao vivo", "Ir para a parte ao vivo", "A transmissão ao vivo terminou. A reprise estará pronta em breve."],
    "zh-CN": ["直播", "跳到直播位置", "直播已结束。回放很快就会准备好。"],
    "zh-TW": ["直播", "跳到直播位置", "直播已結束。重播即將準備就緒。"],
    "ko": ["실시간", "실시간 부분으로 이동", "실시간 스트리밍이 종료되었습니다. 다시보기가 곧 준비됩니다."],
    "ar": ["مباشر", "الانتقال إلى الجزء المباشر", "انتهى البث المباشر. ستكون الإعادة جاهزة قريبًا."],
    "hi": ["लाइव", "लाइव हिस्से पर जाएं", "लाइव स्ट्रीम खत्म हो गई. रीप्ले जल्द ही तैयार होगा."],
    "co": ["In diretta", "Andà à a parte in diretta", "A diretta hè finita. A replica serà pronta subitu."],
  };
  const regional = {
    "en-GB": {},
    "es-ES": { svpLiveBadge: "En directo", svpLiveGoToLive: "Ir a la parte en directo", svpLiveEndedToast: "Ha terminado la emisión en directo. La repetición estará lista pronto." },
    "es-US": {},
    "fr-CA": {},
    "pt-PT": { svpLiveBadge: "Em direto", svpLiveGoToLive: "Ir para a parte em direto", svpLiveEndedToast: "A emissão em direto terminou. A repetição vai estar pronta em breve." },
  };
  const strings = {};
  for (const [locale, list] of Object.entries(full)) {
    if (list.length !== KEYS.length) console.warn("svp-live-i18n: " + locale + " has " + list.length + " strings, expected " + KEYS.length);
    strings[locale] = {};
    KEYS.forEach((key, index) => { if (list[index] !== undefined) strings[locale][key] = list[index]; });
  }
  for (const [locale, values] of Object.entries(regional)) strings[locale] = { ...(strings[locale] || {}), ...values };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
})();
