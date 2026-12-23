/*!
 * SuperVidPlayer notifications panel strings, in the 17 Munetios locales.
 * Full locales list every string in KEYS order. Regional locales only list what differs:
 * en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR, pt-PT→pt-BR (Expressive UI fills the rest from the parent).
 */
(function () {
  "use strict";
  const KEYS = [
    "svpNtfAll", "svpNtfVideos", "svpNtfPosts", "svpNtfMentions", "svpNtfFilter", "svpNtfMarkAllRead",
    "svpNtfAllRead", "svpNtfSettings", "svpNtfQuietOn", "svpNtfLoadMore", "svpNtfBellUnread", "svpNtfNewVideo",
    "svpNtfNewPost", "svpNtfCommented", "svpNtfReplied", "svpNtfMentioned", "svpNtfUnread", "svpNtfMoreFor",
    "svpNtfMarkUnread", "svpNtfMuteChannel", "svpNtfMuteChannelNamed", "svpNtfMuted", "svpNtfUndo", "svpNtfRemoved",
    "svpNtfUpdateFailed", "svpNtfLoadFailed", "svpNtfEmptyTitle", "svpNtfEmptyFilter", "svpNtfEmptyBody", "svpNtfGuestTitle",
    "svpNtfGuestBody",
    // Community Guidelines: SuperVidPlayer's automatic decisions about the reader's own video
    "svpNtfGuidelinesLimited", "svpNtfGuidelinesBlocked",
  ];
  const full = {
    "en-US": [
      "All", "Videos", "Posts", "Mentions", "Filter notifications", "Mark all as read",
      "All notifications marked as read", "Notification settings", "Quiet hours are on", "Load more", "Notifications, {name} unread", "{name} uploaded a new video",
      "{name} shared a new post", "{name} commented", "{name} replied to you", "{name} mentioned you", "Unread", "More options for {name}",
      "Mark as unread", "Turn off notifications from this channel", "Turn off notifications from {name}", "You won't get notifications from {name}", "Undo", "Notification removed",
      "Couldn't update this notification", "Couldn't load notifications", "You're all caught up", "Nothing here yet", "New videos, posts, and replies from channels you follow show up here.", "You're all caught up",
      "Follow channels to get notifications about new videos and posts in this browser.",
      "SuperVidPlayer limited “{name}” automatically", "SuperVidPlayer blocked “{name}” automatically",
    ],
    "es-419": [
      "Todas", "Videos", "Publicaciones", "Menciones", "Filtrar notificaciones", "Marcar todas como leídas",
      "Todas las notificaciones se marcaron como leídas", "Configuración de notificaciones", "Las horas de silencio están activadas", "Cargar más", "Notificaciones, {name} sin leer", "{name} subió un video nuevo",
      "{name} compartió una publicación nueva", "{name} comentó", "{name} te respondió", "{name} te mencionó", "Sin leer", "Más opciones para {name}",
      "Marcar como no leída", "Desactivar notificaciones de este canal", "Desactivar notificaciones de {name}", "Ya no recibirás notificaciones de {name}", "Deshacer", "Se quitó la notificación",
      "No se pudo actualizar esta notificación", "No se pudieron cargar las notificaciones", "Estás al día", "Aún no hay nada aquí", "Aquí aparecen los videos, publicaciones y respuestas nuevos de los canales que sigues.", "Estás al día",
      "Sigue canales para recibir notificaciones de videos y publicaciones nuevos en este navegador.",
      "SuperVidPlayer limitó “{name}” automáticamente", "SuperVidPlayer bloqueó “{name}” automáticamente",
    ],
    "fr-FR": [
      "Toutes", "Vidéos", "Posts", "Mentions", "Filtrer les notifications", "Tout marquer comme lu",
      "Toutes les notifications sont marquées comme lues", "Paramètres des notifications", "Les heures calmes sont activées", "Charger plus", "Notifications, {name} non lues", "{name} a mis en ligne une nouvelle vidéo",
      "{name} a partagé un nouveau post", "{name} a commenté", "{name} vous a répondu", "{name} vous a mentionné", "Non lue", "Plus d'options pour {name}",
      "Marquer comme non lue", "Désactiver les notifications de cette chaîne", "Désactiver les notifications de {name}", "Vous ne recevrez plus de notifications de {name}", "Annuler", "Notification supprimée",
      "Impossible de mettre à jour cette notification", "Impossible de charger les notifications", "Vous êtes à jour", "Rien pour l'instant", "Les nouvelles vidéos, les posts et les réponses des chaînes que vous suivez s'affichent ici.", "Vous êtes à jour",
      "Suivez des chaînes pour recevoir dans ce navigateur les notifications de nouvelles vidéos et publications.",
      "SuperVidPlayer a limité « {name} » automatiquement", "SuperVidPlayer a bloqué « {name} » automatiquement",
    ],
    "de": [
      "Alle", "Videos", "Beiträge", "Erwähnungen", "Benachrichtigungen filtern", "Alle als gelesen markieren",
      "Alle Benachrichtigungen als gelesen markiert", "Benachrichtigungseinstellungen", "Ruhezeiten sind aktiv", "Mehr laden", "Benachrichtigungen, {name} ungelesen", "{name} hat ein neues Video hochgeladen",
      "{name} hat einen neuen Beitrag geteilt", "{name} hat kommentiert", "{name} hat dir geantwortet", "{name} hat dich erwähnt", "Ungelesen", "Weitere Optionen für {name}",
      "Als ungelesen markieren", "Benachrichtigungen von diesem Kanal deaktivieren", "Benachrichtigungen von {name} deaktivieren", "Du erhältst keine Benachrichtigungen mehr von {name}", "Rückgängig", "Benachrichtigung entfernt",
      "Benachrichtigung konnte nicht aktualisiert werden", "Benachrichtigungen konnten nicht geladen werden", "Du bist auf dem neuesten Stand", "Hier ist noch nichts", "Neue Videos, Beiträge und Antworten von Kanälen, denen du folgst, erscheinen hier.", "Du bist auf dem neuesten Stand",
      "Folge Kanälen, um in diesem Browser Benachrichtigungen über neue Videos und Beiträge zu erhalten.",
      "SuperVidPlayer hat „{name}“ automatisch eingeschränkt", "SuperVidPlayer hat „{name}“ automatisch gesperrt",
    ],
    "it": [
      "Tutte", "Video", "Post", "Menzioni", "Filtra notifiche", "Segna tutte come lette",
      "Tutte le notifiche sono state segnate come lette", "Impostazioni notifiche", "Le ore di silenzio sono attive", "Carica altro", "Notifiche, {name} non lette", "{name} ha caricato un nuovo video",
      "{name} ha condiviso un nuovo post", "{name} ha commentato", "{name} ti ha risposto", "{name} ti ha menzionato", "Non letta", "Altre opzioni per {name}",
      "Segna come non letta", "Disattiva le notifiche di questo canale", "Disattiva le notifiche di {name}", "Non riceverai più notifiche da {name}", "Annulla", "Notifica rimossa",
      "Impossibile aggiornare questa notifica", "Impossibile caricare le notifiche", "Sei in pari", "Ancora niente qui", "Qui compaiono nuovi video, post e risposte dei canali che segui.", "Sei in pari",
      "Segui i canali per ricevere in questo browser notifiche sui nuovi video e post.",
      "SuperVidPlayer ha limitato automaticamente “{name}”", "SuperVidPlayer ha bloccato automaticamente “{name}”",
    ],
    "pt-BR": [
      "Todas", "Vídeos", "Postagens", "Menções", "Filtrar notificações", "Marcar todas como lidas",
      "Todas as notificações foram marcadas como lidas", "Configurações de notificação", "O horário de silêncio está ativado", "Carregar mais", "Notificações, {name} não lidas", "{name} enviou um vídeo novo",
      "{name} compartilhou uma postagem nova", "{name} comentou", "{name} respondeu você", "{name} mencionou você", "Não lida", "Mais opções para {name}",
      "Marcar como não lida", "Desativar notificações deste canal", "Desativar notificações de {name}", "Você não vai mais receber notificações de {name}", "Desfazer", "Notificação removida",
      "Não foi possível atualizar esta notificação", "Não foi possível carregar as notificações", "Você está em dia", "Nada aqui ainda", "Vídeos, postagens e respostas novos dos canais que você segue aparecem aqui.", "Você está em dia",
      "Siga canais para receber notificações de vídeos e postagens novos neste navegador.",
      "O SuperVidPlayer limitou “{name}” automaticamente", "O SuperVidPlayer bloqueou “{name}” automaticamente",
    ],
    "zh-CN": [
      "全部", "视频", "动态", "提及", "筛选通知", "全部标为已读",
      "所有通知已标为已读", "通知设置", "安静时段已开启", "加载更多", "通知，{name} 条未读", "{name} 上传了新视频",
      "{name} 发布了新动态", "{name} 发表了评论", "{name} 回复了你", "{name} 提到了你", "未读", "{name} 的更多选项",
      "标为未读", "关闭此频道的通知", "关闭 {name} 的通知", "你将不再收到 {name} 的通知", "撤消", "已移除通知",
      "无法更新此通知", "无法加载通知", "你已看完所有通知", "这里还没有内容", "你关注的频道发布的新视频、动态和回复会显示在这里。", "你已看完所有通知",
      "关注频道，在此浏览器中接收新视频和动态的通知。",
      "SuperVidPlayer 已自动限制“{name}”", "SuperVidPlayer 已自动屏蔽“{name}”",
    ],
    "zh-TW": [
      "全部", "影片", "貼文", "提及", "篩選通知", "全部標示為已讀",
      "所有通知已標示為已讀", "通知設定", "安靜時段已開啟", "載入更多", "通知，{name} 則未讀", "{name} 上傳了新影片",
      "{name} 分享了新貼文", "{name} 留言了", "{name} 回覆了你", "{name} 提及了你", "未讀", "{name} 的更多選項",
      "標示為未讀", "關閉這個頻道的通知", "關閉 {name} 的通知", "你不會再收到 {name} 的通知", "復原", "已移除通知",
      "無法更新這則通知", "無法載入通知", "你已看完所有通知", "這裡還沒有內容", "你追蹤的頻道發布的新影片、貼文和回覆會顯示在這裡。", "你已看完所有通知",
      "追蹤頻道，在這個瀏覽器中接收新影片和貼文的通知。",
      "SuperVidPlayer 已自動限制「{name}」", "SuperVidPlayer 已自動封鎖「{name}」",
    ],
    "ko": [
      "전체", "동영상", "게시물", "멘션", "알림 필터", "모두 읽음으로 표시",
      "모든 알림을 읽음으로 표시했습니다", "알림 설정", "방해 금지 시간이 켜져 있습니다", "더보기", "알림, 읽지 않음 {name}개", "{name}님이 새 동영상을 업로드했습니다",
      "{name}님이 새 게시물을 공유했습니다", "{name}님이 댓글을 남겼습니다", "{name}님이 답글을 남겼습니다", "{name}님이 회원님을 언급했습니다", "읽지 않음", "{name} 옵션 더보기",
      "읽지 않음으로 표시", "이 채널의 알림 끄기", "{name}의 알림 끄기", "이제 {name}의 알림을 받지 않습니다", "실행취소", "알림을 삭제했습니다",
      "알림을 업데이트할 수 없습니다", "알림을 불러올 수 없습니다", "모든 알림을 확인했습니다", "아직 알림이 없습니다", "팔로우하는 채널의 새 동영상, 게시물, 답글이 여기에 표시됩니다.", "모든 알림을 확인했습니다",
      "채널을 팔로우하면 이 브라우저에서 새 동영상과 게시물 알림을 받을 수 있습니다.",
      "SuperVidPlayer가 ‘{name}’ 동영상을 자동으로 제한했습니다", "SuperVidPlayer가 ‘{name}’ 동영상을 자동으로 차단했습니다",
    ],
    "ar": [
      "الكل", "الفيديوهات", "المنشورات", "الإشارات", "تصفية الإشعارات", "وضع علامة مقروء على الكل",
      "تم وضع علامة مقروء على كل الإشعارات", "إعدادات الإشعارات", "ساعات الهدوء مفعّلة", "تحميل المزيد", "الإشعارات، {name} غير مقروءة", "حمّل {name} فيديو جديدًا",
      "شارك {name} منشورًا جديدًا", "علّق {name}", "ردّ {name} عليك", "أشار {name} إليك", "غير مقروء", "خيارات إضافية لـ {name}",
      "وضع علامة غير مقروء", "إيقاف الإشعارات من هذه القناة", "إيقاف الإشعارات من {name}", "لن تصلك إشعارات من {name}", "تراجع", "تمت إزالة الإشعار",
      "تعذّر تحديث هذا الإشعار", "تعذّر تحميل الإشعارات", "لقد اطّلعت على كل شيء", "لا شيء هنا بعد", "تظهر هنا الفيديوهات والمنشورات والردود الجديدة من القنوات التي تتابعها.", "لقد اطّلعت على كل الإشعارات",
      "تابع القنوات لتتلقى في هذا المتصفح إشعارات بالفيديوهات والمنشورات الجديدة.",
      "قيّد SuperVidPlayer الفيديو «{name}» تلقائيًا", "حظر SuperVidPlayer الفيديو «{name}» تلقائيًا",
    ],
    "hi": [
      "सभी", "वीडियो", "पोस्ट", "उल्लेख", "सूचनाएं फ़िल्टर करें", "सभी को पढ़ा हुआ मार्क करें",
      "सभी सूचनाएं पढ़ी हुई मार्क कर दी गईं", "सूचना सेटिंग", "शांत समय चालू है", "और लोड करें", "सूचनाएं, {name} अपठित", "{name} ने नया वीडियो अपलोड किया",
      "{name} ने नई पोस्ट शेयर की", "{name} ने टिप्पणी की", "{name} ने आपको जवाब दिया", "{name} ने आपका उल्लेख किया", "अपठित", "{name} के लिए और विकल्प",
      "अपठित के रूप में मार्क करें", "इस चैनल की सूचनाएं बंद करें", "{name} की सूचनाएं बंद करें", "अब आपको {name} की सूचनाएं नहीं मिलेंगी", "पहले जैसा करें", "सूचना हटा दी गई",
      "यह सूचना अपडेट नहीं हो सकी", "सूचनाएं लोड नहीं हो सकीं", "आपने सब देख लिया है", "यहां अभी कुछ नहीं है", "जिन चैनलों को आप फ़ॉलो करते हैं, उनके नए वीडियो, पोस्ट और जवाब यहां दिखते हैं.", "आपने सभी सूचनाएं देख ली हैं",
      "इस ब्राउज़र में नए वीडियो और पोस्ट की सूचनाएं पाने के लिए चैनल फ़ॉलो करें।",
      "SuperVidPlayer ने “{name}” को अपने-आप सीमित कर दिया", "SuperVidPlayer ने “{name}” को अपने-आप ब्लॉक कर दिया",
    ],
    "co": [
      "Tutte", "Video", "Publicazioni", "Menzioni", "Filtrà e nutificazioni", "Marcà tuttu cum'è lettu",
      "Tutte e nutificazioni sò marcate cum'è lette", "Parametri di e nutificazioni", "L'ore di silenziu sò attivate", "Caricà di più", "Nutificazioni, {name} micca lette", "{name} hà messu in linea un novu video",
      "{name} hà spartutu una nova publicazione", "{name} hà cummentatu", "{name} v'hà rispostu", "{name} v'hà mintuvatu", "Micca letta", "Più d'opzioni per {name}",
      "Marcà cum'è micca letta", "Disattivà e nutificazioni di stu canale", "Disattivà e nutificazioni di {name}", "Ùn riceverete più nutificazioni da {name}", "Annullà", "Nutificazione cacciata",
      "Ùn hè micca statu pussibule d'aghjurnà sta nutificazione", "Ùn hè micca statu pussibule di caricà e nutificazioni", "Avete vistu tuttu", "Nunda quì per avà", "I novi video, publicazioni è risposte di i canali chì seguitate appariscenu quì.", "Avete vistu tutte e nutificazioni",
      "Seguitate i canali pè riceve in stu navigatore e nutificazioni di novi video è publicazioni.",
      "SuperVidPlayer hà limitatu “{name}” autumaticamente", "SuperVidPlayer hà bluccatu “{name}” autumaticamente",
    ],
  };
  const regional = {
    "en-GB": { svpNtfUpdateFailed: "Could not update this notification", svpNtfLoadFailed: "Could not load notifications" },
    "es-ES": {
      svpNtfVideos: "Vídeos", svpNtfSettings: "Ajustes de notificaciones", svpNtfNewVideo: "{name} ha subido un vídeo nuevo",
      svpNtfNewPost: "{name} ha compartido una publicación nueva", svpNtfCommented: "{name} ha comentado", svpNtfReplied: "{name} te ha respondido",
      svpNtfMentioned: "{name} te ha mencionado", svpNtfRemoved: "Se ha quitado la notificación", svpNtfGuestTitle: "Estás al día",
      svpNtfEmptyBody: "Aquí aparecen los vídeos, publicaciones y respuestas nuevos de los canales que sigues.",
      svpNtfGuestBody: "Sigue canales para recibir notificaciones de vídeos y publicaciones nuevos en este navegador.",
    },
    "es-US": {},
    "fr-CA": {
      svpNtfPosts: "Publications", svpNtfNewPost: "{name} a partagé une nouvelle publication",
      svpNtfEmptyBody: "Les nouvelles vidéos, les publications et les réponses des chaînes que vous suivez s'affichent ici.",
      svpNtfGuestBody: "Suivez des chaînes pour recevoir dans ce navigateur les notifications de nouvelles vidéos et publications.",
    },
    "pt-PT": {
      svpNtfPosts: "Publicações", svpNtfSettings: "Ajustes de notificações", svpNtfQuietOn: "As horas de silêncio estão ativadas",
      svpNtfNewVideo: "{name} carregou um vídeo novo", svpNtfNewPost: "{name} partilhou uma publicação nova", svpNtfReplied: "{name} respondeu-lhe",
      svpNtfMentioned: "{name} mencionou-o", svpNtfMuted: "Deixará de receber notificações de {name}", svpNtfUndo: "Anular",
      svpNtfEmptyTitle: "Está a par de tudo", svpNtfGuestTitle: "Está a par de tudo",
      svpNtfEmptyBody: "Os vídeos, publicações e respostas novos dos canais que segue aparecem aqui.",
      svpNtfGuestBody: "Siga canais para receber notificações de novos vídeos e publicações neste navegador.",
    },
  };
  const strings = {};
  for (const [locale, list] of Object.entries(full)) {
    if (list.length !== KEYS.length) console.warn("svp-notifications-i18n: " + locale + " has " + list.length + " strings, expected " + KEYS.length);
    strings[locale] = {};
    KEYS.forEach((key, index) => { if (list[index] !== undefined) strings[locale][key] = list[index]; });
  }
  for (const [locale, values] of Object.entries(regional)) strings[locale] = { ...(strings[locale] || {}), ...values };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
  window.SVPNotificationStrings = strings;
})();
