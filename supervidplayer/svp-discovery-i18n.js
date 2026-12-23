(() => {
  "use strict";
  const keys = [
    "svpEditFeed", "svpFeedChannels", "svpFeedChannelsHelp", "svpFeedExcluded", "svpFeedHideWatched",
    "svpInsideVideos", "svpNoSpokenMatches", "svpSaveQueue", "svpSaveMoment",
  ];
  const strings = {
    "en-US": ["Edit feed", "Include channels", "Separate @handles with commas.", "Exclude keywords", "Hide watched videos", "Search inside videos", "No matches in video transcripts.", "Save queue as playlist", "Send to SupaNotes"],
    "es-419": ["Editar feed", "Incluir canales", "Separa los nombres de usuario (@usuario) con comas.", "Excluir palabras clave", "Ocultar videos vistos", "Buscar dentro de los videos", "No hay coincidencias en las transcripciones de los videos.", "Guardar la cola como lista de reproducción", "Enviar a SupaNotes"],
    "es-ES": ["Editar feed", "Incluir canales", "Separa los nombres de usuario (@usuario) con comas.", "Excluir palabras clave", "Ocultar vídeos vistos", "Buscar dentro de los vídeos", "No hay coincidencias en las transcripciones de los vídeos.", "Guardar la cola como lista de reproducción", "Enviar a SupaNotes"],
    "fr-FR": ["Modifier le flux", "Inclure des chaînes", "Séparez les @identifiants par des virgules.", "Exclure des mots-clés", "Masquer les vidéos déjà regardées", "Rechercher dans les vidéos", "Aucun résultat dans les transcriptions des vidéos.", "Enregistrer la file comme liste de lecture", "Envoyer à SupaNotes"],
    de: ["Feed bearbeiten", "Kanäle einschließen", "Trenne @Nutzernamen durch Kommas.", "Stichwörter ausschließen", "Angesehene Videos ausblenden", "In Videos suchen", "Keine Treffer in den Videotranskripten.", "Warteschlange als Playlist speichern", "An SupaNotes senden"],
    it: ["Modifica feed", "Includi canali", "Separa i nomi utente (@nome) con virgole.", "Escludi parole chiave", "Nascondi i video già visti", "Cerca nei video", "Nessuna corrispondenza nelle trascrizioni dei video.", "Salva la coda come playlist", "Invia a SupaNotes"],
    "pt-BR": ["Editar feed", "Incluir canais", "Separe os nomes de usuário (@usuário) com vírgulas.", "Excluir palavras-chave", "Ocultar vídeos assistidos", "Pesquisar dentro dos vídeos", "Nenhum resultado nas transcrições dos vídeos.", "Salvar fila como playlist", "Enviar para o SupaNotes"],
    "pt-PT": ["Editar feed", "Incluir canais", "Separe os nomes de utilizador (@utilizador) com vírgulas.", "Excluir palavras-chave", "Ocultar vídeos já vistos", "Pesquisar dentro dos vídeos", "Sem resultados nas transcrições dos vídeos.", "Guardar fila como lista de reprodução", "Enviar para o SupaNotes"],
    "zh-CN": ["编辑动态", "包含频道", "用逗号分隔各个 @用户名。", "排除关键词", "隐藏已观看的视频", "搜索视频中的内容", "视频字幕中没有匹配的内容。", "将队列保存为播放列表", "发送到 SupaNotes"],
    "zh-TW": ["編輯動態", "納入頻道", "請用逗號分隔各個 @使用者名稱。", "排除關鍵字", "隱藏已觀看的影片", "搜尋影片中的內容", "影片逐字稿中沒有相符的內容。", "將佇列儲存為播放清單", "傳送至 SupaNotes"],
    ko: ["피드 수정", "포함할 채널", "@사용자 이름을 쉼표로 구분하세요.", "제외할 키워드", "시청한 동영상 숨기기", "동영상 속 내용 검색", "동영상 스크립트에 일치하는 내용이 없습니다.", "대기열을 재생목록으로 저장", "SupaNotes로 보내기"],
    ar: ["تعديل الموجز", "تضمين القنوات", "افصل بين أسماء المستخدمين (@الاسم) بفواصل.", "استبعاد كلمات مفتاحية", "إخفاء الفيديوهات التي شاهدتها", "البحث داخل الفيديوهات", "لا توجد نتائج مطابقة في نصوص الفيديوهات.", "حفظ قائمة الانتظار كقائمة تشغيل", "إرسال إلى SupaNotes"],
    hi: ["फ़ीड में बदलाव करें", "चैनल शामिल करें", "@यूज़रनेम को कॉमा लगाकर अलग करें।", "कीवर्ड हटाएँ", "देखे गए वीडियो छिपाएँ", "वीडियो के अंदर खोजें", "वीडियो के ट्रांसक्रिप्ट में कोई मैच नहीं मिला।", "क्यू को प्लेलिस्ट के रूप में सेव करें", "SupaNotes में भेजें"],
    co: ["Mudificà u flussu", "Includere i canali", "Spiccate i nomi d’utilizatore (@nome) cù virgule.", "Esclude e parolle chjave", "Piattà i video digià visti", "Circà ind’è i video", "Nisun risultatu in e trascrizzioni di i video.", "Arregistrà a fila cum’è lista di ripruduzzione", "Mandà à SupaNotes"],
  };
  window.MunetiosExpressive.addStrings(Object.fromEntries(Object.entries(strings).map(([locale, values]) => [
    locale, Object.fromEntries(keys.map((key, index) => [key, values[index]])),
  ])));
})();
