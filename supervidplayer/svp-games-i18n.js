(() => {
  const rows = {
    'en-US': ['Games', 'Game', 'Search games', 'Detect automatically', 'Uses the title, logos, textures and sampled video frames. You can choose the game yourself.', 'No games found'],
    'es-419': ['Juegos', 'Juego', 'Buscar juegos', 'Detectar automáticamente', 'Usa el título, logotipos, texturas y fotogramas del video. También puedes elegir el juego.', 'No se encontraron juegos'],
    'es-ES': ['Juegos', 'Juego', 'Buscar juegos', 'Detectar automáticamente', 'Usa el título, logotipos, texturas y fotogramas del vídeo. También puedes elegir el juego.', 'No se han encontrado juegos'],
    'fr-FR': ['Jeux', 'Jeu', 'Rechercher des jeux', 'Détecter automatiquement', 'Utilise le titre, les logos, les textures et des images de la vidéo. Vous pouvez aussi choisir le jeu.', 'Aucun jeu trouvé'],
    de: ['Spiele', 'Spiel', 'Spiele suchen', 'Automatisch erkennen', 'Verwendet Titel, Logos, Texturen und ausgewählte Videobilder. Du kannst das Spiel auch selbst auswählen.', 'Keine Spiele gefunden'],
    it: ['Giochi', 'Gioco', 'Cerca giochi', 'Rileva automaticamente', 'Usa titolo, loghi, texture e fotogrammi del video. Puoi anche scegliere il gioco.', 'Nessun gioco trovato'],
    'pt-BR': ['Jogos', 'Jogo', 'Pesquisar jogos', 'Detectar automaticamente', 'Usa o título, logotipos, texturas e quadros do vídeo. Você também pode escolher o jogo.', 'Nenhum jogo encontrado'],
    'pt-PT': ['Jogos', 'Jogo', 'Pesquisar jogos', 'Detetar automaticamente', 'Usa o título, logótipos, texturas e fotogramas do vídeo. Também pode escolher o jogo.', 'Nenhum jogo encontrado'],
    'zh-CN': ['游戏', '游戏', '搜索游戏', '自动识别', '使用标题、标志、纹理和抽样视频帧。您也可以自行选择游戏。', '未找到游戏'],
    'zh-TW': ['遊戲', '遊戲', '搜尋遊戲', '自動辨識', '使用標題、標誌、材質和抽樣影片畫面。您也可以自行選擇遊戲。', '找不到遊戲'],
    ko: ['게임', '게임', '게임 검색', '자동 감지', '제목, 로고, 텍스처와 추출한 동영상 프레임을 사용합니다. 게임을 직접 선택할 수도 있습니다.', '게임을 찾을 수 없습니다'],
    ar: ['الألعاب', 'اللعبة', 'البحث عن ألعاب', 'اكتشاف تلقائي', 'يستخدم العنوان والشعارات والأنسجة ولقطات مختارة من الفيديو. يمكنك اختيار اللعبة بنفسك أيضًا.', 'لم يتم العثور على ألعاب'],
    hi: ['गेम', 'गेम', 'गेम खोजें', 'अपने आप पहचानें', 'शीर्षक, लोगो, टेक्सचर और चुने हुए वीडियो फ़्रेम का उपयोग करता है। आप गेम खुद भी चुन सकते हैं।', 'कोई गेम नहीं मिला'],
    co: ['Ghjochi', 'Ghjocu', 'Circà ghjochi', 'Ricunnosce automaticamente', 'Aduprà u titulu, i loghi, e tessiture è l’imaghjini scelte di u video. Pudete ancu sceglie u ghjocu.', 'Nisun ghjocu trovu'],
  };
  rows['en-GB'] = rows['en-US']; rows['es-US'] = rows['es-419']; rows['fr-CA'] = rows['fr-FR'];
  const follow = { 'en-US': ['Follow', 'Following', 'Videos'], 'es-419': ['Seguir', 'Siguiendo', 'Videos'], 'es-ES': ['Seguir', 'Siguiendo', 'Vídeos'], 'fr-FR': ['Suivre', 'Abonné', 'Vidéos'], de: ['Folgen', 'Gefolgt', 'Videos'], it: ['Segui', 'Seguito', 'Video'], 'pt-BR': ['Seguir', 'Seguindo', 'Vídeos'], 'pt-PT': ['Seguir', 'A seguir', 'Vídeos'], 'zh-CN': ['关注', '已关注', '视频'], 'zh-TW': ['追蹤', '已追蹤', '影片'], ko: ['팔로우', '팔로우 중', '동영상'], ar: ['متابعة', 'تتم المتابعة', 'الفيديوهات'], hi: ['फ़ॉलो करें', 'फ़ॉलो कर रहे हैं', 'वीडियो'], co: ['Seguità', 'Seguitatu', 'Video'] };
  follow['en-GB'] = follow['en-US']; follow['es-US'] = follow['es-419']; follow['fr-CA'] = follow['fr-FR'];
  window.MunetiosExpressive.addStrings(Object.fromEntries(Object.entries(follow).map(([locale, row]) => [locale, { svpGameFollow: row[0], svpGameFollowing: row[1], svpGameVideos: row[2] }])));
  window.MunetiosExpressive.addStrings(Object.fromEntries(Object.entries(rows).map(([locale, row]) => [locale, Object.fromEntries(['svpGames', 'svpGame', 'svpGamesSearch', 'svpGameAutomatic', 'svpGameDetectionHelp', 'svpGamesEmpty'].map((key, index) => [key, row[index]]))])));
})();
