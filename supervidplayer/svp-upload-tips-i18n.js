/*!
 * SuperVidPlayer upload tips: the "Recommended" note and the "browser couldn't process" error, shown where videos are uploaded (main app and Studio), in the
 * 17 Munetios locales. Regional locales only list what differs from their parent (en-GB→en-US, es-ES/es-US→es-419,
 * fr-CA→fr-FR, pt-PT→pt-BR).
 */
(function () {
  "use strict";
  const strings = {
    "en-US": { svpProcessingOnDevice: "Processing on this device", svpUploadTipTitle: "Recommended", svpUploadTipBody: "Keep this tab open until your upload finishes. For the best results, use a fast device and an up-to-date browser.", errBrowserProcess: "This browser couldn’t process the video. Try an up-to-date browser on a faster device." },
    "es-419": { svpProcessingOnDevice: "Procesando en este dispositivo", svpUploadTipTitle: "Recomendado", svpUploadTipBody: "Mantén esta pestaña abierta hasta que termine la subida. Para obtener mejores resultados, usa un dispositivo rápido y un navegador actualizado.", errBrowserProcess: "Este navegador no pudo procesar el video. Prueba con un navegador actualizado en un dispositivo más rápido." },
    "fr-FR": { svpProcessingOnDevice: "Traitement sur cet appareil", svpUploadTipTitle: "Recommandé", svpUploadTipBody: "Gardez cet onglet ouvert jusqu’à la fin de la mise en ligne. Pour de meilleurs résultats, utilisez un appareil rapide et un navigateur à jour.", errBrowserProcess: "Ce navigateur n’a pas pu traiter la vidéo. Essayez un navigateur à jour sur un appareil plus rapide." },
    "de": { svpProcessingOnDevice: "Wird auf diesem Gerät verarbeitet", svpUploadTipTitle: "Empfohlen", svpUploadTipBody: "Lass diesen Tab geöffnet, bis der Upload abgeschlossen ist. Am besten nutzt du ein schnelles Gerät und einen aktuellen Browser.", errBrowserProcess: "Dieser Browser konnte das Video nicht verarbeiten. Versuche es mit einem aktuellen Browser auf einem schnelleren Gerät." },
    "it": { svpProcessingOnDevice: "Elaborazione su questo dispositivo", svpUploadTipTitle: "Consigliato", svpUploadTipBody: "Tieni aperta questa scheda finché il caricamento non è terminato. Per risultati migliori, usa un dispositivo veloce e un browser aggiornato.", errBrowserProcess: "Questo browser non è riuscito a elaborare il video. Prova con un browser aggiornato su un dispositivo più veloce." },
    "pt-BR": { svpProcessingOnDevice: "Processando neste dispositivo", svpUploadTipTitle: "Recomendado", svpUploadTipBody: "Mantenha esta guia aberta até o envio terminar. Para melhores resultados, use um dispositivo rápido e um navegador atualizado.", errBrowserProcess: "Este navegador não conseguiu processar o vídeo. Tente um navegador atualizado em um dispositivo mais rápido." },
    "zh-CN": { svpProcessingOnDevice: "正在此设备上处理", svpUploadTipTitle: "建议", svpUploadTipBody: "请在上传完成前保持此标签页打开。为获得最佳效果，请使用速度较快的设备和最新版浏览器。", errBrowserProcess: "此浏览器无法处理该视频。请在速度更快的设备上使用最新版浏览器重试。" },
    "zh-TW": { svpProcessingOnDevice: "正在這部裝置上處理", svpUploadTipTitle: "建議", svpUploadTipBody: "請在上傳完成前讓這個分頁保持開啟。為獲得最佳效果，請使用速度較快的裝置和最新版瀏覽器。", errBrowserProcess: "這個瀏覽器無法處理這部影片。請在速度更快的裝置上使用最新版瀏覽器再試一次。" },
    "ko": { svpProcessingOnDevice: "이 기기에서 처리 중", svpUploadTipTitle: "권장", svpUploadTipBody: "업로드가 끝날 때까지 이 탭을 열어 두세요. 빠른 기기와 최신 브라우저를 사용하면 가장 좋습니다.", errBrowserProcess: "이 브라우저에서 동영상을 처리하지 못했습니다. 더 빠른 기기에서 최신 브라우저로 다시 시도하세요." },
    "ar": { svpProcessingOnDevice: "تتم المعالجة على هذا الجهاز", svpUploadTipTitle: "مُوصى به", svpUploadTipBody: "أبقِ علامة التبويب هذه مفتوحة حتى يكتمل التحميل. للحصول على أفضل النتائج، استخدم جهازًا سريعًا ومتصفحًا محدّثًا.", errBrowserProcess: "تعذّر على هذا المتصفح معالجة الفيديو. جرّب متصفحًا محدّثًا على جهاز أسرع." },
    "hi": { svpProcessingOnDevice: "इस डिवाइस पर प्रोसेस किया जा रहा है", svpUploadTipTitle: "सुझाव", svpUploadTipBody: "अपलोड पूरा होने तक यह टैब खुला रखें. बेहतर नतीजों के लिए तेज़ डिवाइस और अपडेट किया हुआ ब्राउज़र इस्तेमाल करें.", errBrowserProcess: "यह ब्राउज़र वीडियो प्रोसेस नहीं कर सका. किसी तेज़ डिवाइस पर अपडेट किया हुआ ब्राउज़र आज़माएं." },
    "co": { svpProcessingOnDevice: "Trattamentu nant’à st’apparechju", svpUploadTipTitle: "Ricumandatu", svpUploadTipBody: "Tenite st’unghjetta aperta finu à a fine di u caricamentu. Per i più boni risultati, aduprate un apparechju rapidu è un navigatore aghjurnatu.", errBrowserProcess: "Stu navigatore ùn hà micca pussutu trattà u video. Pruvate un navigatore aghjurnatu nant’à un apparechju più rapidu." },
  };
  const regional = {
    "en-GB": "en-US", "es-ES": "es-419", "es-US": "es-419", "fr-CA": "fr-FR", "pt-PT": "pt-BR",
  };
  const differs = {
    "en-GB": { errBrowserProcess: "This browser could not process the video. Try an up-to-date browser on a faster device." },
    "fr-CA": { svpUploadTipBody: "Gardez cet onglet ouvert jusqu’à la fin du téléversement. Pour de meilleurs résultats, utilisez un appareil rapide et un navigateur à jour." },
    "pt-PT": { svpProcessingOnDevice: "A processar neste dispositivo", errBrowserProcess: "Este navegador não conseguiu processar o vídeo. Experimente um navegador atualizado num dispositivo mais rápido.", svpUploadTipBody: "Mantenha este separador aberto até o carregamento terminar. Para melhores resultados, utilize um dispositivo rápido e um navegador atualizado." },
  };
  for (const [locale, parent] of Object.entries(regional)) strings[locale] = { ...strings[parent], ...(differs[locale] || {}) };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
})();
