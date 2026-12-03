/*
 * Builds the 17 Munetios Drive catalogs. Each language file gives its groups as arrays in the same order as
 * en.js. MunetiosLocales.compose derives the regional variants and applies the Munetios wording rules
 * (en-GB "Could not", es-ES Ajustes/Inicio, es-419 and es-US Configuración/Principal, pt-BR Buscar,
 * pt-PT Pesquisar/Ajustes, fr-CA, zh-TW).
 */
(function () {
  "use strict";
  const I = window.MunetiosDriveI18n;
  if (!I) return;
  const catalog = { "en-US": I.catalogs["en-US"] };
  for (const [code, groups] of Object.entries(I.lang || {})) {
    const out = {};
    for (const [group, strings] of Object.entries(I.groups)) {
      const values = groups[group] || [];
      Object.keys(strings).forEach((key, index) => { if (typeof values[index] === "string") out[key] = values[index]; });
    }
    catalog[code] = out;
  }
  const regional = {
    "pt-PT": {
      guestLocal: "Os ficheiros de convidado ficam neste dispositivo. Inicie sessão para usar o espaço disponível da sua conta e partilhar ficheiros.",
      guestQuota: "O Drive em modo de convidado permite guardar até 2 GB. Liberte espaço ou inicie sessão para usar o espaço disponível da sua conta.",
      guestDeviceStorageFull: "Este navegador não tem espaço suficiente para guardar os ficheiros.",
      guestReplace: "Substituir ficheiro local",
      omniWriteEmptyDetail: "Crie ou sincronize um documento ou uma folha de cálculo no OmniWrite.",
      omniWriteImportNote: "As cópias são carregadas para esta pasta. Os seus ficheiros do OmniWrite permanecem no local original.",
    },
  };
  window.MunetiosDriveTranslations = window.MunetiosLocales ? window.MunetiosLocales.compose(catalog, regional, { es: "419", pt: "BR" }) : catalog;
})();
