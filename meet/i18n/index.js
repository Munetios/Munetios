/*
 * Builds the 17 Munetios Meet catalogs. Each language file registers a flat { key: text } map under its base
 * language code (es, fr, de, it, pt, zh, ko, ar, hi, co); scripts/validate-meet-locales.cjs checks that every
 * key and placeholder matches en.js. MunetiosLocales.compose derives the regional variants and applies the Munetios wording rules
 * (en-GB "Could not", es-ES Ajustes/Inicio, es-419 and es-US Configuración/Principal, pt-BR Buscar,
 * pt-PT Pesquisar/Ajustes, fr-CA, zh-TW).
 */
(function () {
  "use strict";
  const I = window.MunetiosMeetI18n;
  if (!I) return;
  const catalog = { "en-US": I.catalogs["en-US"] };
  const english = I.catalogs["en-US"];
  for (const [code, strings] of Object.entries(I.lang || {})) {
    const out = {};
    for (const key of Object.keys(english)) if (typeof strings[key] === "string") out[key] = strings[key];
    catalog[code] = out;
  }
  window.MunetiosMeetTranslations = window.MunetiosLocales ? window.MunetiosLocales.compose(catalog, {}, { es: "419", pt: "BR" }) : catalog;
})();
