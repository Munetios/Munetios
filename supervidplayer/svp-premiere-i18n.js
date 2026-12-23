/*!
 * SuperVidPlayer premieres and sections strings, in the 17 Munetios locales: the premiere countdown (and its music)
 * on the watch page, live chat (pins, reactions, badges), the Premiere option in the upload dialog, and the Music, Gaming, Live, Podcasts, Learning and News pages.
 * Full locales list every string in KEYS order. Regional locales only list what differs:
 * en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR, pt-PT→pt-BR (Expressive UI fills the rest from the parent).
 */
(function () {
  "use strict";
  const KEYS = [
    "svpPremiere", "svpPremiereLive", "svpPremiereIn", "svpPremiereStarting", "svpPremiereStarts", "svpPremiereChat", "svpPremiereOpenChat",
    "svpPremiereDays", "svpPremiereHours", "svpPremiereMinutes", "svpPremiereSeconds", "svpPremiereDaysShort", "svpPremiereLeft",
    "svpUpPremiere", "svpUpPremiereHelpNow", "svpUpPremiereHelpScheduled", "svpUpPremiereLocked",
    "svpExploreSubMusic", "svpExploreSubGaming", "svpExploreSubLive", "svpExploreSubPodcasts", "svpExploreSubLearning", "svpExploreSubNews",
    "svpExploreFeatured", "svpExploreLiveAndPremieres", "svpExploreLatest", "svpExploreLiveAll", "svpExploreLiveNow", "svpExploreRank",
    "svpExploreWatch", "svpExploreWaitingRoom", "svpExploreEmpty", "svpExploreEmptyBody", "svpExploreError", "svpExploreShowMore",
  ];
  const full = {
    "en-US": [
      "Premiere", "Premiering now", "Premieres in", "Starting now…", "Starts {date}", "Live chat is open while you wait", "Open chat",
      "days", "hours", "min", "sec", "{n}d", "{time} left",
      "Premiere", "Starts with a 1-minute countdown and live chat when you publish.", "Starts with a countdown and live chat at the scheduled time. Viewers can wait on the watch page.", "This video premiered. A premiere can't change after it's published.",
      "Music videos, performances and more", "Gameplay, walkthroughs and esports", "Live streams and premieres", "Shows and conversations", "Lessons, tutorials and explainers", "The latest stories and reports",
      "Featured", "Live now and premieres", "Latest videos", "Live and premiere videos", "Live now", "#{n} on the leaderboard",
      "Watch", "Join the wait", "Nothing here yet", "New videos in this section will show up here.", "Couldn't load this section", "Show more",
    ],
    "es-419": [
      "Estreno", "Estrenando ahora", "Se estrena en", "Comenzando…", "Comienza el {date}", "El chat en vivo está abierto mientras esperas", "Abrir chat",
      "días", "horas", "min", "s", "{n} d", "Faltan {time}",
      "Estreno", "Comienza con una cuenta regresiva de 1 minuto y chat en vivo al publicarlo.", "Comienza con una cuenta regresiva y chat en vivo a la hora programada. Los usuarios pueden esperar en la página del video.", "Este video ya se estrenó. Un estreno no se puede cambiar después de publicarlo.",
      "Videos musicales, presentaciones y más", "Partidas, guías y deportes electrónicos", "Transmisiones en vivo y estrenos", "Programas y conversaciones", "Lecciones, tutoriales y explicaciones", "Las noticias y los reportajes más recientes",
      "Destacados", "En vivo y estrenos", "Videos más recientes", "Videos en vivo y estrenos", "En vivo", "N.º {n} en la clasificación",
      "Mirar", "Esperar el estreno", "Todavía no hay nada", "Los videos nuevos de esta sección aparecerán aquí.", "No se pudo cargar esta sección", "Mostrar más",
    ],
    "fr-FR": [
      "Première", "Première en cours", "Première dans", "Démarrage…", "Commence le {date}", "Le chat en direct est ouvert pendant l'attente", "Ouvrir le chat",
      "jours", "heures", "min", "s", "{n} j", "Encore {time}",
      "Première", "Commence par un compte à rebours d'une minute et un chat en direct à la publication.", "Commence par un compte à rebours et un chat en direct à l'heure programmée. Les spectateurs peuvent patienter sur la page de la vidéo.", "Cette vidéo a déjà eu sa première. Une première ne peut plus être modifiée après la publication.",
      "Clips, performances et plus encore", "Parties, soluces et e-sport", "Directs et premières", "Émissions et conversations", "Leçons, tutoriels et explications", "Les dernières actualités et les derniers reportages",
      "À la une", "En direct et premières", "Dernières vidéos", "Vidéos en direct et premières", "En direct", "N° {n} du classement",
      "Regarder", "Patienter avant la première", "Rien pour le moment", "Les nouvelles vidéos de cette section apparaîtront ici.", "Impossible de charger cette section", "Afficher plus",
    ],
    "de": [
      "Premiere", "Premiere läuft", "Premiere in", "Startet jetzt …", "Beginnt am {date}", "Der Livechat ist während der Wartezeit geöffnet", "Chat öffnen",
      "Tage", "Stunden", "Min.", "Sek.", "{n} T.", "Noch {time}",
      "Premiere", "Beginnt beim Veröffentlichen mit einem 1-minütigen Countdown und Livechat.", "Beginnt zur geplanten Zeit mit einem Countdown und Livechat. Zuschauer können auf der Videoseite warten.", "Dieses Video hatte bereits Premiere. Eine Premiere kann nach der Veröffentlichung nicht mehr geändert werden.",
      "Musikvideos, Auftritte und mehr", "Gameplay, Walkthroughs und E-Sport", "Livestreams und Premieren", "Sendungen und Gespräche", "Lektionen, Tutorials und Erklärvideos", "Die neuesten Nachrichten und Berichte",
      "Empfohlen", "Live und Premieren", "Neueste Videos", "Live- und Premierenvideos", "Jetzt live", "Platz {n} der Bestenliste",
      "Ansehen", "Auf die Premiere warten", "Hier ist noch nichts", "Neue Videos aus diesem Bereich erscheinen hier.", "Dieser Bereich konnte nicht geladen werden", "Mehr anzeigen",
    ],
    "it": [
      "Prima visione", "Prima visione in corso", "Prima visione tra", "Sta per iniziare…", "Inizia {date}", "La chat dal vivo è aperta durante l'attesa", "Apri chat",
      "giorni", "ore", "min", "sec", "{n} g", "Mancano {time}",
      "Prima visione", "Inizia con un conto alla rovescia di 1 minuto e la chat dal vivo quando pubblichi.", "Inizia con un conto alla rovescia e la chat dal vivo all'ora programmata. Gli spettatori possono attendere nella pagina del video.", "Questo video ha già avuto la prima visione. Una prima visione non si può modificare dopo la pubblicazione.",
      "Video musicali, esibizioni e altro", "Gameplay, guide ed eSport", "Dirette e prime visioni", "Programmi e conversazioni", "Lezioni, tutorial e spiegazioni", "Le notizie e i servizi più recenti",
      "In evidenza", "In diretta e prime visioni", "Video più recenti", "Video in diretta e prime visioni", "In diretta", "N. {n} in classifica",
      "Guarda", "Attendi la prima visione", "Ancora niente qui", "I nuovi video di questa sezione appariranno qui.", "Impossibile caricare questa sezione", "Mostra altro",
    ],
    "pt-BR": [
      "Estreia", "Estreando agora", "Estreia em", "Começando…", "Começa em {date}", "O chat ao vivo fica aberto enquanto você espera", "Abrir chat",
      "dias", "horas", "min", "s", "{n} d", "Faltam {time}",
      "Estreia", "Começa com uma contagem regressiva de 1 minuto e chat ao vivo quando você publicar.", "Começa com uma contagem regressiva e chat ao vivo no horário programado. Os espectadores podem esperar na página do vídeo.", "Este vídeo já estreou. Não é possível mudar uma estreia depois da publicação.",
      "Clipes, apresentações e muito mais", "Gameplays, detonados e e-sports", "Transmissões ao vivo e estreias", "Programas e conversas", "Aulas, tutoriais e explicações", "As notícias e reportagens mais recentes",
      "Destaques", "Ao vivo e estreias", "Vídeos mais recentes", "Vídeos ao vivo e estreias", "Ao vivo", "Nº {n} no ranking",
      "Assistir", "Esperar a estreia", "Nada por aqui ainda", "Os novos vídeos desta seção vão aparecer aqui.", "Não foi possível carregar esta seção", "Mostrar mais",
    ],
    "zh-CN": [
      "首映", "正在首映", "距首映还有", "即将开始…", "{date}开始", "等待期间可以使用实时聊天", "打开聊天",
      "天", "小时", "分", "秒", "{n}天", "还剩 {time}",
      "首映", "发布时先进行 1 分钟倒计时，并开放实时聊天。", "在预定时间以倒计时和实时聊天开始。观众可以在观看页面等待。", "此视频已首映。发布后无法更改首映设置。",
      "音乐视频、现场表演等", "游戏实况、攻略和电竞", "直播和首映", "节目和访谈", "课程、教程和讲解", "最新新闻和报道",
      "精选", "正在直播和首映", "最新视频", "直播和首映视频", "正在直播", "排行榜第 {n} 名",
      "观看", "等待首映", "暂时没有内容", "此版块的新视频会显示在这里。", "无法加载此版块", "显示更多",
    ],
    "zh-TW": [
      "首播", "正在首播", "距離首播還有", "即將開始…", "{date}開始", "等待期間可以使用聊天室", "開啟聊天室",
      "天", "小時", "分", "秒", "{n} 天", "剩下 {time}",
      "首播", "發布時會先倒數 1 分鐘，並開放聊天室。", "在排定時間以倒數計時和聊天室開始。觀眾可以在觀看頁面等待。", "這部影片已首播。發布後就無法變更首播設定。",
      "音樂影片、現場表演等", "遊戲實況、攻略和電競", "直播和首播", "節目和對談", "課程、教學和解說", "最新新聞和報導",
      "精選", "直播中和首播", "最新影片", "直播和首播影片", "直播中", "排行榜第 {n} 名",
      "觀看", "等待首播", "目前還沒有內容", "這個版面的新影片會顯示在這裡。", "無法載入這個版面", "顯示更多",
    ],
    "ko": [
      "최초 공개", "지금 최초 공개 중", "최초 공개까지", "곧 시작합니다…", "{date}에 시작", "기다리는 동안 실시간 채팅을 이용할 수 있습니다", "채팅 열기",
      "일", "시간", "분", "초", "{n}일", "{time} 남음",
      "최초 공개", "게시하면 1분 카운트다운과 실시간 채팅으로 시작합니다.", "예약된 시간에 카운트다운과 실시간 채팅으로 시작합니다. 시청자는 시청 페이지에서 기다릴 수 있습니다.", "이 동영상은 이미 최초 공개되었습니다. 게시한 후에는 최초 공개를 변경할 수 없습니다.",
      "뮤직비디오, 공연 등", "게임 플레이, 공략, e스포츠", "실시간 스트림 및 최초 공개", "프로그램 및 대화", "강의, 튜토리얼, 해설", "최신 뉴스 및 보도",
      "추천", "실시간 및 최초 공개", "최신 동영상", "실시간 및 최초 공개 동영상", "실시간", "순위표 {n}위",
      "보기", "최초 공개 기다리기", "아직 아무것도 없습니다", "이 섹션의 새 동영상이 여기에 표시됩니다.", "이 섹션을 불러올 수 없습니다", "더보기",
    ],
    "ar": [
      "عرض أول", "يُعرض لأول مرة الآن", "العرض الأول بعد", "سيبدأ الآن…", "يبدأ في {date}", "الدردشة المباشرة مفتوحة أثناء الانتظار", "فتح الدردشة",
      "أيام", "ساعات", "دقيقة", "ثانية", "{n} ي", "متبقٍ {time}",
      "عرض أول", "يبدأ بعدّ تنازلي لمدة دقيقة واحدة ودردشة مباشرة عند النشر.", "يبدأ بعدّ تنازلي ودردشة مباشرة في الوقت المحدد. يمكن للمشاهدين الانتظار في صفحة الفيديو.", "تم العرض الأول لهذا الفيديو. لا يمكن تغيير العرض الأول بعد النشر.",
      "فيديوهات موسيقية وعروض حية والمزيد", "طريقة اللعب والشروحات والرياضات الإلكترونية", "البث المباشر والعروض الأولى", "برامج ومحادثات", "دروس وشروحات وتوضيحات", "أحدث الأخبار والتقارير",
      "مميّز", "مباشر الآن والعروض الأولى", "أحدث الفيديوهات", "فيديوهات البث المباشر والعروض الأولى", "مباشر الآن", "رقم {n} في لوحة الصدارة",
      "مشاهدة", "انتظر العرض الأول", "لا يوجد شيء هنا بعد", "ستظهر هنا الفيديوهات الجديدة في هذا القسم.", "تعذّر تحميل هذا القسم", "عرض المزيد",
    ],
    "hi": [
      "प्रीमियर", "अभी प्रीमियर हो रहा है", "प्रीमियर में बाकी", "शुरू हो रहा है…", "{date} को शुरू होगा", "इंतज़ार के दौरान लाइव चैट खुली है", "चैट खोलें",
      "दिन", "घंटे", "मिनट", "सेकंड", "{n} दिन", "{time} बाकी",
      "प्रीमियर", "पब्लिश करने पर 1 मिनट की उलटी गिनती और लाइव चैट के साथ शुरू होगा.", "शेड्यूल किए गए समय पर उलटी गिनती और लाइव चैट के साथ शुरू होगा. दर्शक वीडियो पेज पर इंतज़ार कर सकते हैं.", "इस वीडियो का प्रीमियर हो चुका है. पब्लिश करने के बाद प्रीमियर नहीं बदला जा सकता.",
      "म्यूज़िक वीडियो, परफ़ॉर्मेंस और बहुत कुछ", "गेमप्ले, वॉकथ्रू और ई-स्पोर्ट्स", "लाइव स्ट्रीम और प्रीमियर", "शो और बातचीत", "पाठ, ट्यूटोरियल और जानकारी वाले वीडियो", "ताज़ा खबरें और रिपोर्ट",
      "खास", "अभी लाइव और प्रीमियर", "नए वीडियो", "लाइव और प्रीमियर वीडियो", "अभी लाइव", "लीडरबोर्ड पर #{n}",
      "देखें", "प्रीमियर का इंतज़ार करें", "अभी यहां कुछ नहीं है", "इस सेक्शन के नए वीडियो यहां दिखेंगे.", "यह सेक्शन लोड नहीं हो सका", "और दिखाएं",
    ],
    "co": [
      "Prima", "Prima in corsu", "Prima in", "Principia…", "Principia u {date}", "U chat in diretta hè apertu mentre aspettate", "Apre u chat",
      "ghjorni", "ore", "min", "sec", "{n} g", "Fermanu {time}",
      "Prima", "Principia cù un contu à a riversa d'un minutu è u chat in diretta quandu publicate.", "Principia cù un contu à a riversa è u chat in diretta à l'ora prugrammata. I spettatori ponu aspettà nant'à a pagina di u video.", "Stu video hà digià avutu a so prima. Una prima ùn si pò più cambià dopu a publicazione.",
      "Video musicali, spettaculi è assai di più", "Partite, guide è e-sport", "Dirette è prime", "Emissioni è cunversazioni", "Lezzioni, tutoriali è spiegazioni", "L'ultime nutizie è i reportaggi",
      "In vetrina", "In diretta è prime", "Ultimi video", "Video in diretta è prime", "In diretta", "N° {n} di a classifica",
      "Fighjà", "Aspettà a prima", "Ùn ci hè ancu nunda quì", "I novi video di sta sezzione appariscenu quì.", "Ùn hè micca statu pussibule di caricà sta sezzione", "Vede di più",
    ],
  };
  const regional = {
    "en-GB": { svpUpPremiereLocked: "This video premiered. A premiere cannot change after it is published.", svpExploreError: "Could not load this section" },
    "es-ES": {
      svpPremiereChat: "El chat en directo está abierto mientras esperas", svpPremiereLive: "Estrenándose ahora",
      svpUpPremiereHelpNow: "Empieza con una cuenta atrás de 1 minuto y chat en directo al publicarlo.",
      svpUpPremiereHelpScheduled: "Empieza con una cuenta atrás y chat en directo a la hora programada. Los usuarios pueden esperar en la página del vídeo.",
      svpUpPremiereLocked: "Este vídeo ya se ha estrenado. Un estreno no se puede cambiar después de publicarlo.",
      svpExploreSubMusic: "Vídeos musicales, actuaciones y más", svpExploreSubLive: "Emisiones en directo y estrenos",
      svpExploreLiveAndPremieres: "En directo y estrenos", svpExploreLatest: "Vídeos más recientes", svpExploreLiveAll: "Vídeos en directo y estrenos",
      svpExploreLiveNow: "En directo", svpExploreWatch: "Ver", svpExploreEmptyBody: "Los vídeos nuevos de esta sección aparecerán aquí.",
      svpExploreError: "No se ha podido cargar esta sección",
    },
    "es-US": {},
    "fr-CA": { svpPremiereChat: "Le clavardage en direct est ouvert pendant l'attente", svpPremiereOpenChat: "Ouvrir le clavardage" },
    "pt-PT": {
      svpPremiereLive: "Em estreia agora", svpPremiereStarting: "A começar…", svpPremiereChat: "O chat em direto está aberto enquanto espera",
      svpUpPremiereHelpNow: "Começa com uma contagem decrescente de 1 minuto e chat em direto quando publicar.",
      svpUpPremiereHelpScheduled: "Começa com uma contagem decrescente e chat em direto à hora agendada. Os espetadores podem esperar na página do vídeo.",
      svpExploreSubLive: "Transmissões em direto e estreias", svpExploreLiveAndPremieres: "Em direto e estreias", svpExploreLiveAll: "Vídeos em direto e estreias",
      svpExploreLiveNow: "Em direto", svpExploreSubGaming: "Gameplays, guias e e-sports", svpExploreRank: "N.º {n} na classificação",
      svpExploreEmpty: "Ainda não há nada aqui", svpExploreEmptyBody: "Os novos vídeos desta secção vão aparecer aqui.", svpExploreError: "Não foi possível carregar esta secção",
    },
  };
  // Live chat upgrades and countdown music, by name
  const named = {
    "en-US": { svpAskTitle: "Answers from SuperVidPlayer videos", svpAskLoading: "Finding moments", svpAskMore: "Show {n} more moments", svpAskEmpty: "No video moments answer this yet. Try other words, or look through the results below.", svpChNoShorts: "No Shorts yet", svpSearchOrAsk: "Search or ask Munetios AI", svpAskAi: "Ask", svpAskAiLabel: "Ask Munetios AI", svpSideShowAll: "Show all", svpSideNewVideo: "New video", svpExploreSlide: "Slide {n} of {total}", svpExplorePause: "Pause slideshow", svpExplorePlay: "Play slideshow", svpChatCreator: "Creator", svpChatPin: "Pin message", svpChatUnpin: "Unpin", svpChatPinned: "Pinned", svpChatReact: "Reactions", svpChatReactWith: "React with {emoji}", svpChatLiveBadge: "Live", svpChatPremiereBadge: "Premiere chat", svpPremiereMusic: "Countdown music", svpPremiereMusicOn: "Music on", svpPremiereMusicOff: "Music off", svpPremiereMusicTap: "Tap for music" },
    "es-419": { svpAskTitle: "Respuestas de videos de SuperVidPlayer", svpAskLoading: "Buscando momentos", svpAskMore: "Mostrar {n} momentos más", svpAskEmpty: "Todavía ningún momento de video responde a esto. Prueba con otras palabras o revisa los resultados de abajo.", svpChNoShorts: "Aún no hay Shorts", svpSearchOrAsk: "Busca o pregunta a Munetios AI", svpAskAi: "Preguntar", svpAskAiLabel: "Preguntar a Munetios AI", svpSideShowAll: "Mostrar todo", svpSideNewVideo: "Video nuevo", svpExploreSlide: "Diapositiva {n} de {total}", svpExplorePause: "Pausar presentación", svpExplorePlay: "Reproducir presentación", svpChatCreator: "Creador", svpChatPin: "Fijar mensaje", svpChatUnpin: "Dejar de fijar", svpChatPinned: "Fijado", svpChatReact: "Reacciones", svpChatReactWith: "Reaccionar con {emoji}", svpChatLiveBadge: "En vivo", svpChatPremiereBadge: "Chat del estreno", svpPremiereMusic: "Música de la cuenta regresiva", svpPremiereMusicOn: "Música activada", svpPremiereMusicOff: "Música desactivada", svpPremiereMusicTap: "Toca para escuchar música" },
    "fr-FR": { svpAskTitle: "Réponses tirées des vidéos SuperVidPlayer", svpAskLoading: "Recherche de moments", svpAskMore: "Afficher {n} autres moments", svpAskEmpty: "Aucun moment vidéo ne répond encore à cette question. Essayez d’autres mots ou parcourez les résultats ci-dessous.", svpChNoShorts: "Aucun Short pour le moment", svpSearchOrAsk: "Rechercher ou demander à Munetios AI", svpAskAi: "Demander", svpAskAiLabel: "Demander à Munetios AI", svpSideShowAll: "Tout afficher", svpSideNewVideo: "Nouvelle vidéo", svpExploreSlide: "Diapositive {n} sur {total}", svpExplorePause: "Mettre le diaporama en pause", svpExplorePlay: "Lancer le diaporama", svpChatCreator: "Créateur", svpChatPin: "Épingler le message", svpChatUnpin: "Désépingler", svpChatPinned: "Épinglé", svpChatReact: "Réactions", svpChatReactWith: "Réagir avec {emoji}", svpChatLiveBadge: "En direct", svpChatPremiereBadge: "Chat de la première", svpPremiereMusic: "Musique du compte à rebours", svpPremiereMusicOn: "Musique activée", svpPremiereMusicOff: "Musique désactivée", svpPremiereMusicTap: "Touchez pour la musique" },
    "de": { svpAskTitle: "Antworten aus SuperVidPlayer-Videos", svpAskLoading: "Momente werden gesucht", svpAskMore: "{n} weitere Momente anzeigen", svpAskEmpty: "Noch beantwortet kein Videomoment diese Frage. Versuche andere Wörter oder sieh dir die Ergebnisse unten an.", svpChNoShorts: "Noch keine Shorts", svpSearchOrAsk: "Suchen oder Munetios AI fragen", svpAskAi: "Fragen", svpAskAiLabel: "Munetios AI fragen", svpSideShowAll: "Alle anzeigen", svpSideNewVideo: "Neues Video", svpExploreSlide: "Folie {n} von {total}", svpExplorePause: "Diashow pausieren", svpExplorePlay: "Diashow abspielen", svpChatCreator: "Creator", svpChatPin: "Nachricht anpinnen", svpChatUnpin: "Loslösen", svpChatPinned: "Angepinnt", svpChatReact: "Reaktionen", svpChatReactWith: "Mit {emoji} reagieren", svpChatLiveBadge: "Live", svpChatPremiereBadge: "Premieren-Chat", svpPremiereMusic: "Countdown-Musik", svpPremiereMusicOn: "Musik an", svpPremiereMusicOff: "Musik aus", svpPremiereMusicTap: "Für Musik tippen" },
    "it": { svpAskTitle: "Risposte dai video di SuperVidPlayer", svpAskLoading: "Ricerca dei momenti", svpAskMore: "Mostra altri {n} momenti", svpAskEmpty: "Nessun momento video risponde ancora a questa domanda. Prova altre parole o guarda i risultati qui sotto.", svpChNoShorts: "Ancora nessuno Short", svpSearchOrAsk: "Cerca o chiedi a Munetios AI", svpAskAi: "Chiedi", svpAskAiLabel: "Chiedi a Munetios AI", svpSideShowAll: "Mostra tutto", svpSideNewVideo: "Nuovo video", svpExploreSlide: "Diapositiva {n} di {total}", svpExplorePause: "Metti in pausa la presentazione", svpExplorePlay: "Avvia la presentazione", svpChatCreator: "Creator", svpChatPin: "Fissa messaggio", svpChatUnpin: "Sblocca", svpChatPinned: "Fissato", svpChatReact: "Reazioni", svpChatReactWith: "Reagisci con {emoji}", svpChatLiveBadge: "Dal vivo", svpChatPremiereBadge: "Chat della prima visione", svpPremiereMusic: "Musica del conto alla rovescia", svpPremiereMusicOn: "Musica attiva", svpPremiereMusicOff: "Musica disattivata", svpPremiereMusicTap: "Tocca per la musica" },
    "pt-BR": { svpAskTitle: "Respostas de vídeos do SuperVidPlayer", svpAskLoading: "Procurando momentos", svpAskMore: "Mostrar mais {n} momentos", svpAskEmpty: "Nenhum momento de vídeo responde a isso ainda. Tente outras palavras ou veja os resultados abaixo.", svpChNoShorts: "Nenhum Short ainda", svpSearchOrAsk: "Pesquise ou pergunte à Munetios AI", svpAskAi: "Perguntar", svpAskAiLabel: "Perguntar à Munetios AI", svpSideShowAll: "Mostrar tudo", svpSideNewVideo: "Vídeo novo", svpExploreSlide: "Slide {n} de {total}", svpExplorePause: "Pausar apresentação", svpExplorePlay: "Reproduzir apresentação", svpChatCreator: "Criador", svpChatPin: "Fixar mensagem", svpChatUnpin: "Desafixar", svpChatPinned: "Fixada", svpChatReact: "Reações", svpChatReactWith: "Reagir com {emoji}", svpChatLiveBadge: "Ao vivo", svpChatPremiereBadge: "Chat da estreia", svpPremiereMusic: "Música da contagem regressiva", svpPremiereMusicOn: "Música ativada", svpPremiereMusicOff: "Música desativada", svpPremiereMusicTap: "Toque para ouvir música" },
    "zh-CN": { svpAskTitle: "来自 SuperVidPlayer 视频的答案", svpAskLoading: "正在查找片段", svpAskMore: "再显示 {n} 个片段", svpAskEmpty: "还没有视频片段能回答这个问题。请换个说法，或查看下方的结果。", svpChNoShorts: "还没有 Shorts", svpSearchOrAsk: "搜索或询问 Munetios AI", svpAskAi: "提问", svpAskAiLabel: "询问 Munetios AI", svpSideShowAll: "显示全部", svpSideNewVideo: "新视频", svpExploreSlide: "第 {n} 张，共 {total} 张", svpExplorePause: "暂停轮播", svpExplorePlay: "播放轮播", svpChatCreator: "创作者", svpChatPin: "置顶消息", svpChatUnpin: "取消置顶", svpChatPinned: "已置顶", svpChatReact: "表情回应", svpChatReactWith: "用 {emoji} 回应", svpChatLiveBadge: "直播", svpChatPremiereBadge: "首映聊天", svpPremiereMusic: "倒计时音乐", svpPremiereMusicOn: "音乐已开启", svpPremiereMusicOff: "音乐已关闭", svpPremiereMusicTap: "点按播放音乐" },
    "zh-TW": { svpAskTitle: "來自 SuperVidPlayer 影片的答案", svpAskLoading: "正在尋找片段", svpAskMore: "再顯示 {n} 個片段", svpAskEmpty: "目前還沒有影片片段能回答這個問題。請換個說法，或查看下方的結果。", svpChNoShorts: "還沒有 Shorts", svpSearchOrAsk: "搜尋或詢問 Munetios AI", svpAskAi: "提問", svpAskAiLabel: "詢問 Munetios AI", svpSideShowAll: "顯示全部", svpSideNewVideo: "新影片", svpExploreSlide: "第 {n} 張，共 {total} 張", svpExplorePause: "暫停輪播", svpExplorePlay: "播放輪播", svpChatCreator: "創作者", svpChatPin: "置頂訊息", svpChatUnpin: "取消置頂", svpChatPinned: "已置頂", svpChatReact: "表情回應", svpChatReactWith: "用 {emoji} 回應", svpChatLiveBadge: "直播", svpChatPremiereBadge: "首播聊天室", svpPremiereMusic: "倒數音樂", svpPremiereMusicOn: "音樂已開啟", svpPremiereMusicOff: "音樂已關閉", svpPremiereMusicTap: "輕觸播放音樂" },
    "ko": { svpAskTitle: "SuperVidPlayer 동영상의 답변", svpAskLoading: "장면 찾는 중", svpAskMore: "장면 {n}개 더 보기", svpAskEmpty: "아직 이 질문에 답하는 동영상 장면이 없습니다. 다른 단어로 시도하거나 아래 결과를 확인하세요.", svpChNoShorts: "아직 Shorts가 없습니다", svpSearchOrAsk: "검색하거나 Munetios AI에게 물어보세요", svpAskAi: "질문", svpAskAiLabel: "Munetios AI에게 질문", svpSideShowAll: "모두 보기", svpSideNewVideo: "새 동영상", svpExploreSlide: "슬라이드 {total}개 중 {n}번째", svpExplorePause: "슬라이드쇼 일시중지", svpExplorePlay: "슬라이드쇼 재생", svpChatCreator: "크리에이터", svpChatPin: "메시지 고정", svpChatUnpin: "고정 해제", svpChatPinned: "고정됨", svpChatReact: "반응", svpChatReactWith: "{emoji}(으)로 반응", svpChatLiveBadge: "실시간", svpChatPremiereBadge: "최초 공개 채팅", svpPremiereMusic: "카운트다운 음악", svpPremiereMusicOn: "음악 켜짐", svpPremiereMusicOff: "음악 꺼짐", svpPremiereMusicTap: "탭하여 음악 재생" },
    "ar": { svpAskTitle: "إجابات من فيديوهات SuperVidPlayer", svpAskLoading: "جارٍ البحث عن اللحظات", svpAskMore: "عرض {n} لحظات أخرى", svpAskEmpty: "لا توجد لحظات فيديو تجيب عن هذا بعد. جرّب كلمات أخرى أو تصفّح النتائج أدناه.", svpChNoShorts: "لا توجد Shorts بعد", svpSearchOrAsk: "ابحث أو اسأل Munetios AI", svpAskAi: "اسأل", svpAskAiLabel: "اسأل Munetios AI", svpSideShowAll: "عرض الكل", svpSideNewVideo: "فيديو جديد", svpExploreSlide: "الشريحة {n} من {total}", svpExplorePause: "إيقاف العرض مؤقتًا", svpExplorePlay: "تشغيل العرض", svpChatCreator: "صانع المحتوى", svpChatPin: "تثبيت الرسالة", svpChatUnpin: "إلغاء التثبيت", svpChatPinned: "مثبّتة", svpChatReact: "التفاعلات", svpChatReactWith: "التفاعل بـ {emoji}", svpChatLiveBadge: "مباشر", svpChatPremiereBadge: "دردشة العرض الأول", svpPremiereMusic: "موسيقى العد التنازلي", svpPremiereMusicOn: "الموسيقى مفعّلة", svpPremiereMusicOff: "الموسيقى متوقفة", svpPremiereMusicTap: "انقر لتشغيل الموسيقى" },
    "hi": { svpAskTitle: "SuperVidPlayer वीडियो से जवाब", svpAskLoading: "पल खोजे जा रहे हैं", svpAskMore: "{n} और पल दिखाएं", svpAskEmpty: "अभी कोई वीडियो पल इसका जवाब नहीं देता। दूसरे शब्द आज़माएं या नीचे दिए नतीजे देखें।", svpChNoShorts: "अभी तक कोई Shorts नहीं", svpSearchOrAsk: "खोजें या Munetios AI से पूछें", svpAskAi: "पूछें", svpAskAiLabel: "Munetios AI से पूछें", svpSideShowAll: "सभी दिखाएं", svpSideNewVideo: "नया वीडियो", svpExploreSlide: "{total} में से स्लाइड {n}", svpExplorePause: "स्लाइडशो रोकें", svpExplorePlay: "स्लाइडशो चलाएं", svpChatCreator: "क्रिएटर", svpChatPin: "मैसेज पिन करें", svpChatUnpin: "अनपिन करें", svpChatPinned: "पिन किया गया", svpChatReact: "प्रतिक्रियाएं", svpChatReactWith: "{emoji} से प्रतिक्रिया दें", svpChatLiveBadge: "लाइव", svpChatPremiereBadge: "प्रीमियर चैट", svpPremiereMusic: "उलटी गिनती का संगीत", svpPremiereMusicOn: "संगीत चालू", svpPremiereMusicOff: "संगीत बंद", svpPremiereMusicTap: "संगीत के लिए टैप करें" },
    "co": { svpAskTitle: "Risposte da i video di SuperVidPlayer", svpAskLoading: "Ricerca di i mumenti", svpAskMore: "Mustrà {n} mumenti in più", svpAskEmpty: "Nisun mumentu video ùn risponde ancu à questu. Pruvate altre parolle o fighjate i risultati quì sottu.", svpChNoShorts: "Ancu nisun Short", svpSearchOrAsk: "Cerca o dumanda à Munetios AI", svpAskAi: "Dumandà", svpAskAiLabel: "Dumandà à Munetios AI", svpSideShowAll: "Vede tuttu", svpSideNewVideo: "Video novu", svpExploreSlide: "Diapusitiva {n} di {total}", svpExplorePause: "Mette in pausa a presentazione", svpExplorePlay: "Lancià a presentazione", svpChatCreator: "Creatore", svpChatPin: "Fissà u messaghju", svpChatUnpin: "Sfissà", svpChatPinned: "Fissatu", svpChatReact: "Reazzioni", svpChatReactWith: "Reagisce cù {emoji}", svpChatLiveBadge: "In diretta", svpChatPremiereBadge: "Chat di a prima", svpPremiereMusic: "Musica di u contu à a riversa", svpPremiereMusicOn: "Musica attivata", svpPremiereMusicOff: "Musica disattivata", svpPremiereMusicTap: "Toccate per a musica" },
    "en-GB": {},
    "es-ES": { svpAskTitle: "Respuestas de vídeos de SuperVidPlayer", svpAskEmpty: "Todavía ningún momento de vídeo responde a esto. Prueba con otras palabras o revisa los resultados de abajo.", svpChNoShorts: "Todavía no hay Shorts", svpSideNewVideo: "Vídeo nuevo", svpChatLiveBadge: "En directo", svpPremiereMusic: "Música de la cuenta atrás", svpPremiereMusicTap: "Toca para oír música" },
    "es-US": {},
    "fr-CA": { svpChatPremiereBadge: "Clavardage de la première" },
    "pt-PT": { svpAskLoading: "A procurar momentos", svpAskEmpty: "Ainda nenhum momento de vídeo responde a isto. Experimente outras palavras ou veja os resultados abaixo.", svpChNoShorts: "Ainda não há Shorts", svpExploreSlide: "Diapositivo {n} de {total}", svpExplorePause: "Pausar apresentação", svpExplorePlay: "Reproduzir apresentação", svpChatLiveBadge: "Em direto", svpPremiereMusic: "Música da contagem decrescente", svpPremiereMusicTap: "Toque para ouvir música" },
  };
  const strings = {};
  for (const [locale, list] of Object.entries(full)) {
    if (list.length !== KEYS.length) console.warn("svp-premiere-i18n: " + locale + " has " + list.length + " strings, expected " + KEYS.length);
    strings[locale] = {};
    KEYS.forEach((key, index) => { if (list[index] !== undefined) strings[locale][key] = list[index]; });
  }
  for (const [locale, values] of Object.entries(regional)) strings[locale] = { ...(strings[locale] || {}), ...values };
  for (const [locale, values] of Object.entries(named)) strings[locale] = { ...(strings[locale] || {}), ...values };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
})();
