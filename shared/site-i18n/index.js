/*
 * Builds the 17 catalogs for Munetios public site pages (app overviews and the Help Center).
 * Each language file registers a flat { key: text } map under its base code (es, fr, de, it, pt, zh, ko, ar, hi, co);
 * scripts/validate-catalog-locales.cjs checks every key and placeholder against en.js.
 * MunetiosLocales.compose derives the regional variants and applies the Munetios wording rules
 * (en-GB "Could not", es-ES Ajustes, es-419 and es-US Configuración, pt-BR Buscar, pt-PT Pesquisar and Ajustes, fr-CA, zh-TW).
 */
(function () {
  "use strict";
  const I = window.MunetiosSiteI18n;
  if (!I) return;
  const english = I.catalogs["en-US"];
  const catalog = { "en-US": english };
  for (const [code, strings] of Object.entries(I.lang || {})) {
    const out = {};
    for (const key of Object.keys(english)) if (typeof strings[key] === "string") out[key] = strings[key];
    catalog[code] = out;
  }
  window.MunetiosSiteTranslations = window.MunetiosLocales ? window.MunetiosLocales.compose(catalog, {}, { es: "419", pt: "BR" }) : catalog;
})();
