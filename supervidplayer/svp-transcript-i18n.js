/*!
 * SuperVidPlayer transcript panel strings (svp-transcript.js), in the 17 Munetios locales.
 * Full locales list every string in KEYS order. Regional locales only list what differs:
 * en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR, pt-PT→pt-BR (Expressive UI fills the rest from the parent).
 */
(function () {
  "use strict";
  const KEYS = [
    "svpTrView", "svpTrTitle", "svpTrSearch", "svpTrTimestamps", "svpTrCopy", "svpTrCopied",
    "svpTrLanguage", "svpTrNoMatches", "svpTrClose", "svpTrSync", "svpTrEmpty", "svpTrCopyFailed",
    "svpCapDragHint",
  ];
  const full = {
    "en-US": [
      "View transcript", "Transcript", "Search transcript", "Timestamps", "Copy transcript", "Transcript copied",
      "Transcript language", "No matches in the transcript", "Close transcript", "Jump to the current line", "This video doesn't have a transcript yet", "Couldn't copy the transcript",
      "Drag to move the captions · double-click to put them back",
    ],
    "es-419": [
      "Ver transcripción", "Transcripción", "Buscar en la transcripción", "Marcas de tiempo", "Copiar transcripción", "Se copió la transcripción",
      "Idioma de la transcripción", "No hay coincidencias en la transcripción", "Cerrar transcripción", "Ir a la línea actual", "Este video aún no tiene transcripción", "No se pudo copiar la transcripción",
      "Arrastra para mover los subtítulos · haz doble clic para restablecerlos",
    ],
    "fr-FR": [
      "Afficher la transcription", "Transcription", "Rechercher dans la transcription", "Horodatage", "Copier la transcription", "Transcription copiée",
      "Langue de la transcription", "Aucun résultat dans la transcription", "Fermer la transcription", "Aller à la ligne en cours", "Cette vidéo n'a pas encore de transcription", "Impossible de copier la transcription",
      "Faites glisser pour déplacer les sous-titres · double-cliquez pour les remettre en place",
    ],
    de: [
      "Transkript anzeigen", "Transkript", "Transkript durchsuchen", "Zeitstempel", "Transkript kopieren", "Transkript kopiert",
      "Sprache des Transkripts", "Keine Treffer im Transkript", "Transkript schließen", "Zur aktuellen Zeile springen", "Für dieses Video gibt es noch kein Transkript", "Transkript konnte nicht kopiert werden",
      "Ziehen, um die Untertitel zu verschieben · Doppelklick zum Zurücksetzen",
    ],
    it: [
      "Mostra trascrizione", "Trascrizione", "Cerca nella trascrizione", "Indicatori di tempo", "Copia trascrizione", "Trascrizione copiata",
      "Lingua della trascrizione", "Nessun risultato nella trascrizione", "Chiudi trascrizione", "Vai alla riga attuale", "Questo video non ha ancora una trascrizione", "Impossibile copiare la trascrizione",
      "Trascina per spostare i sottotitoli · fai doppio clic per riportarli al loro posto",
    ],
    "pt-BR": [
      "Ver transcrição", "Transcrição", "Pesquisar na transcrição", "Marcações de tempo", "Copiar transcrição", "Transcrição copiada",
      "Idioma da transcrição", "Nenhum resultado na transcrição", "Fechar transcrição", "Ir para a linha atual", "Este vídeo ainda não tem transcrição", "Não foi possível copiar a transcrição",
      "Arraste para mover as legendas · clique duas vezes para voltar ao lugar",
    ],
    "zh-CN": [
      "查看转写文稿", "转写文稿", "搜索转写文稿", "时间戳", "复制转写文稿", "已复制转写文稿",
      "转写文稿语言", "转写文稿中没有匹配项", "关闭转写文稿", "跳到当前行", "此视频还没有转写文稿", "无法复制转写文稿",
      "拖动可移动字幕 · 双击可恢复原位",
    ],
    "zh-TW": [
      "查看文字記錄", "文字記錄", "搜尋文字記錄", "時間戳記", "複製文字記錄", "已複製文字記錄",
      "文字記錄語言", "文字記錄中沒有相符項目", "關閉文字記錄", "跳到目前這一行", "這部影片還沒有文字記錄", "無法複製文字記錄",
      "拖曳即可移動字幕 · 按兩下即可還原位置",
    ],
    ko: [
      "스크립트 보기", "스크립트", "스크립트 검색", "타임스탬프", "스크립트 복사", "스크립트를 복사했습니다",
      "스크립트 언어", "스크립트에 일치하는 항목이 없습니다", "스크립트 닫기", "현재 줄로 이동", "이 동영상에는 아직 스크립트가 없습니다", "스크립트를 복사할 수 없습니다",
      "드래그하여 자막 이동 · 두 번 클릭하여 원래 위치로",
    ],
    ar: [
      "عرض النص المكتوب", "النص المكتوب", "البحث في النص المكتوب", "الطوابع الزمنية", "نسخ النص المكتوب", "تم نسخ النص المكتوب",
      "لغة النص المكتوب", "لا توجد نتائج في النص المكتوب", "إغلاق النص المكتوب", "الانتقال إلى السطر الحالي", "لا يتوفّر نص مكتوب لهذا الفيديو بعد", "تعذّر نسخ النص المكتوب",
      "اسحب لنقل الترجمة · انقر مرّتين لإعادتها إلى مكانها",
    ],
    hi: [
      "ट्रांसक्रिप्ट देखें", "ट्रांसक्रिप्ट", "ट्रांसक्रिप्ट में खोजें", "टाइमस्टैंप", "ट्रांसक्रिप्ट कॉपी करें", "ट्रांसक्रिप्ट कॉपी हो गई",
      "ट्रांसक्रिप्ट की भाषा", "ट्रांसक्रिप्ट में कोई मिलान नहीं मिला", "ट्रांसक्रिप्ट बंद करें", "मौजूदा लाइन पर जाएं", "इस वीडियो की ट्रांसक्रिप्ट अभी उपलब्ध नहीं है", "ट्रांसक्रिप्ट कॉपी नहीं हो सकी",
      "कैप्शन हिलाने के लिए खींचें · वापस लाने के लिए दो बार क्लिक करें",
    ],
    co: [
      "Vede a trascrizzione", "Trascrizzione", "Circà in a trascrizzione", "Indicazioni di tempu", "Cupià a trascrizzione", "Trascrizzione cupiata",
      "Lingua di a trascrizzione", "Nisun risultatu in a trascrizzione", "Chjode a trascrizzione", "Andà à a linea attuale", "Stu video ùn hà ancu micca trascrizzione", "Impussibule di cupià a trascrizzione",
      "Trascinate per spustà i sottotituli · cliccate duie volte per rimetteli à u so locu",
    ],
  };
  const regional = {
    "en-GB": {},
    "es-ES": {
      svpCapDragHint: "Arrastra para mover los subtítulos · haz doble clic para volver a colocarlos",
      svpTrEmpty: "Este vídeo aún no tiene transcripción", svpTrCopied: "Transcripción copiada",
    },
    "es-US": {},
    "fr-CA": {
      svpTrTimestamps: "Horodatages",
    },
    "pt-PT": {
      svpTrSearch: "Procurar na transcrição", svpCapDragHint: "Arraste para mover as legendas · faça duplo clique para as repor", svpTrTimestamps: "Marcas de tempo", svpTrEmpty: "Este vídeo ainda não tem transcrição",
    },
  };
  const strings = {};
  for (const [locale, list] of Object.entries(full)) {
    if (list.length !== KEYS.length) console.warn("svp-transcript-i18n: " + locale + " has " + list.length + " strings, expected " + KEYS.length);
    strings[locale] = {};
    KEYS.forEach((key, index) => { if (list[index] !== undefined) strings[locale][key] = list[index]; });
  }
  for (const [locale, values] of Object.entries(regional)) strings[locale] = { ...(strings[locale] || {}), ...values };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
  window.SVPTranscriptStrings = strings;
})();
