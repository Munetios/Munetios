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
    "zh-TW": {copyAllText: "複製所有文字", allTextCopied: "已複製所有文字", errCopyText: "無法複製文字。請再試一次", duplicateCopies: "重複檔案：{count}", previousPage: "上一頁", nextPage: "下一頁", uploadZip: "將 ZIP 上傳為資料夾", invalidZip: "請選擇包含檔案或資料夾的有效未加密 ZIP 壓縮檔。", "takeout": "從 Google Takeout 匯入資料", "takeoutZip": "選擇 ZIP 檔案", "takeoutNote": "選擇 Takeout ZIP 檔案或解壓縮後的資料夾。所選檔案會保留原有格式和目錄結構，儲存到「我的雲端硬碟」中新建的 Google Takeout 資料夾。", "takeoutTotal": "檔案數：{count} · {size}", "takeoutInvalid": "無法讀取匯出內容。請嘗試未加密的 Takeout ZIP 檔案或解壓縮後的資料夾。"},
    "pt-PT": {
      duplicateCopies: "Ficheiros duplicados: {count}",
      uploadZip: "Carregar ZIP como pasta", invalidZip: "Escolha um ZIP válido não cifrado com ficheiros ou pastas.",
      ...{"takeout": "Importar dados do Google Takeout", "takeoutZip": "Escolher ficheiros ZIP", "takeoutNote": "Escolha ficheiros ZIP do Takeout ou uma pasta extraída. Os ficheiros selecionados manterão o formato e a estrutura numa nova pasta do Google Takeout em O meu Drive.", "takeoutTotal": "Ficheiros: {count} · {size}", "takeoutInvalid": "Não foi possível ler a exportação. Experimente um ZIP do Takeout não cifrado ou uma pasta extraída."},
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
