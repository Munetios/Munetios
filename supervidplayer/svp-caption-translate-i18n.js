/*!
 * SuperVidPlayer auto-translated captions strings (svp-caption-translate.js), in the 17 Munetios locales.
 * Full locales list every string in KEYS order; regional locales only list what differs from their parent
 * (en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR, pt-PT→pt-BR).
 */
(function () {
  "use strict";
  const KEYS = [
    "playerAutoTranslate", "playerAutoTranslated", "playerTranslateOff", "playerTranslating", "playerTranslatingShort",
    "playerTranslateReady", "playerTranslateFailed", "playerTranslateFailedShort", "playerTranslateUnavailable",
    "playerTranslateUnsupported", "playerTranslateNote", "playerTranslateLoading",
  ];
  const full = {
    "en-US": ["Auto-translate", "Auto-translated", "Off", "Translating the captions into {language}. They'll appear in a moment.", "Translating… {percent}", "Captions translated into {language}", "Couldn't translate the captions. Try again.", "Didn't work", "Auto-translate isn't available right now.", "These captions can't be translated into that language.", "Translated automatically from {language}, so there may be mistakes.", "Loading languages…"],
    "es-419": ["Traducir automáticamente", "Traducción automática", "Desactivado", "Traduciendo los subtítulos al {language}. Aparecerán en un momento.", "Traduciendo… {percent}", "Subtítulos traducidos al {language}", "No se pudieron traducir los subtítulos. Vuelve a intentarlo.", "No funcionó", "La traducción automática no está disponible en este momento.", "Estos subtítulos no se pueden traducir a ese idioma.", "Traducido automáticamente del {language}, así que puede tener errores.", "Cargando idiomas…"],
    "fr-FR": ["Traduction automatique", "Traduits automatiquement", "Désactivé", "Traduction des sous-titres en {language}. Ils apparaîtront dans un instant.", "Traduction… {percent}", "Sous-titres traduits en {language}", "Impossible de traduire les sous-titres. Réessayez.", "Échec", "La traduction automatique n’est pas disponible pour le moment.", "Ces sous-titres ne peuvent pas être traduits dans cette langue.", "Traduit automatiquement depuis la langue {language} : des erreurs sont possibles.", "Chargement des langues…"],
    "de": ["Automatisch übersetzen", "Automatisch übersetzt", "Aus", "Die Untertitel werden in folgende Sprache übersetzt: {language}. Sie erscheinen gleich.", "Wird übersetzt… {percent}", "Untertitel übersetzt: {language}", "Die Untertitel konnten nicht übersetzt werden. Versuche es noch einmal.", "Fehlgeschlagen", "Die automatische Übersetzung ist gerade nicht verfügbar.", "Diese Untertitel können nicht in diese Sprache übersetzt werden.", "Automatisch übersetzt aus: {language}. Es kann Fehler enthalten.", "Sprachen werden geladen…"],
    "it": ["Traduci automaticamente", "Tradotti automaticamente", "Disattivati", "Traduzione dei sottotitoli in {language}. Compariranno tra un momento.", "Traduzione… {percent}", "Sottotitoli tradotti in {language}", "Impossibile tradurre i sottotitoli. Riprova.", "Non riuscita", "La traduzione automatica non è disponibile al momento.", "Questi sottotitoli non possono essere tradotti in quella lingua.", "Tradotti automaticamente da: {language}. Potrebbero esserci errori.", "Caricamento delle lingue…"],
    "pt-BR": ["Traduzir automaticamente", "Tradução automática", "Desativado", "Traduzindo as legendas para {language}. Elas vão aparecer em um instante.", "Traduzindo… {percent}", "Legendas traduzidas para {language}", "Não foi possível traduzir as legendas. Tente de novo.", "Não funcionou", "A tradução automática não está disponível no momento.", "Essas legendas não podem ser traduzidas para esse idioma.", "Traduzido automaticamente de {language}, então pode ter erros.", "Carregando idiomas…"],
    "zh-CN": ["自动翻译", "自动翻译", "关闭", "正在将字幕翻译成{language}，稍后就会显示。", "正在翻译… {percent}", "字幕已翻译成{language}", "无法翻译字幕。请重试。", "未成功", "自动翻译目前不可用。", "这些字幕无法翻译成该语言。", "自动翻译自{language}，可能有错误。", "正在加载语言…"],
    "zh-TW": ["自動翻譯", "自動翻譯", "關閉", "正在將字幕翻譯成{language}，稍後就會顯示。", "正在翻譯… {percent}", "字幕已翻譯成{language}", "無法翻譯字幕。請再試一次。", "未成功", "自動翻譯目前無法使用。", "這些字幕無法翻譯成該語言。", "自動翻譯自{language}，可能有錯誤。", "正在載入語言…"],
    "ko": ["자동 번역", "자동 번역됨", "사용 안함", "자막을 {language}(으)로 번역하는 중입니다. 잠시 후 표시됩니다.", "번역 중… {percent}", "자막이 {language}(으)로 번역됨", "자막을 번역할 수 없습니다. 다시 시도하세요.", "실패함", "지금은 자동 번역을 사용할 수 없습니다.", "이 자막은 해당 언어로 번역할 수 없습니다.", "{language}에서 자동으로 번역되어 오류가 있을 수 있습니다.", "언어를 불러오는 중…"],
    "ar": ["ترجمة تلقائية", "مترجمة تلقائيًا", "إيقاف", "تجري ترجمة الترجمة النصية إلى {language}. ستظهر بعد قليل.", "تجري الترجمة… {percent}", "تُرجمت الترجمة النصية إلى {language}", "تعذّرت ترجمة الترجمة النصية. حاول مرة أخرى.", "لم تنجح", "الترجمة التلقائية غير متاحة الآن.", "لا يمكن ترجمة هذه الترجمة النصية إلى تلك اللغة.", "مترجمة تلقائيًا من {language}، لذا قد تحتوي على أخطاء.", "يجري تحميل اللغات…"],
    "hi": ["अपने-आप अनुवाद करें", "अपने-आप अनुवादित", "बंद", "कैप्शन का {language} में अनुवाद हो रहा है. ये कुछ ही पल में दिखेंगे.", "अनुवाद हो रहा है… {percent}", "कैप्शन का {language} में अनुवाद हो गया", "कैप्शन का अनुवाद नहीं हो सका. फिर से कोशिश करें.", "नहीं हुआ", "अपने-आप अनुवाद अभी उपलब्ध नहीं है.", "इन कैप्शन का उस भाषा में अनुवाद नहीं हो सकता.", "{language} से अपने-आप अनुवादित, इसलिए इसमें गलतियां हो सकती हैं.", "भाषाएं लोड हो रही हैं…"],
    "co": ["Traduzzione autumatica", "Tradotti autumaticamente", "Spentu", "I sottutituli sò tradotti in {language}. Cumpariscenu in un mumentu.", "Traduzzione… {percent}", "Sottutituli tradotti in {language}", "Ùn si pò micca traduce i sottutituli. Pruvate torna.", "Ùn hà micca funziunatu", "A traduzzione autumatica ùn hè micca dispunibule avà.", "Sti sottutituli ùn si ponu micca traduce in quella lingua.", "Tradotti autumaticamente da {language}: ci ponu esse sbagli.", "Caricamentu di e lingue…"],
  };
  const regional = {
    "en-GB": { playerTranslateFailed: "Could not translate the captions. Try again.", playerTranslateFailedShort: "Did not work" },
    "es-ES": { playerTranslateFailed: "No se han podido traducir los subtítulos. Vuelve a intentarlo.", playerTranslateFailedShort: "No ha funcionado" },
    "es-US": {},
    "fr-CA": {},
    "pt-PT": {
      playerTranslating: "A traduzir as legendas para {language}. Vão aparecer dentro de momentos.", playerTranslatingShort: "A traduzir… {percent}",
      playerTranslateFailed: "Não foi possível traduzir as legendas. Tente novamente.", playerTranslateUnavailable: "A tradução automática não está disponível de momento.",
      playerTranslateUnsupported: "Estas legendas não podem ser traduzidas para esse idioma.", playerTranslateNote: "Traduzido automaticamente de {language}, por isso pode ter erros.",
      playerTranslateLoading: "A carregar idiomas…",
    },
  };
  const strings = {};
  for (const [locale, list] of Object.entries(full)) {
    if (list.length !== KEYS.length) console.warn("svp-caption-translate-i18n: " + locale + " has " + list.length + " strings, expected " + KEYS.length);
    strings[locale] = {};
    KEYS.forEach((key, index) => { if (list[index] !== undefined) strings[locale][key] = list[index]; });
  }
  for (const [locale, values] of Object.entries(regional)) strings[locale] = { ...(strings[locale] || {}), ...values };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
})();
