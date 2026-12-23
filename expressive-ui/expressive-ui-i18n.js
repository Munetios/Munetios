/*!
 * Munetios Expressive UI v1 strings, in the 17 Munetios locales.
 * Locales that start from another one list it in _base and override what differs.
 * components[] follows the order of the 50 component sections on the preview page.
 */
(function () {
  "use strict";
  const L = {
    "en-US": {
      _name: "English (United States)",
      tagline: "Purple-pink liquid glass with morphing shapes and spring motion.",
      filter: "Filter components", components: "Components", count: "{n} components",
      theme: "Theme", system: "System", light: "Light", dark: "Dark", language: "Language",
      showCode: "Show code", copy: "Copy code", copied: "Copied", couldNotCopy: "Couldn't copy",
      noResults: "No components match your filter", menu: "Menu", foundations: "Foundations",
      close: "Close", more: "More options", previous: "Previous", next: "Next", increase: "Increase", decrease: "Decrease",
      remove: "Remove", dismiss: "Dismiss", loading: "Loading", searchIcons: "Search icons", iconsShown: "{n} icons",
      undo: "Undo", rated: "{n} of 5 stars", today: "Today", page: "Page {n}",
      home: "Home", search: "Search", searchIn: "Search {name}", clear: "Clear", couldNotLoad: "Couldn't load this section", retry: "Try again", voiceSearch: "Voice search", settings: "Settings", favorites: "Favorites", profile: "Profile",
      share: "Share", edit: "Edit", delete: "Delete", create: "Create",
      componentNames: ["Buttons", "Button groups", "Split button", "Icon buttons", "Toggle buttons", "FABs", "FAB menu", "Split top bar", "Top bar search", "Floating toolbar", "Navigation rail", "Navigation bar", "Tabs", "Segmented control", "Chips", "Badges", "Avatars", "Cards", "Media cards", "Lists", "Text fields", "Text area", "Select", "Checkboxes", "Radio buttons", "Switches", "Sliders", "Number stepper", "Wavy progress", "Circular progress", "Loading indicator", "Rating", "Tooltips", "Snackbars", "Dialogs", "Bottom sheet", "Side sheet", "Menus", "Accordion", "Steps", "Breadcrumbs", "Pagination", "Calendar", "Carousel", "Stat tiles", "Alerts", "Empty state", "Skeleton", "Shapes", "Icons", "Sidebar"],
    },
    "en-GB": {
      _base: "en-US", _name: "English (United Kingdom)",
      couldNotCopy: "Could not copy", favorites: "Favourites", couldNotLoad: "Could not load this section",
      tagline: "Purple-pink liquid glass with morphing shapes and springy motion.",
    },
    "es-419": {
      _name: "Español (Latinoamérica)",
      tagline: "Liquid glass morado y rosa con formas que se transforman y movimiento elástico.",
      filter: "Filtrar componentes", components: "Componentes", count: "{n} componentes",
      theme: "Tema", system: "Sistema", light: "Claro", dark: "Oscuro", language: "Idioma",
      showCode: "Ver código", copy: "Copiar código", copied: "Copiado", couldNotCopy: "No se pudo copiar",
      noResults: "Ningún componente coincide con el filtro", menu: "Menú", foundations: "Fundamentos",
      close: "Cerrar", more: "Más opciones", previous: "Anterior", next: "Siguiente", increase: "Aumentar", decrease: "Disminuir",
      remove: "Quitar", dismiss: "Descartar", loading: "Cargando", searchIcons: "Buscar íconos", iconsShown: "{n} íconos",
      undo: "Deshacer", rated: "{n} de 5 estrellas", today: "Hoy", page: "Página {n}",
      home: "Principal", search: "Buscar", searchIn: "Buscar en {name}", clear: "Borrar", couldNotLoad: "No se pudo cargar esta sección", retry: "Reintentar", voiceSearch: "Búsqueda por voz", settings: "Configuración", favorites: "Favoritos", profile: "Perfil",
      share: "Compartir", edit: "Editar", delete: "Eliminar", create: "Crear",
      componentNames: ["Botones", "Grupos de botones", "Botón dividido", "Botones de ícono", "Botones de alternancia", "Botones flotantes", "Menú de botón flotante", "Barra superior dividida", "Búsqueda en la barra superior", "Barra de herramientas flotante", "Riel de navegación", "Barra de navegación", "Pestañas", "Control segmentado", "Chips", "Insignias", "Avatares", "Tarjetas", "Tarjetas multimedia", "Listas", "Campos de texto", "Área de texto", "Selector", "Casillas de verificación", "Botones de opción", "Interruptores", "Controles deslizantes", "Selector numérico", "Progreso ondulado", "Progreso circular", "Indicador de carga", "Calificación", "Información sobre herramientas", "Avisos breves", "Diálogos", "Hoja inferior", "Hoja lateral", "Menús", "Acordeón", "Pasos", "Ruta de navegación", "Paginación", "Calendario", "Carrusel", "Tarjetas de estadísticas", "Alertas", "Estado vacío", "Esqueleto de carga", "Formas", "Íconos", "Barra lateral"],
    },
    "es-ES": {
      _base: "es-419", _name: "Español (España)",
      tagline: "Cristal líquido morado y rosa con formas que se transforman y movimiento elástico.",
      searchIcons: "Buscar iconos", iconsShown: "{n} iconos", home: "Inicio", settings: "Ajustes", rated: "{n} de 5 estrellas",
      componentPatch: { 3: "Botones de icono", 32: "Descripciones emergentes", 49: "Iconos" },
    },
    "es-US": { _base: "es-419", _name: "Español (Estados Unidos)" },
    "fr-FR": {
      _name: "Français (France)",
      tagline: "Verre liquide violet et rose, formes qui se transforment et mouvements à ressort.",
      filter: "Filtrer les composants", components: "Composants", count: "{n} composants",
      theme: "Thème", system: "Système", light: "Clair", dark: "Sombre", language: "Langue",
      showCode: "Afficher le code", copy: "Copier le code", copied: "Copié", couldNotCopy: "Impossible de copier",
      noResults: "Aucun composant ne correspond au filtre", menu: "Menu", foundations: "Fondations",
      close: "Fermer", more: "Plus d'options", previous: "Précédent", next: "Suivant", increase: "Augmenter", decrease: "Diminuer",
      remove: "Retirer", dismiss: "Ignorer", loading: "Chargement", searchIcons: "Rechercher des icônes", iconsShown: "{n} icônes",
      undo: "Annuler", rated: "{n} étoiles sur 5", today: "Aujourd'hui", page: "Page {n}",
      home: "Accueil", search: "Rechercher", searchIn: "Rechercher dans {name}", clear: "Effacer", couldNotLoad: "Impossible de charger cette section", retry: "Réessayer", voiceSearch: "Recherche vocale", settings: "Paramètres", favorites: "Favoris", profile: "Profil",
      share: "Partager", edit: "Modifier", delete: "Supprimer", create: "Créer",
      componentNames: ["Boutons", "Groupes de boutons", "Bouton scindé", "Boutons d'icône", "Boutons bascule", "Boutons d'action flottants", "Menu du bouton flottant", "Barre supérieure scindée", "Recherche dans la barre supérieure", "Barre d'outils flottante", "Rail de navigation", "Barre de navigation", "Onglets", "Contrôle segmenté", "Puces", "Badges", "Avatars", "Cartes", "Cartes multimédias", "Listes", "Champs de texte", "Zone de texte", "Liste déroulante", "Cases à cocher", "Boutons radio", "Interrupteurs", "Curseurs", "Sélecteur numérique", "Progression ondulée", "Progression circulaire", "Indicateur de chargement", "Évaluation", "Infobulles", "Messages éphémères", "Boîtes de dialogue", "Volet inférieur", "Volet latéral", "Menus", "Accordéon", "Étapes", "Fil d'Ariane", "Pagination", "Calendrier", "Carrousel", "Tuiles de statistiques", "Alertes", "État vide", "Squelette de chargement", "Formes", "Icônes", "Barre latérale"],
    },
    "fr-CA": {
      _base: "fr-FR", _name: "Français (Canada)",
      componentPatch: { 4: "Boutons à bascule", 33: "Messages instantanés" },
    },
    de: {
      _name: "Deutsch",
      tagline: "Liquid Glass in Lila und Pink mit wandelbaren Formen und federnder Bewegung.",
      filter: "Komponenten filtern", components: "Komponenten", count: "{n} Komponenten",
      theme: "Design", system: "System", light: "Hell", dark: "Dunkel", language: "Sprache",
      showCode: "Code anzeigen", copy: "Code kopieren", copied: "Kopiert", couldNotCopy: "Kopieren nicht möglich",
      noResults: "Keine Komponente entspricht dem Filter", menu: "Menü", foundations: "Grundlagen",
      close: "Schließen", more: "Weitere Optionen", previous: "Zurück", next: "Weiter", increase: "Erhöhen", decrease: "Verringern",
      remove: "Entfernen", dismiss: "Verwerfen", loading: "Wird geladen", searchIcons: "Symbole suchen", iconsShown: "{n} Symbole",
      undo: "Rückgängig", rated: "{n} von 5 Sternen", today: "Heute", page: "Seite {n}",
      home: "Startseite", search: "Suchen", searchIn: "{name} durchsuchen", clear: "Löschen", couldNotLoad: "Dieser Bereich konnte nicht geladen werden", retry: "Erneut versuchen", voiceSearch: "Sprachsuche", settings: "Einstellungen", favorites: "Favoriten", profile: "Profil",
      share: "Teilen", edit: "Bearbeiten", delete: "Löschen", create: "Erstellen",
      componentNames: ["Schaltflächen", "Schaltflächengruppen", "Geteilte Schaltfläche", "Symbolschaltflächen", "Umschaltflächen", "Schwebende Aktionsschaltflächen", "Menü der schwebenden Schaltfläche", "Geteilte obere Leiste", "Suche in der oberen Leiste", "Schwebende Symbolleiste", "Navigationsschiene", "Navigationsleiste", "Tabs", "Segmentsteuerung", "Chips", "Abzeichen", "Avatare", "Karten", "Medienkarten", "Listen", "Textfelder", "Textbereich", "Auswahl", "Kontrollkästchen", "Optionsfelder", "Schalter", "Schieberegler", "Zahlenauswahl", "Wellenfortschritt", "Kreisfortschritt", "Ladeanzeige", "Bewertung", "Kurzinfos", "Kurzmeldungen", "Dialoge", "Unteres Blatt", "Seitenblatt", "Menüs", "Akkordeon", "Schritte", "Brotkrümelnavigation", "Seitennummerierung", "Kalender", "Karussell", "Statistikkacheln", "Hinweise", "Leerer Zustand", "Ladeplatzhalter", "Formen", "Symbole", "Seitenleiste"],
    },
    it: {
      _name: "Italiano",
      tagline: "Vetro liquido viola e rosa con forme che si trasformano e movimenti elastici.",
      filter: "Filtra componenti", components: "Componenti", count: "{n} componenti",
      theme: "Tema", system: "Sistema", light: "Chiaro", dark: "Scuro", language: "Lingua",
      showCode: "Mostra codice", copy: "Copia codice", copied: "Copiato", couldNotCopy: "Impossibile copiare",
      noResults: "Nessun componente corrisponde al filtro", menu: "Menu", foundations: "Fondamenti",
      close: "Chiudi", more: "Altre opzioni", previous: "Precedente", next: "Successivo", increase: "Aumenta", decrease: "Diminuisci",
      remove: "Rimuovi", dismiss: "Ignora", loading: "Caricamento", searchIcons: "Cerca icone", iconsShown: "{n} icone",
      undo: "Annulla", rated: "{n} stelle su 5", today: "Oggi", page: "Pagina {n}",
      home: "Home", search: "Cerca", searchIn: "Cerca in {name}", clear: "Cancella", couldNotLoad: "Impossibile caricare questa sezione", retry: "Riprova", voiceSearch: "Ricerca vocale", settings: "Impostazioni", favorites: "Preferiti", profile: "Profilo",
      share: "Condividi", edit: "Modifica", delete: "Elimina", create: "Crea",
      componentNames: ["Pulsanti", "Gruppi di pulsanti", "Pulsante diviso", "Pulsanti icona", "Pulsanti di attivazione", "Pulsanti di azione mobili", "Menu del pulsante mobile", "Barra superiore divisa", "Ricerca nella barra superiore", "Barra degli strumenti mobile", "Barra di navigazione laterale", "Barra di navigazione", "Schede", "Controllo segmentato", "Chip", "Badge", "Avatar", "Card", "Card multimediali", "Liste", "Campi di testo", "Area di testo", "Selettore", "Caselle di controllo", "Pulsanti di opzione", "Interruttori", "Cursori", "Selettore numerico", "Avanzamento ondulato", "Avanzamento circolare", "Indicatore di caricamento", "Valutazione", "Descrizioni comando", "Notifiche brevi", "Finestre di dialogo", "Foglio inferiore", "Foglio laterale", "Menu", "Fisarmonica", "Passaggi", "Percorso di navigazione", "Paginazione", "Calendario", "Carosello", "Riquadri statistici", "Avvisi", "Stato vuoto", "Scheletro di caricamento", "Forme", "Icone", "Barra laterale"],
    },
    "pt-BR": {
      _name: "Português (Brasil)",
      tagline: "Vidro líquido roxo e rosa com formas que se transformam e movimento elástico.",
      filter: "Filtrar componentes", components: "Componentes", count: "{n} componentes",
      theme: "Tema", system: "Sistema", light: "Claro", dark: "Escuro", language: "Idioma",
      showCode: "Mostrar código", copy: "Copiar código", copied: "Copiado", couldNotCopy: "Não foi possível copiar",
      noResults: "Nenhum componente corresponde ao filtro", menu: "Menu", foundations: "Fundamentos",
      close: "Fechar", more: "Mais opções", previous: "Anterior", next: "Próximo", increase: "Aumentar", decrease: "Diminuir",
      remove: "Remover", dismiss: "Dispensar", loading: "Carregando", searchIcons: "Buscar ícones", iconsShown: "{n} ícones",
      undo: "Desfazer", rated: "{n} de 5 estrelas", today: "Hoje", page: "Página {n}",
      home: "Início", search: "Buscar", searchIn: "Buscar em {name}", clear: "Limpar", couldNotLoad: "Não foi possível carregar esta seção", retry: "Tentar novamente", voiceSearch: "Busca por voz", settings: "Configurações", favorites: "Favoritos", profile: "Perfil",
      share: "Compartilhar", edit: "Editar", delete: "Excluir", create: "Criar",
      componentNames: ["Botões", "Grupos de botões", "Botão dividido", "Botões de ícone", "Botões de alternância", "Botões de ação flutuantes", "Menu do botão flutuante", "Barra superior dividida", "Busca na barra superior", "Barra de ferramentas flutuante", "Trilho de navegação", "Barra de navegação", "Guias", "Controle segmentado", "Chips", "Selos", "Avatares", "Cards", "Cards de mídia", "Listas", "Campos de texto", "Área de texto", "Seletor", "Caixas de seleção", "Botões de opção", "Chaves", "Controles deslizantes", "Seletor numérico", "Progresso ondulado", "Progresso circular", "Indicador de carregamento", "Avaliação", "Dicas", "Avisos rápidos", "Caixas de diálogo", "Folha inferior", "Folha lateral", "Menus", "Acordeão", "Etapas", "Trilha de navegação", "Paginação", "Calendário", "Carrossel", "Blocos de estatísticas", "Alertas", "Estado vazio", "Esqueleto de carregamento", "Formas", "Ícones", "Barra lateral"],
    },
    "pt-PT": {
      _base: "pt-BR", _name: "Português (Portugal)",
      couldNotLoad: "Não foi possível carregar esta secção", voiceSearch: "Pesquisa por voz",
      next: "Seguinte", dismiss: "Ignorar", loading: "A carregar", searchIcons: "Pesquisar ícones", undo: "Anular",
      search: "Pesquisar", searchIn: "Pesquisar em {name}", settings: "Ajustes", share: "Partilhar", delete: "Eliminar",
      componentNames: ["Botões", "Grupos de botões", "Botão dividido", "Botões de ícone", "Botões de alternar", "Botões de ação flutuantes", "Menu do botão flutuante", "Barra superior dividida", "Pesquisa na barra superior", "Barra de ferramentas flutuante", "Barra de navegação lateral", "Barra de navegação", "Separadores", "Controlo segmentado", "Chips", "Distintivos", "Avatares", "Cartões", "Cartões multimédia", "Listas", "Campos de texto", "Área de texto", "Seletor", "Caixas de verificação", "Botões de opção", "Interruptores", "Controlos de deslize", "Seletor numérico", "Progresso ondulado", "Progresso circular", "Indicador de carregamento", "Classificação", "Dicas", "Avisos rápidos", "Caixas de diálogo", "Painel inferior", "Painel lateral", "Menus", "Acordeão", "Passos", "Trilho de navegação", "Paginação", "Calendário", "Carrossel", "Mosaicos de estatísticas", "Alertas", "Estado vazio", "Esqueleto de carregamento", "Formas", "Ícones", "Barra lateral"],
    },
    "zh-CN": {
      _name: "中文（简体）",
      tagline: "紫粉色液态玻璃，形状灵动变换，动效富有弹性。",
      filter: "筛选组件", components: "组件", count: "{n} 个组件",
      theme: "主题", system: "跟随系统", light: "浅色", dark: "深色", language: "语言",
      showCode: "显示代码", copy: "复制代码", copied: "已复制", couldNotCopy: "无法复制",
      noResults: "没有符合筛选条件的组件", menu: "菜单", foundations: "基础",
      close: "关闭", more: "更多选项", previous: "上一个", next: "下一个", increase: "增加", decrease: "减少",
      remove: "移除", dismiss: "忽略", loading: "正在加载", searchIcons: "搜索图标", iconsShown: "{n} 个图标",
      undo: "撤消", rated: "{n} 星（满分 5 星）", today: "今天", page: "第 {n} 页",
      home: "首页", search: "搜索", searchIn: "搜索 {name}", clear: "清除", couldNotLoad: "无法加载此部分", retry: "重试", voiceSearch: "语音搜索", settings: "设置", favorites: "收藏", profile: "个人资料",
      share: "分享", edit: "编辑", delete: "删除", create: "创建",
      componentNames: ["按钮", "按钮组", "拆分按钮", "图标按钮", "切换按钮", "悬浮操作按钮", "悬浮按钮菜单", "拆分顶栏", "顶栏搜索", "悬浮工具栏", "导航侧栏", "导航栏", "标签页", "分段控件", "纸片", "徽章", "头像", "卡片", "媒体卡片", "列表", "文本框", "文本区域", "选择器", "复选框", "单选按钮", "开关", "滑块", "数字步进器", "波浪进度条", "环形进度", "加载指示器", "评分", "工具提示", "消息提示条", "对话框", "底部动作条", "侧边动作条", "菜单", "折叠面板", "步骤条", "面包屑导航", "分页", "日历", "轮播", "统计卡片", "提醒", "空状态", "骨架屏", "形状", "图标", "侧边栏"],
    },
    "zh-TW": {
      _name: "中文（繁體）",
      tagline: "紫粉色液態玻璃，形狀靈動變換，動態富有彈性。",
      filter: "篩選元件", components: "元件", count: "{n} 個元件",
      theme: "主題", system: "跟隨系統", light: "淺色", dark: "深色", language: "語言",
      showCode: "顯示程式碼", copy: "複製程式碼", copied: "已複製", couldNotCopy: "無法複製",
      noResults: "沒有符合篩選條件的元件", menu: "選單", foundations: "基礎",
      close: "關閉", more: "更多選項", previous: "上一個", next: "下一個", increase: "增加", decrease: "減少",
      remove: "移除", dismiss: "忽略", loading: "載入中", searchIcons: "搜尋圖示", iconsShown: "{n} 個圖示",
      undo: "復原", rated: "{n} 顆星（滿分 5 顆星）", today: "今天", page: "第 {n} 頁",
      home: "首頁", search: "搜尋", searchIn: "搜尋 {name}", clear: "清除", couldNotLoad: "無法載入此區段", retry: "重試", voiceSearch: "語音搜尋", settings: "設定", favorites: "收藏", profile: "個人資料",
      share: "分享", edit: "編輯", delete: "刪除", create: "建立",
      componentNames: ["按鈕", "按鈕群組", "分割按鈕", "圖示按鈕", "切換按鈕", "懸浮動作按鈕", "懸浮按鈕選單", "分割頂端列", "頂端列搜尋", "懸浮工具列", "導覽側欄", "導覽列", "分頁標籤", "區段控制項", "方塊", "徽章", "大頭貼", "卡片", "媒體卡片", "清單", "文字欄位", "文字區域", "選取器", "核取方塊", "圓形按鈕", "開關", "滑桿", "數字調整器", "波浪進度列", "環形進度", "載入指示器", "評分", "工具提示", "快訊列", "對話方塊", "底部面板", "側邊面板", "選單", "摺疊面板", "步驟", "階層導覽", "分頁", "日曆", "輪播", "統計資訊方塊", "警示", "空白狀態", "骨架畫面", "形狀", "圖示", "側邊欄"],
    },
    ko: {
      _name: "한국어",
      tagline: "보라색과 분홍색 리퀴드 글래스, 모양이 바뀌는 도형, 탄력 있는 모션.",
      filter: "구성요소 필터링", components: "구성요소", count: "구성요소 {n}개",
      theme: "테마", system: "시스템", light: "라이트", dark: "다크", language: "언어",
      showCode: "코드 보기", copy: "코드 복사", copied: "복사됨", couldNotCopy: "복사할 수 없습니다",
      noResults: "필터와 일치하는 구성요소가 없습니다", menu: "메뉴", foundations: "기본 요소",
      close: "닫기", more: "옵션 더보기", previous: "이전", next: "다음", increase: "늘리기", decrease: "줄이기",
      remove: "제거", dismiss: "무시", loading: "로드 중", searchIcons: "아이콘 검색", iconsShown: "아이콘 {n}개",
      undo: "실행취소", rated: "5점 만점에 {n}점", today: "오늘", page: "{n}페이지",
      home: "홈", search: "검색", searchIn: "{name} 검색", clear: "지우기", couldNotLoad: "이 섹션을 로드할 수 없습니다", retry: "다시 시도", voiceSearch: "음성 검색", settings: "설정", favorites: "즐겨찾기", profile: "프로필",
      share: "공유", edit: "수정", delete: "삭제", create: "만들기",
      componentNames: ["버튼", "버튼 그룹", "분할 버튼", "아이콘 버튼", "전환 버튼", "플로팅 작업 버튼", "플로팅 버튼 메뉴", "분할 상단 바", "상단 바 검색", "플로팅 도구 모음", "탐색 레일", "탐색 바", "탭", "세그먼트 컨트롤", "칩", "배지", "아바타", "카드", "미디어 카드", "목록", "텍스트 필드", "텍스트 영역", "선택 메뉴", "체크박스", "라디오 버튼", "스위치", "슬라이더", "숫자 스테퍼", "물결 진행률", "원형 진행률", "로딩 표시기", "평점", "도움말 풍선", "스낵바", "대화상자", "하단 시트", "측면 시트", "메뉴", "아코디언", "단계", "이동 경로", "페이지 매기기", "캘린더", "캐러셀", "통계 타일", "알림", "빈 상태", "스켈레톤", "도형", "아이콘", "사이드바"],
    },
    ar: {
      _name: "العربية",
      tagline: "زجاج سائل بنفسجي ووردي مع أشكال متحوّلة وحركة نابضة.",
      filter: "تصفية المكونات", components: "المكونات", count: "{n} مكونًا",
      theme: "المظهر", system: "النظام", light: "فاتح", dark: "داكن", language: "اللغة",
      showCode: "عرض الرمز البرمجي", copy: "نسخ الرمز البرمجي", copied: "تم النسخ", couldNotCopy: "تعذّر النسخ",
      noResults: "لا توجد مكونات تطابق عامل التصفية", menu: "القائمة", foundations: "الأساسيات",
      close: "إغلاق", more: "خيارات إضافية", previous: "السابق", next: "التالي", increase: "زيادة", decrease: "تقليل",
      remove: "إزالة", dismiss: "تجاهل", loading: "جارٍ التحميل", searchIcons: "البحث عن الرموز", iconsShown: "{n} رمزًا",
      undo: "تراجع", rated: "{n} من 5 نجوم", today: "اليوم", page: "الصفحة {n}",
      home: "الرئيسية", search: "بحث", searchIn: "البحث في {name}", clear: "مسح", couldNotLoad: "تعذّر تحميل هذا القسم", retry: "إعادة المحاولة", voiceSearch: "البحث الصوتي", settings: "الإعدادات", favorites: "المفضلة", profile: "الملف الشخصي",
      share: "مشاركة", edit: "تعديل", delete: "حذف", create: "إنشاء",
      componentNames: ["الأزرار", "مجموعات الأزرار", "زر مقسوم", "أزرار الرموز", "أزرار التبديل", "أزرار الإجراء العائمة", "قائمة الزر العائم", "شريط علوي مقسوم", "البحث في الشريط العلوي", "شريط أدوات عائم", "شريط التنقل الجانبي", "شريط التنقل", "علامات التبويب", "عنصر تحكم مقسّم", "الشرائح", "الشارات", "الصور الرمزية", "البطاقات", "بطاقات الوسائط", "القوائم", "حقول النص", "منطقة النص", "أداة الاختيار", "مربعات الاختيار", "أزرار الاختيار", "مفاتيح التبديل", "أشرطة التمرير", "محدد الأرقام", "تقدم متموج", "تقدم دائري", "مؤشر التحميل", "التقييم", "تلميحات الأدوات", "الإشعارات المنبثقة", "مربعات الحوار", "اللوحة السفلية", "اللوحة الجانبية", "القوائم المنسدلة", "الأكورديون", "الخطوات", "مسار التنقل", "ترقيم الصفحات", "التقويم", "العرض الدوّار", "بطاقات الإحصاءات", "التنبيهات", "الحالة الفارغة", "هيكل التحميل", "الأشكال", "الرموز", "الشريط الجانبي"],
    },
    hi: {
      _name: "हिन्दी",
      tagline: "बैंगनी-गुलाबी लिक्विड ग्लास, बदलती आकृतियाँ और लचीली गति।",
      filter: "कॉम्पोनेंट फ़िल्टर करें", components: "कॉम्पोनेंट", count: "{n} कॉम्पोनेंट",
      theme: "थीम", system: "सिस्टम", light: "लाइट", dark: "डार्क", language: "भाषा",
      showCode: "कोड दिखाएँ", copy: "कोड कॉपी करें", copied: "कॉपी हो गया", couldNotCopy: "कॉपी नहीं किया जा सका",
      noResults: "फ़िल्टर से कोई कॉम्पोनेंट मेल नहीं खाता", menu: "मेन्यू", foundations: "बुनियादी बातें",
      close: "बंद करें", more: "ज़्यादा विकल्प", previous: "पिछला", next: "अगला", increase: "बढ़ाएँ", decrease: "घटाएँ",
      remove: "हटाएँ", dismiss: "खारिज करें", loading: "लोड हो रहा है", searchIcons: "आइकन खोजें", iconsShown: "{n} आइकन",
      undo: "पहले जैसा करें", rated: "5 में से {n} स्टार", today: "आज", page: "पेज {n}",
      home: "होम", search: "खोजें", searchIn: "{name} में खोजें", clear: "साफ़ करें", couldNotLoad: "यह सेक्शन लोड नहीं किया जा सका", retry: "फिर से कोशिश करें", voiceSearch: "आवाज़ से खोजें", settings: "सेटिंग", favorites: "पसंदीदा", profile: "प्रोफ़ाइल",
      share: "शेयर करें", edit: "बदलाव करें", delete: "मिटाएँ", create: "बनाएँ",
      componentNames: ["बटन", "बटन समूह", "स्प्लिट बटन", "आइकन बटन", "टॉगल बटन", "फ़्लोटिंग ऐक्शन बटन", "फ़्लोटिंग बटन मेन्यू", "स्प्लिट टॉप बार", "टॉप बार खोज", "फ़्लोटिंग टूलबार", "नेविगेशन रेल", "नेविगेशन बार", "टैब", "सेगमेंटेड कंट्रोल", "चिप", "बैज", "अवतार", "कार्ड", "मीडिया कार्ड", "सूचियाँ", "टेक्स्ट फ़ील्ड", "टेक्स्ट क्षेत्र", "चयनकर्ता", "चेकबॉक्स", "रेडियो बटन", "स्विच", "स्लाइडर", "संख्या स्टेपर", "लहरदार प्रगति", "गोलाकार प्रगति", "लोडिंग संकेतक", "रेटिंग", "टूलटिप", "स्नैकबार", "डायलॉग", "निचली शीट", "साइड शीट", "मेन्यू", "अकॉर्डियन", "चरण", "ब्रेडक्रंब", "पेजिनेशन", "कैलेंडर", "कैरोसेल", "आँकड़ा टाइल", "अलर्ट", "खाली स्थिति", "स्केलेटन", "आकृतियाँ", "आइकन", "साइडबार"],
    },
    co: {
      _name: "Corsu",
      tagline: "Vetru liquidu viuletu è rosulu cù forme chì si trasformanu è muvimenti elastichi.",
      filter: "Filtrà i cumpunenti", components: "Cumpunenti", count: "{n} cumpunenti",
      theme: "Tema", system: "Sistema", light: "Chjaru", dark: "Scuru", language: "Lingua",
      showCode: "Mustrà u codice", copy: "Cupià u codice", copied: "Cupiatu", couldNotCopy: "Impussibule di cupià",
      noResults: "Nisun cumpunente currisponde à u filtru", menu: "Menù", foundations: "Fundamenti",
      close: "Chjode", more: "Più d'opzioni", previous: "Precedente", next: "Seguente", increase: "Cresce", decrease: "Calà",
      remove: "Caccià", dismiss: "Ignurà", loading: "Caricamentu", searchIcons: "Circà icone", iconsShown: "{n} icone",
      undo: "Disfà", rated: "{n} stelle nant'à 5", today: "Oghje", page: "Pagina {n}",
      home: "Accolta", search: "Circà", searchIn: "Circà in {name}", clear: "Squassà", couldNotLoad: "Impussibule di caricà sta sezzione", retry: "Pruvà torna", voiceSearch: "Ricerca vucale", settings: "Parametri", favorites: "Favuriti", profile: "Prufilu",
      share: "Sparte", edit: "Mudificà", delete: "Squassà", create: "Creà",
      componentNames: ["Buttoni", "Gruppi di buttoni", "Buttone spartutu", "Buttoni d'icona", "Buttoni d'alternanza", "Buttoni d'azzione flottanti", "Menù di u buttone flottante", "Barra superiore spartuta", "Ricerca in a barra superiore", "Barra d'attrezzi flottante", "Rotaia di navigazione", "Barra di navigazione", "Unghjette", "Cuntrollu segmentatu", "Chip", "Badge", "Avatar", "Carte", "Carte multimedia", "Liste", "Campi di testu", "Zona di testu", "Selettore", "Caselle di spunta", "Buttoni d'opzione", "Interruttori", "Cursori", "Selettore numericu", "Prugressione ondulata", "Prugressione circulare", "Indicatore di caricamentu", "Valutazione", "Suggerimenti", "Messaghji brevi", "Dialoghi", "Fogliu inferiore", "Fogliu laterale", "Menù", "Fisarmonica", "Tappe", "Filu d'Arianna", "Paginazione", "Calendariu", "Carusellu", "Tessere di statistiche", "Avertimenti", "Statu viotu", "Scheletru di caricamentu", "Forme", "Icone", "Barra laterale"],
    },
  };

  // Date and time picker labels and the listbox select, one line per key in this order:
  // en-US | es-419 | fr-FR | de | it | pt-BR | zh-CN | zh-TW | ko | ar | hi | co (regional locales inherit from their _base)
  const PICKER_ORDER = ["en-US", "es-419", "fr-FR", "de", "it", "pt-BR", "zh-CN", "zh-TW", "ko", "ar", "hi", "co"];
  const PICKER_STRINGS = `
pickerDone = Done | Listo | Terminé | Fertig | Fine | Concluir | 完成 | 完成 | 완료 | تم | हो गया | Fattu
pickerCancel = Cancel | Cancelar | Annuler | Abbrechen | Annulla | Cancelar | 取消 | 取消 | 취소 | إلغاء | रद्द करें | Annullà
pickerReset = Reset | Restablecer | Réinitialiser | Zurücksetzen | Reimposta | Redefinir | 重置 | 重設 | 재설정 | إعادة الضبط | रीसेट करें | Rimette à zeru
pickerClear = Clear | Borrar | Effacer | Löschen | Cancella | Limpar | 清除 | 清除 | 지우기 | مسح | साफ़ करें | Sguassà
pickerToday = Today | Hoy | Aujourd’hui | Heute | Oggi | Hoje | 今天 | 今天 | 오늘 | اليوم | आज | Oghje
pickerNow = Now | Ahora | Maintenant | Jetzt | Adesso | Agora | 现在 | 現在 | 지금 | الآن | अभी | Avà
pickerPrevious = Previous month | Mes anterior | Mois précédent | Vorheriger Monat | Mese precedente | Mês anterior | 上个月 | 上個月 | 이전 달 | الشهر السابق | पिछला महीना | Mese precedente
pickerNext = Next month | Mes siguiente | Mois suivant | Nächster Monat | Mese successivo | Próximo mês | 下个月 | 下個月 | 다음 달 | الشهر التالي | अगला महीना | Mese dopu
pickerHour = Hour | Hora | Heure | Stunde | Ora | Hora | 小时 | 小時 | 시 | الساعة | घंटा | Ora
pickerMinute = Minute | Minuto | Minute | Minute | Minuto | Minuto | 分钟 | 分鐘 | 분 | الدقيقة | मिनट | Minutu
pickerDate = Date | Fecha | Date | Datum | Data | Data | 日期 | 日期 | 날짜 | التاريخ | तारीख | Data
pickerTime = Time | Hora | Heure | Uhrzeit | Ora | Horário | 时间 | 時間 | 시간 | الوقت | समय | Ora
pickerChooseYear = Choose year | Elegir año | Choisir l’année | Jahr wählen | Scegli l’anno | Escolher ano | 选择年份 | 選擇年份 | 연도 선택 | اختيار السنة | साल चुनें | Sceglie l’annu
pickerChooseMonth = Choose month | Elegir mes | Choisir le mois | Monat wählen | Scegli il mese | Escolher mês | 选择月份 | 選擇月份 | 월 선택 | اختيار الشهر | महीना चुनें | Sceglie u mese
listboxChoose = Choose an option | Elige una opción | Choisissez une option | Option wählen | Scegli un’opzione | Escolha uma opção | 请选择一个选项 | 請選擇一個選項 | 옵션 선택 | اختر خيارًا | कोई विकल्प चुनें | Sceglite un’opzione
`;
  for (const line of PICKER_STRINGS.trim().split("\n")) {
    const [keyName, values] = line.split(" = ");
    values.split(" | ").forEach((value, index) => { L[PICKER_ORDER[index]][keyName.trim()] = value.trim(); });
  }
  L["es-ES"].listboxChoose = "Elige una opción";
  L["pt-PT"].pickerNext = "Mês seguinte";
  L["pt-PT"].pickerChooseYear = "Escolher o ano";
  L["pt-PT"].pickerChooseMonth = "Escolher o mês";

  // Resolve _base chains and componentPatch once.
  const resolved = {};
  function resolve(code) {
    if (resolved[code]) return resolved[code];
    const src = L[code];
    const base = src._base ? resolve(src._base) : {};
    const out = Object.assign({}, base, src);
    out.componentNames = (src.componentNames || base.componentNames || []).slice();
    if (src.componentPatch) for (const [i, name] of Object.entries(src.componentPatch)) out.componentNames[i] = name;
    delete out._base; delete out.componentPatch;
    return (resolved[code] = out);
  }
  Object.keys(L).forEach(resolve);

  // Browser locales map onto the 17 supported ones.
  function match(tag) {
    if (!tag) return "en-US";
    if (resolved[tag]) return tag;
    const t = String(tag).toLowerCase();
    const exact = Object.keys(resolved).find((k) => k.toLowerCase() === t);
    if (exact) return exact;
    if (/^es-(es|ad)$/.test(t)) return "es-ES";
    if (t === "es-us") return "es-US";
    if (t.startsWith("es")) return "es-419";
    if (/^en-(gb|au|nz|ie|za|in)/.test(t)) return "en-GB";
    if (t.startsWith("en")) return "en-US";
    if (t === "fr-ca") return "fr-CA";
    if (t.startsWith("fr")) return "fr-FR";
    if (t === "pt-pt" || t === "pt-ao" || t === "pt-mz") return "pt-PT";
    if (t.startsWith("pt")) return "pt-BR";
    if (/^zh-(tw|hk|mo|hant)/.test(t)) return "zh-TW";
    if (t.startsWith("zh")) return "zh-CN";
    const lang = t.split("-")[0];
    return resolved[lang] ? lang : "en-US";
  }

  window.MunetiosExpressiveI18n = Object.freeze({
    locales: Object.keys(L),
    strings: resolved,
    match,
    rtl: (code) => code === "ar",
  });
})();
