/*!
 * SuperVidPlayer upload limit (10 GB), duplicate cleanup and "Coming soon" strings, in the 17 Munetios locales.
 * Full locales list every string in KEYS order; regional locales only list what differs from their parent
 * (en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR, pt-PT→pt-BR).
 */
(function () {
  "use strict";
  const KEYS = ["svpComingSoon", "uploadTooLarge", "uploadLimits", "uploadDuplicateBodyAutoDelete", "errVideoTooLarge"];
  const full = {
    "en-US": ["Coming soon", "{name} is over 10 GB. Choose a smaller file.", "Up to 10 GB per video, any length.", "You already uploaded this file to this channel. If you upload it anyway, the copy is deleted automatically after 7 days.", "This video is over 10 GB."],
    "es-419": ["Próximamente", "{name} supera los 10 GB. Elige un archivo más pequeño.", "Hasta 10 GB por video, de cualquier duración.", "Ya subiste este archivo a este canal. Si lo subes de todos modos, la copia se borrará automáticamente después de 7 días.", "Este video supera los 10 GB."],
    "fr-FR": ["Bientôt disponible", "{name} dépasse 10 Go. Choisissez un fichier plus petit.", "Jusqu’à 10 Go par vidéo, quelle que soit sa durée.", "Vous avez déjà mis en ligne ce fichier sur cette chaîne. Si vous le mettez quand même en ligne, la copie sera supprimée automatiquement au bout de 7 jours.", "Cette vidéo dépasse 10 Go."],
    "de": ["Demnächst verfügbar", "{name} ist größer als 10 GB. Wähle eine kleinere Datei.", "Bis zu 10 GB pro Video, beliebige Länge.", "Du hast diese Datei bereits auf diesen Kanal hochgeladen. Wenn du sie trotzdem hochlädst, wird die Kopie nach 7 Tagen automatisch gelöscht.", "Dieses Video ist größer als 10 GB."],
    "it": ["Prossimamente", "{name} supera i 10 GB. Scegli un file più piccolo.", "Fino a 10 GB per video, di qualsiasi durata.", "Hai già caricato questo file su questo canale. Se lo carichi comunque, la copia verrà eliminata automaticamente dopo 7 giorni.", "Questo video supera i 10 GB."],
    "pt-BR": ["Em breve", "{name} tem mais de 10 GB. Escolha um arquivo menor.", "Até 10 GB por vídeo, de qualquer duração.", "Você já enviou este arquivo para este canal. Se enviar mesmo assim, a cópia será excluída automaticamente após 7 dias.", "Este vídeo tem mais de 10 GB."],
    "zh-CN": ["即将推出", "{name} 超过 10 GB。请选择较小的文件。", "每个视频最大 10 GB，时长不限。", "你已将此文件上传到此频道。如果仍要上传，副本将在 7 天后自动删除。", "此视频超过 10 GB。"],
    "zh-TW": ["即將推出", "{name} 超過 10 GB。請選擇較小的檔案。", "每部影片最大 10 GB，長度不限。", "你已將這個檔案上傳到這個頻道。如果仍要上傳，副本會在 7 天後自動刪除。", "這部影片超過 10 GB。"],
    "ko": ["출시 예정", "{name}의 크기가 10GB를 넘습니다. 더 작은 파일을 선택하세요.", "동영상당 최대 10GB까지, 길이 제한 없이 업로드할 수 있습니다.", "이 파일은 이미 이 채널에 업로드했습니다. 그래도 업로드하면 사본은 7일 후 자동으로 삭제됩니다.", "이 동영상의 크기가 10GB를 넘습니다."],
    "ar": ["قريبًا", "حجم {name} أكبر من 10 غيغابايت. اختر ملفًا أصغر.", "حتى 10 غيغابايت لكل فيديو، بأي مدة.", "سبق أن حمّلت هذا الملف إلى هذه القناة. إذا حمّلته على أي حال، فستُحذف النسخة تلقائيًا بعد 7 أيام.", "حجم هذا الفيديو أكبر من 10 غيغابايت."],
    "hi": ["जल्द आ रहा है", "{name} 10 GB से बड़ी है. कोई छोटी फ़ाइल चुनें.", "हर वीडियो ज़्यादा से ज़्यादा 10 GB का हो सकता है, लंबाई कितनी भी हो.", "आपने यह फ़ाइल इस चैनल पर पहले ही अपलोड की है. फिर भी अपलोड करने पर, कॉपी 7 दिन बाद अपने-आप मिट जाएगी.", "यह वीडियो 10 GB से बड़ा है."],
    "co": ["Prestu dispunibule", "{name} supera 10 GB. Sceglite un schedariu più chjucu.", "Finu à 10 GB per video, di qualunque durata.", "Avete digià caricatu stu schedariu nant’à stu canale. S’è vo u caricate quantunque, a copia serà squassata autumaticamente dopu à 7 ghjorni.", "Stu video supera 10 GB."],
  };
  const regional = {
    "en-GB": {},
    "es-ES": { uploadLimits: "Hasta 10 GB por vídeo, de cualquier duración.", errVideoTooLarge: "Este vídeo supera los 10 GB." },
    "es-US": {},
    "fr-CA": {},
    "pt-PT": {
      uploadTooLarge: "{name} tem mais de 10 GB. Escolha um ficheiro mais pequeno.",
      uploadDuplicateBodyAutoDelete: "Já carregou este ficheiro para este canal. Se o carregar mesmo assim, a cópia é eliminada automaticamente após 7 dias.",
    },
  };
  const strings = {};
  for (const [locale, list] of Object.entries(full)) {
    if (list.length !== KEYS.length) console.warn("svp-upload-limits-i18n: " + locale + " has " + list.length + " strings, expected " + KEYS.length);
    strings[locale] = {};
    KEYS.forEach((key, index) => { if (list[index] !== undefined) strings[locale][key] = list[index]; });
  }
  for (const [locale, values] of Object.entries(regional)) strings[locale] = { ...(strings[locale] || {}), ...values };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
})();
