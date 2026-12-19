// Munetios Help Center: Munetios Search.
window.MunetiosHelp.add("search", [
  { s: "search-get-started", t: "Search the web privately", p: true, k: "search engine privacy no tracking no ads",
    d: "Search without tracking, profiling, or ads.",
    b: `## How Search protects you
Munetios Search has no tracking, no profiling, and no advertising. It works without an account. Signing in adds encrypted sync of your history, appearance, shortcuts, and favorites.
## Search types
- Search: the web, with SafeSearch and search filters.
- Images: images, plus reverse image search.
- Videos: videos by title.
- Maps: places on an interactive map.
- News: technology news from Hacker News.
- Wiki: Wikipedia articles.
- Books: books from Open Library.`,
    r: ["search-filters", "search-safesearch", "search-history"] },
  { s: "search-filters", t: "Use search filters", k: "exact phrase site file type pdf filters lucky",
    d: "Search for an exact phrase, within one site, or for a file type.",
    b: `## Filters
- Exact phrase: match the words in order.
- One website: search only within a site.
- File type: limit results to a type such as PDF.
## More
Share a search as a link, save it as a favorite, or use I'm Feeling Lucky to open the first result directly (Ctrl + Enter).`,
    r: ["search-get-started", "search-shortcuts"] },
  { s: "search-images", t: "Search images and reverse image search", k: "images reverse image search upload picture text",
    d: "Find images, or search with a picture you upload.",
    b: `## Reverse image search
Open Images, then upload or drop a picture. Text found in the picture is extracted so you can search with it. Press Ctrl + I to open image search.`,
    r: ["search-get-started"] },
  { s: "search-voice", t: "Voice search and Voice mode", k: "voice microphone voice mode speech",
    d: "Search by voice, or use hands-free Voice mode.",
    b: `## Voice search
Select the microphone, or press Ctrl + K, to search by voice.
## Voice mode
Voice mode is hands-free. Choose a system voice and voice speed, and optional background music that plays while Voice mode is open.`,
    r: ["accessibility-read-aloud", "search-shortcuts"] },
  { s: "search-safesearch", t: "Turn SafeSearch on or off", p: true, k: "safesearch strict moderate off adult filter",
    d: "Choose Off, Moderate, or Strict.",
    b: `## SafeSearch
Open Settings and choose Off, Moderate, or Strict. School Mode locks SafeSearch to Strict.
> On school devices managed by Munetios WebFilter, SafeSearch may be enforced by your school.`,
    r: ["search-school-mode", "webfilter-safesearch"] },
  { s: "search-school-mode", t: "Use School Mode", k: "school mode students labs news",
    d: "Lock SafeSearch to Strict and hide Labs and News.",
    b: `## What School Mode does
School Mode locks SafeSearch to Strict, hides Labs, and turns off News. Schools can combine Search with Munetios WebFilter, which can also enforce SafeSearch on managed devices.`,
    r: ["search-safesearch", "webfilter-safesearch"] },
  { s: "search-shortcuts-tiles", t: "Add shortcuts and favorites", k: "shortcuts tiles favorites home page presets",
    d: "Put your favorite sites on the home page and save searches.",
    b: `## Shortcuts
Add, remove, and choose shortcut tiles from presets. Site icons load through the Munetios favicon proxy, so your browser never contacts the site just to draw an icon.
## Favorites
Save searches and pages as favorites, and search them by title.`,
    r: ["search-appearance", "search-history"] },
  { s: "search-appearance", t: "Change the look of Search", k: "theme background color font image reduce transparency",
    d: "Themes, colors, background images, fonts, and transparency.",
    b: `## Appearance
Choose a theme, a background color and text color with the liquid glass color pickers, a background image, and a font family (Munetios UI v4 Font by default, with local font detection). Turn on Reduce Transparency if you prefer solid surfaces.`,
    r: ["accessibility-display", "search-shortcuts-tiles"] },
  { s: "search-history", t: "Manage search history and suggestions", k: "history suggestions clear delete personalization",
    d: "Suggestions come from history on your device, and you can clear it anytime.",
    b: `## Suggestions
Suggestions are based on your own search history, stored on your device. Munetios Search doesn't keep a profile of you.
## Clear it
Open Settings > Privacy to delete search history and clear personalization.`,
    r: ["search-data", "privacy-no-tracking"] },
  { s: "search-data", t: "Export, import, or reset Search settings", k: "export import reset settings data delete everything",
    d: "Back up your settings or start fresh.",
    b: `## Data
In Settings > Data you can export, import, or reset all settings, delete all shortcuts, or delete everything.`,
    r: ["search-history"] },
  { s: "search-country-language", t: "Change your country and language", k: "country language region",
    d: "Pick your country and one of 17 languages.",
    b: `## Country and language
Choose your country in the footer or in General settings. Pick your language from the 17 Munetios languages.`,
    r: ["accessibility-language"] },
  { s: "search-maps-tab", t: "Find places with the Maps tab", k: "maps tab location satellite distance coordinates",
    d: "Search locations on a map from Search.",
    b: `## Maps in Search
The Maps tab shows places on an interactive map with map and satellite layers, your location, straight-line distance, shared map views, and copied coordinates. For directions, open [Munetios Maps](#/c/maps).`,
    r: ["maps-search-directions"] },
  { s: "search-labs", t: "Try Labs and School Quiz Studio", k: "labs experimental quiz studio",
    d: "Experimental features, including a quiz maker.",
    b: `## Labs
Labs has experimental features, including School Quiz Studio for creating, playing, and saving quizzes. Labs is hidden in School Mode.`,
    r: ["search-school-mode"] },
  { s: "search-shortcuts", t: "Keyboard shortcuts in Search", k: "keyboard shortcuts keys",
    d: "Shortcuts for the search bar, voice, images, and settings.",
    b: `## Shortcuts
- Focus the search bar: \`/\`
- Voice search: \`Ctrl + K\`
- Image search: \`Ctrl + I\`
- I'm Feeling Lucky: \`Ctrl + Enter\`
- Settings: \`Ctrl + ,\``,
    r: ["accessibility-keyboard"] },
  { s: "search-captcha", t: "Why Search asks me to complete a CAPTCHA", k: "captcha rate limit too many requests",
    d: "What rate limits are, and how to continue.",
    b: `## Rate limits
When Wikipedia, News, or map tiles are requested too quickly, Search asks you to complete a CAPTCHA or wait for the limit to reset.`,
    r: ["troubleshooting-rate-limit"] },
]);
