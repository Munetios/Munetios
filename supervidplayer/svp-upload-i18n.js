/*!
 * SuperVidPlayer upload and edit dialog strings (svp-upload-dialog.js), in the 17 Munetios locales.
 * Full locales list every string in KEYS order. Regional locales only list what differs:
 * en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR, pt-PT→pt-BR (Expressive UI fills the rest from the parent).
 */
(function () {
  "use strict";
  const KEYS = [
    "svpUpStepFile", "svpUpStepThumb", "svpUpStepCaptions", "svpUpStepEnd", "svpUpStepPublish", "svpUpSteps",
    "svpUpBack", "svpUpNext", "svpUpChooseFirst", "svpUpEditTitle", "svpUpSave", "svpUpSaveDraft",
    "svpUpSchedule", "svpUpStepOf", "svpUpParts", "svpUpBackground", "svpUpSaved", "svpUpPublishAfter",
    "svpUpUploads", "svpUpAnother", "svpUpThumbLater", "svpUpFramesLoading", "svpUpFramesNone", "svpUpFrameAt",
    "svpUpFrames", "svpUpFramesHelp", "svpUpDownloads", "svpUpPreviewLater", "svpUpReview", "svpUpVideoLink",
    "svpUpTools",
  ];
  const full = {
    "en-US": [
      "File & details", "Thumbnail & audience", "Captions & chapters", "End screens & comments", "Visibility & review", "Upload steps",
      "Back", "Next", "Choose a video file first", "Edit video", "Save", "Save draft",
      "Schedule", "Step {n} of {total}", "{n} parts at once", "You can keep filling in the steps while the file uploads.", "Changes saved", "It'll be published as soon as the upload finishes",
      "Uploads", "Upload another video", "You can pick a frame once the video finishes processing.", "Taking frames from your video…", "Couldn't take frames from this video", "Use the frame at {time}",
      "Frames from your video", "Pick a moment from the video to use as the thumbnail.", "Downloads", "The preview shows up once the video finishes processing.", "Review", "Video link",
      "Tools",
    ],
    "es-419": [
      "Archivo y detalles", "Miniatura y público", "Subtítulos y capítulos", "Pantallas finales y comentarios", "Visibilidad y revisión", "Pasos de la subida",
      "Atrás", "Siguiente", "Primero elige un archivo de video", "Editar video", "Guardar", "Guardar borrador",
      "Programar", "Paso {n} de {total}", "{n} partes a la vez", "Puedes seguir completando los pasos mientras se sube el archivo.", "Se guardaron los cambios", "Se publicará en cuanto termine la subida",
      "Subidas", "Subir otro video", "Podrás elegir un fotograma cuando termine de procesarse el video.", "Tomando fotogramas del video…", "No se pudieron tomar fotogramas de este video", "Usar el fotograma en {time}",
      "Fotogramas del video", "Elige un momento del video para usarlo como miniatura.", "Descargas", "La vista previa aparecerá cuando termine de procesarse el video.", "Revisión", "Vínculo del video",
      "Herramientas",
    ],
    "fr-FR": [
      "Fichier et détails", "Miniature et audience", "Sous-titres et chapitres", "Écrans de fin et commentaires", "Visibilité et vérification", "Étapes de la mise en ligne",
      "Retour", "Suivant", "Choisissez d'abord un fichier vidéo", "Modifier la vidéo", "Enregistrer", "Enregistrer le brouillon",
      "Programmer", "Étape {n} sur {total}", "{n} parties à la fois", "Vous pouvez continuer à remplir les étapes pendant la mise en ligne du fichier.", "Modifications enregistrées", "La vidéo sera publiée dès la fin de la mise en ligne",
      "Mises en ligne", "Mettre en ligne une autre vidéo", "Vous pourrez choisir une image une fois le traitement de la vidéo terminé.", "Extraction d'images de votre vidéo…", "Impossible d'extraire des images de cette vidéo", "Utiliser l'image à {time}",
      "Images de votre vidéo", "Choisissez un moment de la vidéo comme miniature.", "Téléchargements", "L'aperçu s'affichera une fois le traitement de la vidéo terminé.", "Vérification", "Lien de la vidéo",
      "Outils",
    ],
    "de": [
      "Datei & Details", "Thumbnail & Zielgruppe", "Untertitel & Kapitel", "Endcards & Kommentare", "Sichtbarkeit & Überprüfung", "Upload-Schritte",
      "Zurück", "Weiter", "Wähle zuerst eine Videodatei aus", "Video bearbeiten", "Speichern", "Entwurf speichern",
      "Planen", "Schritt {n} von {total}", "{n} Teile gleichzeitig", "Du kannst die Schritte weiter ausfüllen, während die Datei hochgeladen wird.", "Änderungen gespeichert", "Wird veröffentlicht, sobald der Upload abgeschlossen ist",
      "Uploads", "Weiteres Video hochladen", "Du kannst ein Einzelbild auswählen, sobald das Video verarbeitet ist.", "Einzelbilder werden aus deinem Video geholt …", "Aus diesem Video konnten keine Einzelbilder geholt werden", "Einzelbild bei {time} verwenden",
      "Einzelbilder aus deinem Video", "Wähle einen Moment aus dem Video als Thumbnail.", "Downloads", "Die Vorschau erscheint, sobald das Video verarbeitet ist.", "Überprüfung", "Videolink",
      "Tools",
    ],
    "it": [
      "File e dettagli", "Miniatura e pubblico", "Sottotitoli e capitoli", "Schermate finali e commenti", "Visibilità e revisione", "Passaggi del caricamento",
      "Indietro", "Avanti", "Scegli prima un file video", "Modifica video", "Salva", "Salva bozza",
      "Programma", "Passaggio {n} di {total}", "{n} parti alla volta", "Puoi continuare a compilare i passaggi mentre il file viene caricato.", "Modifiche salvate", "Verrà pubblicato non appena termina il caricamento",
      "Caricamenti", "Carica un altro video", "Potrai scegliere un fotogramma al termine dell'elaborazione del video.", "Estrazione dei fotogrammi dal video…", "Impossibile estrarre fotogrammi da questo video", "Usa il fotogramma a {time}",
      "Fotogrammi del video", "Scegli un momento del video da usare come miniatura.", "Download", "L'anteprima comparirà al termine dell'elaborazione del video.", "Revisione", "Link del video",
      "Strumenti",
    ],
    "pt-BR": [
      "Arquivo e detalhes", "Miniatura e público", "Legendas e capítulos", "Telas finais e comentários", "Visibilidade e revisão", "Etapas do envio",
      "Voltar", "Próxima", "Primeiro escolha um arquivo de vídeo", "Editar vídeo", "Salvar", "Salvar rascunho",
      "Programar", "Etapa {n} de {total}", "{n} partes ao mesmo tempo", "Você pode continuar preenchendo as etapas enquanto o arquivo é enviado.", "Alterações salvas", "Será publicado assim que o envio terminar",
      "Envios", "Enviar outro vídeo", "Você poderá escolher um frame quando o processamento do vídeo terminar.", "Capturando frames do vídeo…", "Não foi possível capturar frames deste vídeo", "Usar o frame em {time}",
      "Frames do vídeo", "Escolha um momento do vídeo para usar como miniatura.", "Downloads", "A prévia aparece quando o processamento do vídeo terminar.", "Revisão", "Link do vídeo",
      "Ferramentas",
    ],
    "zh-CN": [
      "文件和详细信息", "缩略图和观众", "字幕和章节", "片尾画面和评论", "公开范围和检查", "上传步骤",
      "上一步", "下一步", "请先选择视频文件", "编辑视频", "保存", "保存草稿",
      "预定发布", "第 {n} 步，共 {total} 步", "同时上传 {n} 个分段", "文件上传期间，你可以继续填写各个步骤。", "已保存更改", "上传完成后会立即发布",
      "上传内容", "上传其他视频", "视频处理完成后即可选择画面。", "正在从视频中截取画面…", "无法从此视频截取画面", "使用 {time} 处的画面",
      "视频中的画面", "从视频中选一个瞬间作为缩略图。", "下载", "视频处理完成后会显示预览。", "检查", "视频链接",
      "工具",
    ],
    "zh-TW": [
      "檔案和詳細資料", "縮圖和觀眾", "字幕和章節", "結束畫面和留言", "瀏覽權限和檢查", "上傳步驟",
      "上一步", "下一步", "請先選擇影片檔案", "編輯影片", "儲存", "儲存草稿",
      "排定時間", "第 {n} 步，共 {total} 步", "同時上傳 {n} 個區段", "檔案上傳期間，你可以繼續填寫各個步驟。", "已儲存變更", "上傳完成後會立即發布",
      "上傳內容", "上傳其他影片", "影片處理完成後即可選擇畫面。", "正在從影片擷取畫面…", "無法從這部影片擷取畫面", "使用 {time} 的畫面",
      "影片中的畫面", "從影片中選一個片刻作為縮圖。", "下載", "影片處理完成後會顯示預覽。", "檢查", "影片連結",
      "工具",
    ],
    "ko": [
      "파일 및 세부정보", "썸네일 및 시청자층", "자막 및 챕터", "최종 화면 및 댓글", "공개 범위 및 검토", "업로드 단계",
      "뒤로", "다음", "먼저 동영상 파일을 선택하세요", "동영상 수정", "저장", "임시보관함에 저장",
      "예약", "{total}단계 중 {n}단계", "{n}개 부분 동시 업로드", "파일이 업로드되는 동안 계속 단계를 작성할 수 있습니다.", "변경사항을 저장했습니다", "업로드가 끝나면 바로 게시됩니다",
      "업로드", "다른 동영상 업로드", "동영상 처리가 끝나면 프레임을 선택할 수 있습니다.", "동영상에서 프레임을 가져오는 중…", "이 동영상에서 프레임을 가져올 수 없습니다", "{time}의 프레임 사용",
      "동영상 프레임", "썸네일로 사용할 동영상의 한 장면을 선택하세요.", "오프라인 저장", "동영상 처리가 끝나면 미리보기가 표시됩니다.", "검토", "동영상 링크",
      "도구",
    ],
    "ar": [
      "الملف والتفاصيل", "الصورة المصغّرة والجمهور", "الترجمة والفصول", "الشاشات النهائية والتعليقات", "الظهور والمراجعة", "خطوات التحميل",
      "رجوع", "التالي", "اختر ملف فيديو أولًا", "تعديل الفيديو", "حفظ", "حفظ المسودة",
      "جدولة", "الخطوة {n} من {total}", "{n} أجزاء في الوقت نفسه", "يمكنك متابعة ملء الخطوات أثناء تحميل الملف.", "تم حفظ التغييرات", "سيُنشر فور انتهاء التحميل",
      "عمليات التحميل", "تحميل فيديو آخر", "يمكنك اختيار إطار بعد انتهاء معالجة الفيديو.", "جارٍ أخذ إطارات من الفيديو…", "تعذّر أخذ إطارات من هذا الفيديو", "استخدام الإطار عند {time}",
      "إطارات من الفيديو", "اختر لحظة من الفيديو لاستخدامها كصورة مصغّرة.", "التنزيلات", "ستظهر المعاينة بعد انتهاء معالجة الفيديو.", "المراجعة", "رابط الفيديو",
      "الأدوات",
    ],
    "hi": [
      "फ़ाइल और जानकारी", "थंबनेल और दर्शक", "कैप्शन और चैप्टर", "आखिरी स्क्रीन और टिप्पणियां", "दिखने की सेटिंग और समीक्षा", "अपलोड के चरण",
      "वापस जाएं", "आगे बढ़ें", "पहले कोई वीडियो फ़ाइल चुनें", "वीडियो में बदलाव करें", "सेव करें", "ड्राफ़्ट सेव करें",
      "शेड्यूल करें", "{total} में से चरण {n}", "एक साथ {n} हिस्से", "फ़ाइल अपलोड होने के दौरान भी आप चरण भरते रह सकते हैं.", "बदलाव सेव हो गए", "अपलोड पूरा होते ही इसे पब्लिश कर दिया जाएगा",
      "अपलोड", "दूसरा वीडियो अपलोड करें", "वीडियो की प्रोसेसिंग पूरी होने के बाद आप फ़्रेम चुन सकेंगे.", "आपके वीडियो से फ़्रेम लिए जा रहे हैं…", "इस वीडियो से फ़्रेम नहीं लिए जा सके", "{time} पर मौजूद फ़्रेम इस्तेमाल करें",
      "आपके वीडियो के फ़्रेम", "थंबनेल के लिए वीडियो का कोई पल चुनें.", "डाउनलोड", "वीडियो की प्रोसेसिंग पूरी होने के बाद प्रीव्यू दिखेगा.", "समीक्षा", "वीडियो का लिंक",
      "टूल",
    ],
    "co": [
      "Schedariu è detaglii", "Miniatura è publicu", "Sottutituli è capituli", "Screni finali è cummenti", "Visibilità è verificazione", "Tappe di u caricamentu",
      "Ritornu", "Seguente", "Sceglite prima un schedariu video", "Mudificà u video", "Arregistrà", "Arregistrà a bozza",
      "Prugrammà", "Tappa {n} di {total}", "{n} parte à tempu", "Pudete cuntinuà à riempie e tappe mentre chì u schedariu si carica.", "Mudificazioni arregistrate", "Serà publicatu appena finitu u caricamentu",
      "Caricamenti", "Caricà un altru video", "Puderete sceglie una maghjina quandu u trattamentu di u video serà finitu.", "Estrazzione di maghjine da u vostru video…", "Ùn hè micca statu pussibule d'estrae maghjine da stu video", "Aduprà a maghjina à {time}",
      "Maghjine di u vostru video", "Sceglite un mumentu di u video per aduprallu cum'è miniatura.", "Scaricamenti", "L'anteprima apparisce quandu u trattamentu di u video serà finitu.", "Verificazione", "Ligame di u video",
      "Arnesi",
    ],
  };
  const regional = {
    "en-GB": { svpUpFramesNone: "Could not take frames from this video", svpUpPublishAfter: "It will be published as soon as the upload finishes" },
    "es-ES": {
      svpUpChooseFirst: "Primero elige un archivo de vídeo", svpUpEditTitle: "Editar vídeo", svpUpSaved: "Se han guardado los cambios",
      svpUpAnother: "Subir otro vídeo", svpUpThumbLater: "Podrás elegir un fotograma cuando termine de procesarse el vídeo.",
      svpUpFramesLoading: "Tomando fotogramas del vídeo…", svpUpFramesNone: "No se han podido tomar fotogramas de este vídeo",
      svpUpFrames: "Fotogramas del vídeo", svpUpFramesHelp: "Elige un momento del vídeo para usarlo como miniatura.",
      svpUpPreviewLater: "La vista previa aparecerá cuando termine de procesarse el vídeo.", svpUpVideoLink: "Enlace del vídeo",
    },
    "es-US": {},
    "fr-CA": {
      svpUpStepEnd: "Écrans de fin et commentaires", svpUpSteps: "Étapes du téléversement", svpUpUploads: "Téléversements",
      svpUpAnother: "Téléverser une autre vidéo", svpUpBackground: "Vous pouvez continuer à remplir les étapes pendant le téléversement du fichier.",
      svpUpPublishAfter: "La vidéo sera publiée dès la fin du téléversement",
    },
    "pt-PT": {
      svpUpSteps: "Passos do carregamento", svpUpStepFile: "Ficheiro e detalhes", svpUpStepEnd: "Ecrãs finais e comentários",
      svpUpNext: "Seguinte", svpUpChooseFirst: "Primeiro escolha um ficheiro de vídeo", svpUpSave: "Guardar", svpUpSaveDraft: "Guardar rascunho",
      svpUpSchedule: "Agendar", svpUpStepOf: "Passo {n} de {total}", svpUpBackground: "Pode continuar a preencher os passos enquanto o ficheiro é carregado.",
      svpUpSaved: "Alterações guardadas", svpUpPublishAfter: "Será publicado assim que o carregamento terminar", svpUpUploads: "Carregamentos",
      svpUpAnother: "Carregar outro vídeo", svpUpThumbLater: "Poderá escolher uma imagem quando o processamento do vídeo terminar.",
      svpUpFramesLoading: "A obter imagens do vídeo…", svpUpFramesNone: "Não foi possível obter imagens deste vídeo", svpUpFrameAt: "Usar a imagem em {time}",
      svpUpFrames: "Imagens do vídeo", svpUpDownloads: "Transferências", svpUpPreviewLater: "A pré-visualização aparece quando o processamento do vídeo terminar.",
    },
  };
  // The 4-step layout (Details, Captions & end screens, Checks, Visibility), its preview panel and checks
  const KEYS_STEPS = [
    "svpUpStepDetails", "svpUpStepCaptionsEnd", "svpUpStepChecks", "svpUpStepVisibility", "svpUpPreview",
    "svpCheckUpload", "svpCheckUploaded", "svpCheckOk", "svpCheckFix",
    "svpCheckTitle", "svpCheckTitleMissing", "svpCheckThumbnail", "svpCheckThumbnailMissing",
    "svpCheckAudience", "svpCheckChapters", "svpCheckChaptersNone", "svpCheckChaptersIssue",
    "svpChecksAllGood", "svpChecksRunning", "svpChecksIssues", "svpChecksHelp", "svpChecksVideo", "svpChecksDetails",
  ];
  const fullSteps = {
    "en-US": [
      "Details", "Captions & end screens", "Checks", "Visibility", "Preview",
      "Upload", "Uploaded", "Looks good", "Fix",
      "Title", "Add a title", "Thumbnail", "Pick a thumbnail, or wait for the generated ones",
      "Audience", "Chapters", "No chapters", "Some chapters need a fix",
      "All checks passed", "Checks are still running", "Things to review: {n}",
      "Checks run on their own while you work. You can publish anytime; the video goes live once processing finishes.", "Video checks", "Details checks",
    ],
    "es-419": [
      "Detalles", "Subtítulos y pantallas finales", "Revisiones", "Visibilidad", "Vista previa",
      "Subida", "Subido", "Todo bien", "Corregir",
      "Título", "Agrega un título", "Miniatura", "Elige una miniatura o espera a que se generen",
      "Público", "Capítulos", "Sin capítulos", "Algunos capítulos necesitan correcciones",
      "Se aprobaron todas las revisiones", "Las revisiones siguen en curso", "Elementos para revisar: {n}",
      "Las revisiones se hacen solas mientras trabajas. Puedes publicar cuando quieras; el video se publica cuando termina el procesamiento.", "Revisiones del video", "Revisiones de los detalles",
    ],
    "fr-FR": [
      "Détails", "Sous-titres et écrans de fin", "Vérifications", "Visibilité", "Aperçu",
      "Mise en ligne", "Mise en ligne terminée", "Tout est bon", "Corriger",
      "Titre", "Ajoutez un titre", "Miniature", "Choisissez une miniature ou attendez celles générées automatiquement",
      "Audience", "Chapitres", "Aucun chapitre", "Certains chapitres sont à corriger",
      "Toutes les vérifications sont réussies", "Des vérifications sont encore en cours", "Points à vérifier : {n}",
      "Les vérifications se font automatiquement pendant que vous travaillez. Vous pouvez publier à tout moment ; la vidéo sera en ligne une fois le traitement terminé.", "Vérifications de la vidéo", "Vérifications des détails",
    ],
    "de": [
      "Details", "Untertitel & Endcards", "Prüfungen", "Sichtbarkeit", "Vorschau",
      "Upload", "Hochgeladen", "Sieht gut aus", "Beheben",
      "Titel", "Füge einen Titel hinzu", "Thumbnail", "Wähle ein Thumbnail aus oder warte auf die automatisch erstellten",
      "Zielgruppe", "Kapitel", "Keine Kapitel", "Einige Kapitel müssen korrigiert werden",
      "Alle Prüfungen bestanden", "Prüfungen laufen noch", "Zu überprüfen: {n}",
      "Die Prüfungen laufen automatisch, während du arbeitest. Du kannst jederzeit veröffentlichen; das Video geht online, sobald die Verarbeitung abgeschlossen ist.", "Videoprüfungen", "Detailprüfungen",
    ],
    "it": [
      "Dettagli", "Sottotitoli e schermate finali", "Controlli", "Visibilità", "Anteprima",
      "Caricamento", "Caricato", "Tutto a posto", "Correggi",
      "Titolo", "Aggiungi un titolo", "Miniatura", "Scegli una miniatura o attendi quelle generate",
      "Pubblico", "Capitoli", "Nessun capitolo", "Alcuni capitoli vanno corretti",
      "Tutti i controlli superati", "Controlli ancora in corso", "Elementi da rivedere: {n}",
      "I controlli vengono eseguiti automaticamente mentre lavori. Puoi pubblicare in qualsiasi momento; il video sarà online al termine dell'elaborazione.", "Controlli del video", "Controlli dei dettagli",
    ],
    "pt-BR": [
      "Detalhes", "Legendas e telas finais", "Verificações", "Visibilidade", "Prévia",
      "Envio", "Enviado", "Tudo certo", "Corrigir",
      "Título", "Adicione um título", "Miniatura", "Escolha uma miniatura ou aguarde as geradas automaticamente",
      "Público", "Capítulos", "Nenhum capítulo", "Alguns capítulos precisam de correção",
      "Todas as verificações foram aprovadas", "As verificações ainda estão em andamento", "Itens para revisar: {n}",
      "As verificações acontecem automaticamente enquanto você trabalha. Você pode publicar quando quiser; o vídeo entra no ar quando o processamento terminar.", "Verificações do vídeo", "Verificações dos detalhes",
    ],
    "zh-CN": [
      "详细信息", "字幕和片尾画面", "检查", "公开范围", "预览",
      "上传", "已上传", "没有问题", "修正",
      "标题", "添加标题", "缩略图", "选择缩略图，或等待自动生成",
      "观众", "章节", "没有章节", "部分章节需要修正",
      "已通过所有检查", "检查仍在进行中", "待查看事项：{n}",
      "检查会在你编辑时自动进行。你可以随时发布；视频会在处理完成后上线。", "视频检查", "详细信息检查",
    ],
    "zh-TW": [
      "詳細資料", "字幕和結束畫面", "檢查", "瀏覽權限", "預覽",
      "上傳", "已上傳", "沒有問題", "修正",
      "標題", "新增標題", "縮圖", "選擇縮圖，或等待系統自動產生",
      "觀眾", "章節", "沒有章節", "部分章節需要修正",
      "已通過所有檢查", "檢查仍在進行中", "待查看項目：{n}",
      "系統會在你編輯時自動進行檢查。你隨時可以發布；影片會在處理完成後上線。", "影片檢查", "詳細資料檢查",
    ],
    "ko": [
      "세부정보", "자막 및 최종 화면", "검사", "공개 범위", "미리보기",
      "업로드", "업로드됨", "문제 없음", "수정",
      "제목", "제목을 추가하세요", "썸네일", "썸네일을 선택하거나 자동 생성될 때까지 기다리세요",
      "시청자층", "챕터", "챕터 없음", "일부 챕터를 수정해야 합니다",
      "모든 검사를 통과했습니다", "검사가 아직 진행 중입니다", "검토할 항목: {n}개",
      "작업하는 동안 검사가 자동으로 진행됩니다. 언제든지 게시할 수 있으며, 처리가 끝나면 동영상이 공개됩니다.", "동영상 검사", "세부정보 검사",
    ],
    "ar": [
      "التفاصيل", "الترجمة والشاشات النهائية", "عمليات الفحص", "الظهور", "معاينة",
      "التحميل", "تم التحميل", "كل شيء جيد", "إصلاح",
      "العنوان", "أضِف عنوانًا", "الصورة المصغّرة", "اختر صورة مصغّرة أو انتظر الصور التي يتم إنشاؤها تلقائيًا",
      "الجمهور", "الفصول", "لا توجد فصول", "بعض الفصول تحتاج إلى إصلاح",
      "تم اجتياز جميع عمليات الفحص", "لا تزال عمليات الفحص جارية", "عناصر للمراجعة: {n}",
      "تُجرى عمليات الفحص تلقائيًا أثناء عملك. يمكنك النشر في أي وقت، وسيصبح الفيديو متاحًا بعد انتهاء المعالجة.", "فحص الفيديو", "فحص التفاصيل",
    ],
    "hi": [
      "जानकारी", "कैप्शन और आखिरी स्क्रीन", "जांच", "दिखने की सेटिंग", "झलक",
      "अपलोड", "अपलोड हो गया", "सब ठीक है", "ठीक करें",
      "टाइटल", "टाइटल जोड़ें", "थंबनेल", "कोई थंबनेल चुनें या अपने-आप बनने वाले थंबनेल का इंतज़ार करें",
      "दर्शक", "चैप्टर", "कोई चैप्टर नहीं", "कुछ चैप्टर ठीक करने होंगे",
      "सभी जांच पूरी हो गईं", "जांच अभी चल रही है", "देखने लायक आइटम: {n}",
      "आपके काम करते समय जांच अपने-आप होती रहती है. आप कभी भी पब्लिश कर सकते हैं; प्रोसेसिंग पूरी होने पर वीडियो लाइव हो जाएगा.", "वीडियो की जांच", "जानकारी की जांच",
    ],
    "co": [
      "Detaglii", "Sottutituli è screni finali", "Verificazioni", "Visibilità", "Anteprima",
      "Caricamentu", "Caricatu", "Tuttu bè", "Currege",
      "Titulu", "Aghjunghjite un titulu", "Miniatura", "Sceglite una miniatura o aspettate quelle generate",
      "Publicu", "Capituli", "Nisun capitulu", "Certi capituli anu da esse currecti",
      "Tutte e verificazioni sò passate", "E verificazioni sò sempre in corsu", "Elementi à verificà: {n}",
      "E verificazioni si facenu da per elle mentre chì travagliate. Pudete publicà quandu vulete; u video serà in linea quandu u trattamentu serà finitu.", "Verificazioni di u video", "Verificazioni di i detaglii",
    ],
  };
  const regionalSteps = {
    "es-ES": {
      svpUpStepChecks: "Comprobaciones", svpCheckTitleMissing: "Añade un título", svpChecksAllGood: "Se han superado todas las comprobaciones",
      svpChecksRunning: "Las comprobaciones siguen en curso", svpChecksIssues: "Elementos que revisar: {n}",
      svpChecksHelp: "Las comprobaciones se hacen solas mientras trabajas. Puedes publicar cuando quieras; el vídeo se publica cuando termina el procesamiento.",
      svpChecksVideo: "Comprobaciones del vídeo", svpChecksDetails: "Comprobaciones de los detalles",
    },
    "fr-CA": { svpCheckUpload: "Téléversement", svpCheckUploaded: "Téléversement terminé" },
    "pt-PT": {
      svpUpStepCaptionsEnd: "Legendas e ecrãs finais", svpUpPreview: "Pré-visualização", svpCheckUpload: "Carregamento", svpCheckUploaded: "Carregado",
      svpChecksRunning: "As verificações ainda estão a decorrer",
      svpChecksHelp: "As verificações são feitas automaticamente enquanto trabalha. Pode publicar quando quiser; o vídeo fica disponível quando o processamento terminar.",
    },
  };
  for (const [locale, list] of Object.entries(fullSteps)) {
    if (list.length !== KEYS_STEPS.length) console.warn("svp-upload-i18n: " + locale + " has " + list.length + " step strings, expected " + KEYS_STEPS.length);
    KEYS_STEPS.forEach((key, index) => { if (list[index] !== undefined) full[locale].push(list[index]); });
  }
  KEYS.push(...KEYS_STEPS);
  for (const [locale, values] of Object.entries(regionalSteps)) Object.assign(regional[locale], values);
  const strings = {};
  for (const [locale, list] of Object.entries(full)) {
    if (list.length !== KEYS.length) console.warn("svp-upload-i18n: " + locale + " has " + list.length + " strings, expected " + KEYS.length);
    strings[locale] = {};
    KEYS.forEach((key, index) => { if (list[index] !== undefined) strings[locale][key] = list[index]; });
  }
  for (const [locale, values] of Object.entries(regional)) strings[locale] = { ...(strings[locale] || {}), ...values };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
  window.SVPUploadStrings = strings;
})();
