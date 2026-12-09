// Munetios Mail translations for all 17 Munetios locales.
// Sources: /mail/i18n/core.js (American English) plus one file per language. MunetiosLocales.compose() derives the
// regional variants (en-GB, es-ES/es-419/es-US, fr-CA, pt-PT, zh-TW) and applies the Munetios wording rules:
// Configuración in es-419/es-US (Ajustes in es-ES), Configurações and Buscar in pt-BR.
// Munetios Mail uses Definições for Settings in European Portuguese.
(() => {
  "use strict";
  const S = window.MunetiosMailI18n || {};
  const own = { en: S.en || {}, es: S.es, fr: S.fr, de: S.de, it: S.it, pt: S.pt, "zh-CN": S.zh, ko: S.ko, ar: S.ar, hi: S.hi, co: S.co };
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
  const settingsLabels = {
    "en-US": ["Inbox & organization", "Appearance & accessibility", "Notifications & sounds", "Accounts & addresses", "Privacy & spam protection", "Storage & data", "No settings match your search."],
    "en-GB": ["Inbox & organisation", "Appearance & accessibility", "Notifications & sounds", "Accounts & addresses", "Privacy & spam protection", "Storage & data", "No settings match your search."],
    "es-419": ["Bandeja de entrada y organización", "Apariencia y accesibilidad", "Notificaciones y sonidos", "Cuentas y direcciones", "Privacidad y protección contra spam", "Almacenamiento y datos", "No hay opciones de configuración que coincidan con tu búsqueda."],
    "es-ES": ["Bandeja de entrada y organización", "Apariencia y accesibilidad", "Notificaciones y sonidos", "Cuentas y direcciones", "Privacidad y protección contra el correo no deseado", "Almacenamiento y datos", "No hay ajustes que coincidan con tu búsqueda."],
    "es-US": ["Bandeja de entrada y organización", "Apariencia y accesibilidad", "Notificaciones y sonidos", "Cuentas y direcciones", "Privacidad y protección contra spam", "Almacenamiento y datos", "No hay opciones de configuración que coincidan con tu búsqueda."],
    "fr-FR": ["Boîte de réception et organisation", "Apparence et accessibilité", "Notifications et sons", "Comptes et adresses", "Confidentialité et protection contre les indésirables", "Stockage et données", "Aucun paramètre ne correspond à votre recherche."],
    "fr-CA": ["Boîte de réception et organisation", "Apparence et accessibilité", "Notifications et sons", "Comptes et adresses", "Confidentialité et protection contre les pourriels", "Stockage et données", "Aucun paramètre ne correspond à votre recherche."],
    de: ["Posteingang und Organisation", "Darstellung und Bedienungshilfen", "Benachrichtigungen und Töne", "Konten und Adressen", "Datenschutz und Spamschutz", "Speicher und Daten", "Keine Einstellungen entsprechen deiner Suche."],
    it: ["Posta in arrivo e organizzazione", "Aspetto e accessibilità", "Notifiche e suoni", "Account e indirizzi", "Privacy e protezione dallo spam", "Spazio di archiviazione e dati", "Nessuna impostazione corrisponde alla ricerca."],
    "pt-BR": ["Caixa de entrada e organização", "Aparência e acessibilidade", "Notificações e sons", "Contas e endereços", "Privacidade e proteção contra spam", "Armazenamento e dados", "Nenhuma configuração corresponde à sua busca."],
    "pt-PT": ["Caixa de entrada e organização", "Aspeto e acessibilidade", "Notificações e sons", "Contas e endereços", "Privacidade e proteção contra correio não solicitado", "Armazenamento e dados", "Nenhuma definição corresponde à sua pesquisa."],
    "zh-CN": ["收件箱与整理", "外观与无障碍", "通知与声音", "账号与地址", "隐私与垃圾邮件防护", "存储与数据", "没有符合搜索条件的设置。"],
    "zh-TW": ["收件匣與整理", "外觀與輔助使用", "通知與音效", "帳號與地址", "隱私權與垃圾郵件防護", "儲存空間與資料", "找不到符合搜尋條件的設定。"],
    ko: ["받은편지함 및 정리", "모양 및 접근성", "알림 및 소리", "계정 및 주소", "개인정보 보호 및 스팸 차단", "저장공간 및 데이터", "검색과 일치하는 설정이 없습니다."],
    ar: ["البريد الوارد والتنظيم", "المظهر وإمكانية الوصول", "الإشعارات والأصوات", "الحسابات والعناوين", "الخصوصية والحماية من الرسائل المزعجة", "مساحة التخزين والبيانات", "لا توجد إعدادات تطابق بحثك."],
    hi: ["इनबॉक्स और व्यवस्थित करना", "दिखावट और सुलभता", "सूचनाएँ और ध्वनियाँ", "खाते और पते", "निजता और स्पैम से सुरक्षा", "स्टोरेज और डेटा", "आपकी खोज से मेल खाने वाली कोई सेटिंग नहीं मिली।"],
    co: ["Scatula di ricezzione è urganizazione", "Aspettu è accessibilità", "Nutificazioni è soni", "Conti è indirizzi", "Cunfidenzialità è prutezzione contr’à u puzzame", "Spaziu d’archiviazione è dati", "Nisuna impostazione currisponde à a vostra ricerca."],
  };
  if (out.co) out.co.pref_typography_forceInterfaceFont = "Impone a fonte di l’interfaccia à tutti i currieri elettronichi";
  if (out["pt-PT"]) out["pt-PT"].pref_typography_forceInterfaceFont = "Forçar a utilização do tipo de letra da interface em todos os e-mails";
  for (const [code, catalog] of Object.entries(out)) {
    [catalog.appLauncher, catalog.appLauncherOffline] = launcher[code];
    [catalog.previewSound, catalog.soundPreviewFailed] = soundPreview[code];
    [catalog.settings_organization, catalog.settings_display, catalog.settings_alerts, catalog.settings_identity,
      catalog.settings_protection, catalog.settings_data, catalog.settingsNoResults] = settingsLabels[code];
  }
  window.MunetiosMailTranslations = Object.freeze(out);
})();
