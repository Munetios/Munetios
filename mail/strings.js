// Munetios Mail translations for all 17 Munetios locales.
// Sources: /mail/i18n/core.js (American English) plus one file per language. MunetiosLocales.compose() derives the
// regional variants (en-GB, es-ES/es-419/es-US, fr-CA, pt-PT, zh-TW) and applies the Munetios wording rules:
// Configuración in es-419/es-US (Ajustes in es-ES), Configurações and Buscar in pt-BR.
// Munetios Mail uses Definições for Settings in European Portuguese.
(() => {
  "use strict";
  const S = window.MunetiosMailI18n || {};
  const own = { en: S.en || {}, es: S.es, fr: S.fr, de: S.de, it: S.it, pt: S.pt, "pt-PT": S["pt-PT"], "zh-CN": S.zh, ko: S.ko, ar: S.ar, hi: S.hi, co: S.co };
  for (const key of Object.keys(own)) if (!own[key]) delete own[key];
  const L = window.MunetiosLocales;
  const out = L ? L.compose(own, {}, { es: "419", pt: "BR" }) : { "en-US": own.en };
  const pt = out["pt-PT"];
  if (pt) {
    for (const [key, value] of Object.entries(pt)) {
      if (typeof value !== "string") continue;
      pt[key] = value.replace(/\bdos ajustes\b/g, "das definições").replace(/\bnos ajustes\b/g, "nas definições").replace(/\bos ajustes\b/g, "as definições").replace(/\bOs ajustes\b/g, "As definições")
        .replace(/\bAjustes\b/g, "Definições").replace(/\bajustes\b/g, "definições");
    }
  }
  const christmasSound = {
    "en-US": "Christmas", "en-GB": "Christmas", "es-419": "Navidad", "es-ES": "Navidad", "es-US": "Navidad",
    "fr-FR": "Noël", "fr-CA": "Noël", de: "Weihnachten", it: "Natale", "pt-BR": "Natal", "pt-PT": "Natal",
    "zh-CN": "圣诞节", "zh-TW": "聖誕節", ko: "크리스마스", ar: "عيد الميلاد", hi: "क्रिसमस", co: "Natale",
  };
  const soundPreview = {
    "en-US": ["Preview sound", "Failed to play the sound."],
    "en-GB": ["Preview sound", "Failed to play the sound."],
    "es-419": ["Escuchar sonido", "No se pudo reproducir el sonido."],
    "es-ES": ["Escuchar sonido", "No se ha podido reproducir el sonido."],
    "es-US": ["Escuchar sonido", "No se pudo reproducir el sonido."],
    "fr-FR": ["Écouter le son", "Impossible de lire le son."],
    "fr-CA": ["Écouter le son", "Impossible de lire le son."],
    de: ["Ton anhören", "Der Ton konnte nicht abgespielt werden."],
    it: ["Ascolta l’anteprima", "Impossibile riprodurre il suono."],
    "pt-BR": ["Ouvir som", "Não foi possível reproduzir o som."],
    "pt-PT": ["Ouvir som", "Não foi possível reproduzir o som."],
    "zh-CN": ["试听提示音", "无法播放提示音。"],
    "zh-TW": ["試聽提示音", "無法播放提示音。"],
    ko: ["소리 미리 듣기", "소리를 재생하지 못했습니다."],
    ar: ["معاينة الصوت", "تعذّر تشغيل الصوت."],
    hi: ["ध्वनि सुनकर देखें", "ध्वनि नहीं चलाई जा सकी।"],
    co: ["Ascultà u sonu", "Ùn s’hè pussutu sunà u sonu."],
  };
  const launcher = {
    "en-US": ["Munetios Apps","Connect to the internet to open the app launcher."],
    "en-GB": ["Munetios Apps","Connect to the internet to open the app launcher."],
    "es-419": ["Apps de Munetios","Conéctate a Internet para abrir el lanzador de apps."],
    "es-ES": ["Aplicaciones de Munetios","Conéctate a Internet para abrir el lanzador de aplicaciones."],
    "es-US": ["Apps de Munetios","Conéctate a Internet para abrir el lanzador de apps."],
    "fr-FR": ["Applications Munetios","Connectez-vous à Internet pour ouvrir le lanceur d’applications."],
    "fr-CA": ["Applications Munetios","Connectez-vous à Internet pour ouvrir le lanceur d’applications."],
    "de": ["Munetios-Apps","Stelle eine Internetverbindung her, um die App-Übersicht zu öffnen."],
    "it": ["App Munetios","Connettiti a Internet per aprire il menu delle app."],
    "pt-BR": ["Apps do Munetios","Conecte-se à internet para abrir o menu de apps."],
    "pt-PT": ["Aplicações Munetios","Ligue-se à Internet para abrir o menu de aplicações."],
    "zh-CN": ["Munetios 应用","连接互联网以打开应用启动器。"],
    "zh-TW": ["Munetios 應用程式","連線至網際網路以開啟應用程式啟動器。"],
    "ko": ["Munetios 앱","앱 실행기를 열려면 인터넷에 연결하세요."],
    "ar": ["تطبيقات Munetios","اتصل بالإنترنت لفتح مشغّل التطبيقات."],
    "hi": ["Munetios ऐप्स","ऐप लॉन्चर खोलने के लिए इंटरनेट से कनेक्ट करें।"],
    "co": ["App di Munetios","Cunnettati à Internet per apre u lanciatore d’app."],
  };
  if (out.co) Object.assign(out.co, {
    unsubscribeConfirm: "Annullà l’abbunamentu à {sender} ? Ùn riceverete più alcunu currieru elettronicu da st’indirizzu, cumpresi e ricevute è l’avisi di u contu. Mail ùn manderà alcunu currieru elettronicu à u mittente.",
    unsubscribed: "Abbunamentu annullatu. Ùn riceverete più currieri elettronichi da {sender}.",
    subscriptionsHelp: "E liste di diffusione chì vi scrivenu. Quandu annullate un abbunamentu, Mail ùn accetta più i missaghji da quellu indirizzu è ùn manda mai currieri elettronichi à u mittente.",
    unsubscribedSenders: "Indirizzi disabbunati",
    unsubscribedSendersHelp: "I novi currieri elettronichi da sti indirizzi ùn sò micca cunsignati, mancu in u spam.",
    receiveAgain: "Riceve torna",
    receivingAgain: "Riceverete torna i currieri elettronichi da {sender}.",
    errLoadUnsubscribed: "Impussibule di caricà l’indirizzi disabbunati.",
    errReceiveAgain: "Impussibule di riceve torna sti currieri elettronichi. Pruvate torna.",
  });
  if (out.co) out.co.pref_typography_forceInterfaceFont = "Impone a fonte di l’interfaccia à tutti i currieri elettronichi";
  if (out["pt-PT"]) out["pt-PT"].pref_typography_forceInterfaceFont = "Forçar a utilização do tipo de letra da interface em todos os e-mails";
  for (const [code, catalog] of Object.entries(out)) {
    [catalog.appLauncher, catalog.appLauncherOffline] = launcher[code];
    catalog.opt_christmas = christmasSound[code];
    [catalog.previewSound, catalog.soundPreviewFailed] = soundPreview[code];
  }
  window.MunetiosMailTranslations = Object.freeze(out);
})();
