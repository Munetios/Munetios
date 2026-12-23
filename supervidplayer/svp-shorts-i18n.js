/*!
 * SuperVidPlayer Shorts strings (components/shorts.html, svp-shorts.js), in the 17 Munetios locales.
 * Each full locale lists its strings in KEYS order. Regional locales start from their parent and list only what differs:
 * en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR.
 */
(function () {
  "use strict";
  const KEYS = [
    "svpShortsTitle", "svpShortsFeed", "svpShortsHint", "svpShortsPrevious", "svpShortsNext", "svpShortsEmpty",
    "svpShortsEmptyBody", "svpShortsBrowse", "svpShortsError", "svpShortsErrorBody", "svpShortsPlayFailed", "svpShortsTapUnmute",
    "svpShortsCaptionsOn", "svpShortsCaptionsOff", "svpShortsCaptionsOnDone", "svpShortsCaptionsOffDone", "svpShortsNoCaptions", "svpShortsOpenPlayer",
  ];
  const full = {
    "en-US": [
      "Shorts", "Shorts feed", "Swipe, scroll, or press the arrow keys, J, or K to move between Shorts. Press Space to pause and M to mute.", "Previous Short", "Next Short", "No Shorts yet",
      "Shorts are vertical 9:16 videos under 5 minutes. Check back soon for new ones.", "Browse videos", "Couldn't load Shorts", "Check your connection and try again.", "Couldn't play this Short", "Tap to unmute",
      "Turn on captions", "Turn off captions", "Captions on", "Captions off", "This Short doesn't have captions", "Open in full player",
    ],
    "es-419": [
      "Shorts", "Feed de Shorts", "Desliza, desplázate o presiona las flechas, J o K para moverte entre Shorts. Presiona Espacio para pausar y M para silenciar.", "Short anterior", "Siguiente Short", "Todavía no hay Shorts",
      "Los Shorts son videos verticales 9:16 de menos de 5 minutos. Vuelve pronto para ver nuevos.", "Explorar videos", "No se pudieron cargar los Shorts", "Revisa tu conexión y vuelve a intentarlo.", "No se pudo reproducir este Short", "Toca para activar el sonido",
      "Activar subtítulos", "Desactivar subtítulos", "Subtítulos activados", "Subtítulos desactivados", "Este Short no tiene subtítulos", "Abrir en el reproductor completo",
    ],
    "fr-FR": [
      "Shorts", "Fil de Shorts", "Balayez, faites défiler ou appuyez sur les flèches, J ou K pour passer d’un Short à l’autre. Appuyez sur Espace pour mettre en pause et sur M pour couper le son.", "Short précédent", "Short suivant", "Aucun Short pour le moment",
      "Les Shorts sont des vidéos verticales au format 9:16 de moins de 5 minutes. Revenez bientôt pour en découvrir de nouveaux.", "Parcourir les vidéos", "Impossible de charger les Shorts", "Vérifiez votre connexion et réessayez.", "Impossible de lire ce Short", "Touchez pour activer le son",
      "Activer les sous-titres", "Désactiver les sous-titres", "Sous-titres activés", "Sous-titres désactivés", "Ce Short n’a pas de sous-titres", "Ouvrir dans le lecteur complet",
    ],
    de: [
      "Shorts", "Shorts-Feed", "Wische, scrolle oder drücke die Pfeiltasten, J oder K, um zwischen Shorts zu wechseln. Drücke die Leertaste zum Pausieren und M zum Stummschalten.", "Vorheriger Short", "Nächster Short", "Noch keine Shorts",
      "Shorts sind vertikale 9:16-Videos unter 5 Minuten. Schau bald wieder vorbei.", "Videos entdecken", "Shorts konnten nicht geladen werden", "Prüfe deine Verbindung und versuche es noch einmal.", "Dieser Short konnte nicht abgespielt werden", "Tippen, um den Ton einzuschalten",
      "Untertitel einschalten", "Untertitel ausschalten", "Untertitel an", "Untertitel aus", "Dieser Short hat keine Untertitel", "Im vollständigen Player öffnen",
    ],
    it: [
      "Shorts", "Feed degli Shorts", "Scorri o premi i tasti freccia, J o K per passare da uno Short all’altro. Premi Spazio per mettere in pausa e M per disattivare l’audio.", "Short precedente", "Short successivo", "Ancora nessuno Short",
      "Gli Shorts sono video verticali 9:16 di meno di 5 minuti. Torna presto per vederne di nuovi.", "Esplora i video", "Impossibile caricare gli Shorts", "Controlla la connessione e riprova.", "Impossibile riprodurre questo Short", "Tocca per attivare l’audio",
      "Attiva i sottotitoli", "Disattiva i sottotitoli", "Sottotitoli attivati", "Sottotitoli disattivati", "Questo Short non ha sottotitoli", "Apri nel player completo",
    ],
    "pt-BR": [
      "Shorts", "Feed de Shorts", "Deslize, role ou pressione as setas, J ou K para passar entre os Shorts. Pressione Espaço para pausar e M para silenciar.", "Short anterior", "Próximo Short", "Ainda não há Shorts",
      "Shorts são vídeos verticais 9:16 com menos de 5 minutos. Volte em breve para ver novos.", "Explorar vídeos", "Não foi possível carregar os Shorts", "Verifique sua conexão e tente novamente.", "Não foi possível reproduzir este Short", "Toque para ativar o som",
      "Ativar legendas", "Desativar legendas", "Legendas ativadas", "Legendas desativadas", "Este Short não tem legendas", "Abrir no player completo",
    ],
    "pt-PT": [
      "Shorts", "Feed de Shorts", "Deslize, percorra ou prima as setas, J ou K para passar entre os Shorts. Prima Espaço para pausar e M para silenciar.", "Short anterior", "Short seguinte", "Ainda não existem Shorts",
      "Os Shorts são vídeos verticais 9:16 com menos de 5 minutos. Volte em breve para ver novos.", "Explorar vídeos", "Não foi possível carregar os Shorts", "Verifique a sua ligação e tente novamente.", "Não foi possível reproduzir este Short", "Toque para ativar o som",
      "Ativar legendas", "Desativar legendas", "Legendas ativadas", "Legendas desativadas", "Este Short não tem legendas", "Abrir no leitor completo",
    ],
    "zh-CN": [
      "Shorts", "Shorts 信息流", "滑动、滚动或按方向键、J 或 K 在 Shorts 之间切换。按空格键暂停，按 M 静音。", "上一个 Short", "下一个 Short", "还没有 Shorts",
      "Shorts 是时长不到 5 分钟的 9:16 竖屏视频。请稍后再来看看。", "浏览视频", "无法加载 Shorts", "请检查网络连接，然后重试。", "无法播放此 Short", "点按以取消静音",
      "开启字幕", "关闭字幕", "字幕已开启", "字幕已关闭", "此 Short 没有字幕", "在完整播放器中打开",
    ],
    "zh-TW": [
      "Shorts", "Shorts 動態", "滑動、捲動或按方向鍵、J 或 K 在 Shorts 之間切換。按空白鍵暫停，按 M 靜音。", "上一部 Short", "下一部 Short", "還沒有 Shorts",
      "Shorts 是長度不到 5 分鐘的 9:16 直式影片。請稍後再回來看看。", "瀏覽影片", "無法載入 Shorts", "請檢查網路連線，然後再試一次。", "無法播放這部 Short", "輕觸以取消靜音",
      "開啟字幕", "關閉字幕", "字幕已開啟", "字幕已關閉", "這部 Short 沒有字幕", "在完整播放器中開啟",
    ],
    ko: [
      "Shorts", "Shorts 피드", "스와이프하거나 스크롤하거나 화살표 키, J 또는 K를 눌러 Shorts 사이를 이동하세요. Space를 누르면 일시중지되고 M을 누르면 음소거됩니다.", "이전 Short", "다음 Short", "아직 Shorts가 없습니다",
      "Shorts는 5분 미만의 9:16 세로 동영상입니다. 곧 다시 확인해 보세요.", "동영상 둘러보기", "Shorts를 불러올 수 없습니다", "연결을 확인하고 다시 시도하세요.", "이 Short를 재생할 수 없습니다", "탭하여 음소거 해제",
      "자막 켜기", "자막 끄기", "자막 켜짐", "자막 꺼짐", "이 Short에는 자막이 없습니다", "전체 플레이어에서 열기",
    ],
    ar: [
      "Shorts", "خلاصة Shorts", "اسحب أو مرّر أو اضغط على مفاتيح الأسهم أو J أو K للتنقل بين مقاطع Shorts. اضغط على مفتاح المسافة للإيقاف المؤقت وعلى M لكتم الصوت.", "مقطع Short السابق", "مقطع Short التالي", "لا توجد مقاطع Shorts بعد",
      "مقاطع Shorts هي فيديوهات عمودية بنسبة 9:16 مدتها أقل من 5 دقائق. عُد قريبًا لمشاهدة الجديد.", "تصفّح الفيديوهات", "تعذّر تحميل مقاطع Shorts", "تحقق من اتصالك وحاول مرة أخرى.", "تعذّر تشغيل مقطع Short هذا", "انقر لتشغيل الصوت",
      "تشغيل الترجمة", "إيقاف الترجمة", "الترجمة مفعّلة", "الترجمة متوقفة", "لا تتوفر ترجمة لمقطع Short هذا", "فتح في المشغّل الكامل",
    ],
    hi: [
      "Shorts", "Shorts फ़ीड", "Shorts के बीच जाने के लिए स्वाइप करें, स्क्रॉल करें या ऐरो कुंजियाँ, J या K दबाएँ। रोकने के लिए Space और म्यूट करने के लिए M दबाएँ।", "पिछला Short", "अगला Short", "अभी कोई Shorts नहीं हैं",
      "Shorts 5 मिनट से कम के 9:16 वर्टिकल वीडियो होते हैं। नए Shorts के लिए जल्द ही वापस आएँ।", "वीडियो ब्राउज़ करें", "Shorts लोड नहीं हो सके", "अपना कनेक्शन जाँचें और फिर से कोशिश करें।", "यह Short नहीं चल सका", "आवाज़ चालू करने के लिए टैप करें",
      "कैप्शन चालू करें", "कैप्शन बंद करें", "कैप्शन चालू हैं", "कैप्शन बंद हैं", "इस Short में कैप्शन नहीं हैं", "पूरे प्लेयर में खोलें",
    ],
    co: [
      "Shorts", "Flussu di Shorts", "Sguillate, fate sfilà o pressate e frecce, J o K per passà da un Short à l’altru. Pressate Spaziu per mette in pausa è M per taglià u sonu.", "Short precedente", "Short seguente", "Ancu nisun Short",
      "I Shorts sò video verticali 9:16 di menu di 5 minuti. Riturnate prestu per vedene di novi.", "Esplurà i video", "Ùn si pò micca caricà i Shorts", "Verificate a vostra cunnessione è pruvate torna.", "Ùn si pò micca leghje stu Short", "Toccu per attivà u sonu",
      "Attivà i sottutituli", "Disattivà i sottutituli", "Sottutituli attivati", "Sottutituli disattivati", "Stu Short ùn hà micca sottutituli", "Apre in u lettore cumpletu",
    ],
  };
  const regional = {
    "en-GB": { parent: "en-US", values: {
      svpShortsError: "Could not load Shorts",
      svpShortsPlayFailed: "Could not play this Short",
      svpShortsNoCaptions: "This Short does not have captions",
    } },
    "es-US": { parent: "es-419", values: {} },
    "es-ES": { parent: "es-419", values: {
      svpShortsHint: "Desliza, desplázate o pulsa las flechas, J o K para moverte entre Shorts. Pulsa Espacio para pausar y M para silenciar.",
      svpShortsEmptyBody: "Los Shorts son vídeos verticales 9:16 de menos de 5 minutos. Vuelve pronto para ver otros nuevos.",
      svpShortsBrowse: "Explorar vídeos",
      svpShortsErrorBody: "Revisa tu conexión e inténtalo de nuevo.",
    } },
    "fr-CA": { parent: "fr-FR", values: {
      svpShortsHint: "Glissez, faites défiler ou appuyez sur les flèches, J ou K pour passer d’un Short à l’autre. Appuyez sur la barre d’espacement pour mettre en pause et sur M pour couper le son.",
      svpShortsEmptyBody: "Les Shorts sont des vidéos verticales au format 9:16 de moins de 5 minutes. Revenez bientôt pour en voir de nouveaux.",
    } },
  };
  const strings = {};
  for (const [locale, list] of Object.entries(full)) {
    if (list.length !== KEYS.length) console.warn("svp-shorts-i18n: " + locale + " has " + list.length + " strings, expected " + KEYS.length);
    strings[locale] = {};
    KEYS.forEach((key, index) => { if (list[index] !== undefined) strings[locale][key] = list[index]; });
  }
  for (const [locale, { parent, values }] of Object.entries(regional)) strings[locale] = { ...(strings[parent] || {}), ...values };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
  window.SVPShortsStrings = strings;
})();
