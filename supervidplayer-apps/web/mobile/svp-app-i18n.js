/* Text that only the SuperVidPlayer apps use (everything else comes from the web client's own strings). */
(() => {
  "use strict";
  // explore, minimize, offline message, open downloads, saved, save failed, short tab name for Shorts
  const keys = ["svpAppExplore", "svpAppMinimize", "svpAppOffline", "svpAppOpenDownloads", "svpAppSaved", "svpAppSaveFailed", "svpAppShorts"];
  const rows = {
    "en-US": ["Explore", "Minimize player", "You're offline", "Downloads", "Saved to Downloads", "Couldn't save the file", "Shorts"],
    "en-GB": ["Explore", "Minimise player", "You're offline", "Downloads", "Saved to Downloads", "Could not save the file", "Shorts"],
    "es-419": ["Explorar", "Minimizar reproductor", "No tienes conexión", "Descargas", "Se guardó en Descargas", "No se pudo guardar el archivo", "Shorts"],
    "es-US": ["Explorar", "Minimizar reproductor", "No tienes conexión", "Descargas", "Se guardó en Descargas", "No se pudo guardar el archivo", "Shorts"],
    "es-ES": ["Explorar", "Minimizar reproductor", "No tienes conexión", "Descargas", "Se ha guardado en Descargas", "No se ha podido guardar el archivo", "Shorts"],
    "fr-FR": ["Explorer", "Réduire le lecteur", "Vous êtes hors connexion", "Téléchargements", "Enregistré dans Téléchargements", "Impossible d’enregistrer le fichier", "Shorts"],
    "fr-CA": ["Explorer", "Réduire le lecteur", "Vous êtes hors ligne", "Téléchargements", "Enregistré dans Téléchargements", "Impossible d’enregistrer le fichier", "Shorts"],
    de: ["Entdecken", "Player minimieren", "Du bist offline", "Downloads", "In „Downloads“ gespeichert", "Datei konnte nicht gespeichert werden", "Shorts"],
    it: ["Esplora", "Riduci il player", "Sei offline", "Download", "Salvato in Download", "Impossibile salvare il file", "Shorts"],
    "pt-BR": ["Explorar", "Minimizar player", "Você está offline", "Downloads", "Salvo em Downloads", "Não foi possível salvar o arquivo", "Shorts"],
    "pt-PT": ["Explorar", "Minimizar leitor", "Está offline", "Transferências", "Guardado em Transferências", "Não foi possível guardar o ficheiro", "Shorts"],
    "zh-CN": ["探索", "最小化播放器", "您处于离线状态", "下载内容", "已保存到“下载”", "无法保存文件", "短视频"],
    "zh-TW": ["探索", "最小化播放器", "您目前離線", "下載內容", "已儲存到「下載」", "無法儲存檔案", "短影音"],
    ko: ["탐색", "플레이어 최소화", "오프라인 상태입니다", "다운로드", "다운로드에 저장됨", "파일을 저장할 수 없습니다", "Shorts"],
    ar: ["استكشاف", "تصغير المشغّل", "أنت غير متصل بالإنترنت", "التنزيلات", "تم الحفظ في التنزيلات", "تعذّر حفظ الملف", "Shorts"],
    hi: ["एक्सप्लोर करें", "प्लेयर छोटा करें", "आप ऑफ़लाइन हैं", "डाउनलोड", "डाउनलोड में सेव किया गया", "फ़ाइल सेव नहीं की जा सकी", "शॉर्ट्स"],
    co: ["Splurà", "Riduce u lettore", "Site fora di linea", "Scaricamenti", "Arregistratu in Scaricamenti", "Ùn si pò micca arregistrà u schedariu", "Shorts"],
  };
  window.SVPAppStrings = Object.fromEntries(Object.entries(rows).map(([locale, row]) => [locale, Object.fromEntries(keys.map((key, index) => [key, row[index]]))]));
})();
