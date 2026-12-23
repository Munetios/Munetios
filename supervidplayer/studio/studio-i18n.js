/*!
 * SuperVidPlayer Studio strings (studio-i18n-1.js through studio-i18n-9.js). One line per key, in this order:
 *   en-US | es-419 | fr-FR | de | it | pt-BR | zh-CN | zh-TW | ko | ar | hi | co
 * Regional locales come from their base with that region's own words (es-ES: vídeo, Ajustes; pt-PT: Guardar,
 * Eliminar, ficheiro; en-GB: -ise, cancelled; fr-CA: courriel), plus per-key overrides where wording differs more.
 * es-US follows es-419 (Configuración). Placeholders such as {name} stay as they are in every language.
 */
(() => {
  "use strict";
  const ORDER = ["en-US", "es-419", "fr-FR", "de", "it", "pt-BR", "zh-CN", "zh-TW", "ko", "ar", "hi", "co"];
  const REGIONAL = {
    "es-ES": ["es-419", [[/\bvideos\b/g, "vídeos"], [/\bvideo\b/g, "vídeo"], [/\bVideos\b/g, "Vídeos"], [/\bVideo\b/g, "Vídeo"], [/\bConfiguración\b/g, "Ajustes"], [/\bconfiguración\b/g, "ajustes"], [/\bcomputadora\b/g, "ordenador"], [/\bcelular\b/g, "móvil"], [/\bArchivo\b/g, "Archivo"]]],
    "pt-PT": ["pt-BR", [[/\bSalvar\b/g, "Guardar"], [/\bsalvar\b/g, "guardar"], [/\bsalvas\b/g, "guardadas"], [/\bsalvo\b/g, "guardado"], [/\bsalva\b/g, "guardada"], [/\bsalvos\b/g, "guardados"], [/\bExcluir\b/g, "Eliminar"], [/\bexcluir\b/g, "eliminar"], [/\bexcluído\b/g, "eliminado"], [/\bexcluída\b/g, "eliminada"], [/\bArquivo\b/g, "Ficheiro"], [/\barquivo\b/g, "ficheiro"], [/\barquivos\b/g, "ficheiros"], [/\bBaixar\b/g, "Transferir"], [/\bbaixar\b/g, "transferir"], [/\btela\b/g, "ecrã"], [/\busuário\b/g, "utilizador"], [/\bequipe\b/g, "equipa"], [/\bcelular\b/g, "telemóvel"], [/\bTente de novo\b/g, "Tente novamente"], [/\bConfigurações\b/g, "Ajustes"], [/\bCompartilhamento de tela\b/g, "Partilha de ecrã"], [/\bcompartilhamento de tela\b/g, "partilha de ecrã"], [/\bcompartilhar\b/g, "partilhar"], [/\bCompartilhar\b/g, "Partilhar"]]],
    "en-GB": ["en-US", [[/\bCustomization\b/g, "Customisation"], [/\bcustomization\b/g, "customisation"], [/\bCustomize\b/g, "Customise"], [/\bcustomize\b/g, "customise"], [/\bcanceled\b/g, "cancelled"], [/\bCanceled\b/g, "Cancelled"], [/\bcolor\b/g, "colour"], [/\bfavorite\b/g, "favourite"], [/\banalyze\b/g, "analyse"], [/\borganization\b/g, "organisation"], [/\bcenter\b/g, "centre"], [/\blicense\b/g, "licence"], [/\bLicense\b/g, "Licence"], [/\bmonetized\b/g, "monetised"], [/\bsummarize\b/g, "summarise"], [/\brecognized\b/g, "recognised"], [/\bCouldn[’']t\b/g, "Could not"], [/\bcouldn[’']t\b/g, "could not"]]],
    "fr-CA": ["fr-FR", [[/\bl’adresse e-mail\b/g, "l’adresse courriel"], [/\badresse e-mail\b/g, "adresse courriel"], [/\bAdresse e-mail\b/g, "Adresse courriel"], [/\be-mail\b/g, "courriel"], [/\bE-mail\b/g, "Courriel"], [/\bweek-end\b/g, "fin de semaine"]]],
  };
  const OVERRIDES = {};
  function add(text, overrides = {}) {
    const table = {};
    ORDER.forEach((code) => { table[code] = {}; });
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const at = line.indexOf(" = ");
      const key = line.slice(0, at).trim();
      const values = line.slice(at + 3).split(" | ");
      ORDER.forEach((code, index) => { table[code][key] = (values[index] ?? values[0]).trim(); });
    }
    for (const [code, [base, rules]] of Object.entries(REGIONAL)) {
      table[code] = {};
      for (const [key, value] of Object.entries(table[base])) table[code][key] = rules.reduce((out, [pattern, next]) => out.replace(pattern, next), value);
    }
    for (const [code, values] of Object.entries(overrides)) Object.assign(table[code] ||= {}, values);
    for (const [code, values] of Object.entries(table)) Object.assign(OVERRIDES[code] ||= {}, values);
    window.MunetiosExpressive?.addStrings(table);
  }
  // For checks: every string added so far, by locale
  window.StudioI18n = { add, ORDER, strings: OVERRIDES };

})();
