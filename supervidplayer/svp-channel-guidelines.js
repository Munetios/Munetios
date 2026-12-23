(() => {
  "use strict";
  if (window.SVPChannelGuidelines) return;
  const ui = window.MunetiosExpressive;
  const messages = {
  "en-US": [
    "By making a channel, You agree to {guidelines}.",
    "Community guidelines"
  ],
  "en-GB": [
    "By making a channel, You agree to {guidelines}.",
    "Community guidelines"
  ],
  "es-419": [
    "Al crear un canal, aceptas los {guidelines}.",
    "lineamientos de la comunidad"
  ],
  "es-US": [
    "Al crear un canal, aceptas los {guidelines}.",
    "lineamientos de la comunidad"
  ],
  "es-ES": [
    "Al crear un canal, aceptas las {guidelines}.",
    "normas de la comunidad"
  ],
  "fr-FR": [
    "En créant une chaîne, vous acceptez les {guidelines}.",
    "règles de la communauté"
  ],
  "fr-CA": [
    "En créant une chaîne, vous acceptez les {guidelines}.",
    "règles de la communauté"
  ],
  "de": [
    "Wenn du einen Kanal erstellst, stimmst du den {guidelines} zu.",
    "Community-Richtlinien"
  ],
  "it": [
    "Creando un canale, accetti le {guidelines}.",
    "norme della community"
  ],
  "pt-BR": [
    "Ao criar um canal, você concorda com as {guidelines}.",
    "diretrizes da comunidade"
  ],
  "pt-PT": [
    "Ao criar um canal, concordas com as {guidelines}.",
    "regras da comunidade"
  ],
  "zh-CN": [
    "创建频道即表示你同意遵守{guidelines}。",
    "社区准则"
  ],
  "zh-TW": [
    "建立頻道即表示你同意遵守{guidelines}。",
    "社群規範"
  ],
  "ko": [
    "채널을 만들면 {guidelines}에 동의하게 됩니다.",
    "커뮤니티 가이드라인"
  ],
  "ar": [
    "بإنشاء قناة، فإنك توافق على {guidelines}.",
    "إرشادات المنتدى"
  ],
  "hi": [
    "चैनल बनाकर, आप {guidelines} से सहमत होते हैं।",
    "कम्युनिटी दिशा-निर्देशों"
  ],
  "co": [
    "Creendu un canale, accettate e {guidelines}.",
    "regule di a cumunità"
  ]
};
  const strings = {};
  for (const [locale, [notice, label]] of Object.entries(messages)) {
    strings[locale] = { svpChCreateGuidelinesNotice: notice, svpChCreateGuidelinesLink: label };
  }
  ui.addStrings(strings);

  function render(node) {
    const [before, after = ""] = ui.t("svpChCreateGuidelinesNotice", { guidelines: "\u0000" }).split("\u0000");
    const link = document.createElement("a");
    link.href = "/supervidplayer/guidelines/";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = ui.t("svpChCreateGuidelinesLink");
    node.replaceChildren(document.createTextNode(before), link, document.createTextNode(after));
  }
  function refresh() {
    document.querySelectorAll("[data-svp-channel-guidelines]").forEach(render);
  }
  window.SVPChannelGuidelines = {
    create() {
      const node = document.createElement("p");
      node.className = "mu-muted";
      node.setAttribute("data-svp-channel-guidelines", "");
      render(node);
      return node;
    },
  };
  ui.onLocale(refresh);
  refresh();
})();
