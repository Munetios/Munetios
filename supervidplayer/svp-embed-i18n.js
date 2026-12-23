(() => {
  'use strict';
  const keys = ['svpEmbed', 'svpEmbedCode', 'svpEmbedAutoplay', 'svpEmbedMuted', 'svpEmbedLoop', 'svpEmbedDetails', 'svpEmbedStart', 'svpEmbedDisabled'];
  const rows = {
    'en-US': ['Embed', 'Embed code', 'Autoplay', 'Mute audio', 'Loop video', 'Show title and channel', 'Start at (seconds)', 'The creator has disabled embedding.'],
    'es-419': ['Insertar', 'Código de inserción', 'Reproducción automática', 'Silenciar audio', 'Repetir video', 'Mostrar título y canal', 'Comenzar en (segundos)', 'El creador desactivó la inserción.'],
    'es-ES': ['Insertar', 'Código de inserción', 'Reproducción automática', 'Silenciar audio', 'Repetir vídeo', 'Mostrar título y canal', 'Empezar en (segundos)', 'El creador ha desactivado la inserción.'],
    'fr-FR': ['Intégrer', 'Code d’intégration', 'Lecture automatique', 'Couper le son', 'Lire en boucle', 'Afficher le titre et la chaîne', 'Commencer à (secondes)', 'Le créateur a désactivé l’intégration.'],
    de: ['Einbetten', 'Einbettungscode', 'Automatisch abspielen', 'Ton stummschalten', 'Video wiederholen', 'Titel und Kanal anzeigen', 'Start bei (Sekunden)', 'Der Ersteller hat das Einbetten deaktiviert.'],
    it: ['Incorpora', 'Codice di incorporamento', 'Riproduzione automatica', 'Disattiva audio', 'Ripeti video', 'Mostra titolo e canale', 'Inizia da (secondi)', 'L’autore ha disattivato l’incorporamento.'],
    'pt-BR': ['Incorporar', 'Código de incorporação', 'Reprodução automática', 'Silenciar áudio', 'Repetir vídeo', 'Mostrar título e canal', 'Começar em (segundos)', 'O criador desativou a incorporação.'],
    'pt-PT': ['Incorporar', 'Código de incorporação', 'Reprodução automática', 'Silenciar áudio', 'Repetir vídeo', 'Mostrar título e canal', 'Começar em (segundos)', 'O criador desativou a incorporação.'],
    'zh-CN': ['嵌入', '嵌入代码', '自动播放', '静音', '循环播放', '显示标题和频道', '开始时间（秒）', '创作者已停用嵌入。'],
    'zh-TW': ['嵌入', '嵌入程式碼', '自動播放', '靜音', '循環播放', '顯示標題和頻道', '開始時間（秒）', '創作者已停用嵌入。'],
    ko: ['퍼가기', '퍼가기 코드', '자동재생', '음소거', '동영상 반복', '제목 및 채널 표시', '시작 시간(초)', '크리에이터가 퍼가기를 사용 중지했습니다.'],
    ar: ['تضمين', 'رمز التضمين', 'تشغيل تلقائي', 'كتم الصوت', 'تكرار الفيديو', 'إظهار العنوان والقناة', 'البدء عند (ثوانٍ)', 'عطّل منشئ المحتوى التضمين.'],
    hi: ['एम्बेड करें', 'एम्बेड कोड', 'अपने-आप चलाएँ', 'ऑडियो म्यूट करें', 'वीडियो दोहराएँ', 'शीर्षक और चैनल दिखाएँ', 'यहाँ से शुरू करें (सेकंड)', 'क्रिएटर ने एम्बेड करना बंद कर दिया है।'],
    co: ['Incurpurà', 'Codice d’incurpurazione', 'Lettura automatica', 'Taglià u sonu', 'Ripete u video', 'Mustrà u titulu è u canale', 'Principià à (seconde)', 'U creatore hà disattivatu l’incurpurazione.'],
  };
  rows['en-GB'] = rows['en-US']; rows['es-US'] = rows['es-419']; rows['fr-CA'] = rows['fr-FR'];
  window.MunetiosExpressive.addStrings(Object.fromEntries(Object.entries(rows).map(([locale, values]) => [locale, Object.fromEntries(keys.map((key, i) => [key, values[i]]))])));
})();
