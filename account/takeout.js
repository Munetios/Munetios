/* Google Takeout migration: scan locally, upload original files to Munetios Drive.
 * This tool does NOT silently convert proprietary exports into native app records.
 */
(() => {
  "use strict";
  const A = window.MunetiosAccount;
  const $ = id => document.getElementById(id);
  const locale = () => A.locale();
  const translations = {
    "en-US": {
      back:"Account settings",title:"Import Google Takeout folder",subtitle:"Move a downloaded Google Takeout export into your Munetios account, without connecting your Google account.",
      selectTitle:"Choose a Takeout folder",selectHelp:"Unzip your Google Takeout download first. Choose the extracted Takeout folder (or its parent folder). Files are inspected on this device until you approve the transfer.",
      selectButton:"Choose folder",resetButton:"Choose another folder",reviewTitle:"Review your data",preserveHelp:"This import preserves original files in Munetios Drive. Google-specific content such as Gmail messages, Calendar events, Contacts, and Photos albums will not automatically appear in their corresponding apps. You can import supported formats separately in those apps.",
      startButton:"Import to Munetios Drive",openDrive:"Open Drive",progressTitle:"Import progress",retryButton:"Retry failed files",
      privacyNote:"Only selected files are transferred to your signed-in Munetios Drive. Original files remain on your device. No Google sign-in or Google API is required.",
      summary:"{count} files ({size}) from {categories} Google services. Original folder structure will be preserved.",
      importing:"Importing file {done} of {total}: {name}",completed:"Imported {done} of {total} files into Munetios Drive.",failure:"Failed to import {failed} files. Retry the failed files to continue.",empty:"No files were found in this folder.",unsupported:"This browser cannot select folders. Use a browser that supports directory selection.",signedOut:"Sign in to your Munetios account to import files.",changedAccount:"Account changed during import. Failed to continue; select the folder again.",
      failed:"Failed to import Google Takeout data. Please try again.",storage:"Munetios Drive is out of storage space. Free up space and retry.",invalid:"This folder does not appear to contain a Google Takeout export. Choose an extracted Takeout folder.",
      done:"Import finished. Your original files are now stored in Drive. Native Google data conversion is not included.",already:"This file was already imported during this session."
    },
    "es-ES": {title:"Importar carpeta de Google Takeout",selectButton:"Elegir carpeta",startButton:"Importar a Munetios Drive",retryButton:"Reintentar archivos fallidos",openDrive:"Abrir Drive"},
    "es-419": {title:"Importar carpeta de Google Takeout",selectButton:"Elegir carpeta",startButton:"Importar a Munetios Drive",retryButton:"Reintentar archivos fallidos",openDrive:"Abrir Drive"},
    "pt-BR": {title:"Importar pasta do Google Takeout",selectButton:"Escolher pasta",startButton:"Importar para o Munetios Drive",retryButton:"Tentar novamente os arquivos com falha",openDrive:"Abrir Drive"},
    "pt-PT": {title:"Importar pasta do Google Takeout",selectButton:"Escolher pasta",startButton:"Importar para o Munetios Drive",retryButton:"Tentar novamente os ficheiros com falha",openDrive:"Abrir Drive"}
  };
  const t = (key, vars={}) => {
    let value = (translations[locale()] || {})[key] || translations["en-US"][key] || key;
    return value.replace(/\{(\w+)\}/g, (text, name) => String(vars[name] ?? text));
  };
  const services = [
    ["Gmail", /^(mail|gmail)(\/|$)/i, "mail"],
    ["Google Drive", /^(drive|google drive)(\/|$)/i, "folder"],
    ["Google Photos", /^(google photos|photos)(\/|$)/i, "photo_library"],
    ["Google Calendar", /^(calendar|google calendar)(\/|$)/i, "calendar_month"],
    ["Google Contacts", /^(contacts|google contacts)(\/|$)/i, "contacts"],
    ["Google Keep", /^(keep|google keep)(\/|$)/i, "note"],
    ["Google Tasks", /^(tasks|google tasks)(\/|$)/i, "task_alt"],
    ["YouTube", /^(youtube|youtube and youtube music|youtube music)(\/|$)/i, "smart_display"],
    ["Chrome", /^(chrome|google chrome)(\/|$)/i, "language"],
    ["Google Maps", /^(maps|google maps|location history|timeline)(\/|$)/i, "map"]
  ];
  let entries=[], imported=new Set(), failed=new Set(), started=false, accountId=null;
  const number = n => new Intl.NumberFormat(locale()).format(n);
  const size = value => {
    const unit = ["B","KB","MB","GB","TB"];
    let n = value, i=0;
    while (n >= 1024 && i < unit.length - 1) { n /= 1024; i++; }
    return `${new Intl.NumberFormat(locale(),{maximumFractionDigits:i?1:0}).format(n)} ${unit[i]}`;
  };
  const safePath = value => String(value).replace(/\\/g,"/").split("/").filter(Boolean).filter(part=>part!=="." && part!==".." && !/[\x00-\x1f]/.test(part)).join("/");
  const recognize = path => {
    const parts = path.split("/");
    const index = parts.findIndex(part => /^takeout$/i.test(part));
    const normalized = (index >= 0 ? parts.slice(index + 1) : parts.slice(/^takeout$/i.test(parts[0] || "") ? 1 : 0)).join("/");
    return services.find(item => item[1].test(normalized)) || ["Other Google data",null,"inventory_2"];
  };
  const ready = () => A?.state?.account && !A.state.revocation && A.state.account.id === accountId;
  const error = message => { $("takeoutSelectionError").textContent = message; $("takeoutSelectionError").hidden = false; };
  function translate() {
    document.documentElement.lang = locale();
    document.title = t("title") + " · Munetios";
    document.querySelectorAll("[data-takeout]").forEach(element => { element.textContent=t(element.dataset.takeout); });
  }
  async function signIn() {
    if (!A.state.ready) return;
    if (!A.state.account || A.state.revocation) {
      location.replace("/signin?continue="+encodeURIComponent("/account/takeout.html"));
      return;
    }
    if (accountId !== null && accountId !== A.state.account.id) {
      entries=[]; imported.clear(); failed.clear(); started=false;
      $("takeoutReview").hidden=true; $("takeoutProgress").hidden=true;
      error(t("changedAccount"));
    }
    accountId=A.state.account.id;
    $("takeoutMain").setAttribute("aria-busy","false");
    translate();
  }
  function selectFiles(fileList) {
    if (started) return;
    $("takeoutSelectionError").hidden=true;
    const all=[...fileList].filter(file=>file instanceof File && file.size>=0);
    if (!all.length) { error(t("empty")); return; }
    const withPaths=all.map(file=>({file,path:safePath(file.webkitRelativePath || file.name)})).filter(entry=>entry.path);
    const isTakeout=withPaths.some(entry=>/(^|\/)takeout\//i.test(entry.path)) ||
      withPaths.some(entry=>/(^|\/)(archive_browser\.html|manifest\.json)$/i.test(entry.path)) ||
      withPaths.some(entry=>/^(takeout|google takeout)\//i.test(entry.path)) ||
      withPaths.some(entry=>services.some(service=>service[1].test(entry.path.split("/").slice(1).join("/"))));
    if (!isTakeout) { error(t("invalid")); return; }
    entries=withPaths.map(entry=>({...entry,service:recognize(entry.path)[0]}));
    if(entries.length>50000){entries=[];error("This folder contains more than 50,000 files. Import smaller folders separately.");return;}
    imported.clear(); failed.clear();
    const bytes=entries.reduce((sum,entry)=>sum+entry.file.size,0);
    const groups=new Map();
    for (const entry of entries) {
      const current=groups.get(entry.service)||{count:0,bytes:0};
      current.count++; current.bytes+=entry.file.size;
      groups.set(entry.service,current);
    }
    $("takeoutSummary").textContent=t("summary",{count:number(entries.length),size:size(bytes),categories:number(groups.size)});
    const rows=[];
    for (const [name,group] of groups) {
      const icon=services.find(item=>item[0]===name)?.[2] || "inventory_2";
      const row=document.createElement("div"); row.className="mu-row";
      const symbol=document.createElement("span");symbol.className="mu-icon";symbol.setAttribute("aria-hidden","true");symbol.textContent=icon;
      const info=document.createElement("div");info.className="mu-row-info";
      const title=document.createElement("span");title.className="mu-row-title";title.textContent=name;
      const subtitle=document.createElement("span");subtitle.className="mu-row-subtitle";subtitle.textContent=number(group.count)+" files · "+size(group.bytes);
      info.append(title,subtitle);row.append(symbol,info);rows.push(row);
    }
    $("takeoutCategories").replaceChildren(...rows);
    $("takeoutReview").hidden=false;$("takeoutProgress").hidden=true;$("resetTakeout").hidden=false;
    $("startTakeout").disabled=false;
  }
  function progress(done,total,name) {
    $("takeoutProgressBar").value=total?Math.round(done*100/total):0;
    $("takeoutProgressText").textContent=t("importing",{done:number(done),total:number(total),name});
  }
  function batch() {
    return new Promise((resolve, reject) => {
      const receiver = window.open("/drive/#/drive", "munetios-takeout-drive");
      if (!receiver) { reject(new Error("Allow the Munetios Drive tab to open, then retry.")); return; }
      const channel = new MessageChannel();
      let handedOff = false;
      let timer;
      let interval;
      const cleanup = () => {
        clearTimeout(timer);
        clearInterval(interval);
        window.removeEventListener("message", onReady);
      };
      const fail = reason => {
        cleanup();
        if (!handedOff) { channel.port1.close(); reject(new Error(reason)); }
      };
      channel.port1.onmessage = event => {
        const message = event.data || {};
        if (message.type === "progress" && message.status === "completed") {
          imported.add(message.key);
          progress(imported.size, entries.length, message.name || "");
        }
        if (message.type === "progress" && message.status === "failed") {
          failed.add(message.key);
          $("takeoutResult").textContent = t("failure", { failed: number(failed.size) });
        }
        if (message.type === "queued") {
          handedOff = true;
          cleanup();
          resolve({ handoff: true, count: message.count });
        }
        if (message.type === "finished") {
          progress(entries.length, entries.length, "");
          $("takeoutResult").textContent = message.failed?.length ? t("failure", { failed: number(message.failed.length) }) : t("done");
          $("takeoutProgressText").textContent = t("completed", { done: number(imported.size), total: number(entries.length) });
          $("takeoutProgressBar").value = 100;
          channel.port1.close();
        }
        if (message.type === "error") {
          cleanup();
          $("takeoutResult").textContent = message.reason || t("failed");
          $("retryTakeout").hidden = false;
          if (!handedOff) { channel.port1.close(); reject(new Error(message.reason || t("failed"))); }
        }
      };
      const challenge = crypto.randomUUID();
      const onReady = event => {
        if (event.origin !== location.origin || event.source !== receiver || event.data?.type !== "munetios-takeout-ready" || event.data?.challenge !== challenge) return;
        cleanup();
        const payload = entries.filter(entry => !imported.has(entry.path)).map(entry => ({ file: entry.file, path: entry.path, key: entry.path }));
        receiver.postMessage({ type: "munetios-takeout-import", challenge, accountId, entries: payload }, location.origin, [channel.port2]);
        timer = setTimeout(() => fail("Munetios Drive didn't confirm the upload. Please try again."), 30000);
      };
      window.addEventListener("message", onReady);
      const hello = () => {
        if (receiver.closed) { fail("The Munetios Drive tab was closed."); return; }
        receiver.postMessage({ type: "munetios-takeout-hello", challenge }, location.origin);
      };
      hello();
      interval = setInterval(hello, 750);
      timer = setTimeout(() => fail("Munetios Drive didn't respond. Please try again."), 30000);
    });
  }
  async function start() {
    if(started || !entries.length || !ready()) {if(!ready())error(t("signedOut"));return;}
    started=true;
    $("startTakeout").disabled=true;
    $("selectTakeout").disabled=true;
    $("resetTakeout").disabled=true;
    $("takeoutProgress").hidden=false;
    $("takeoutResult").textContent="";
    progress(0,entries.length,"");
    try {
      const result=await batch();
      if(result.handoff){
        $("takeoutResult").textContent="The files were handed to Munetios Drive. Keep the Drive tab open to finish uploads and review any failures there.";
        $("takeoutProgressText").textContent="Upload started in Munetios Drive";
        $("takeoutProgressBar").value = 0;
      }else{
        $("takeoutResult").textContent=t("done");
      }
    }catch(failure){
      $("takeoutResult").textContent=t("failed")+" ("+failure.message+")";
      $("retryTakeout").hidden=false;
    }finally{
      started=false;$("selectTakeout").disabled=false;$("resetTakeout").disabled=false;
    }
  }
  $("selectTakeout").addEventListener("click",()=>{
    if(!("webkitdirectory" in $("takeoutFolder"))) {error(t("unsupported"));return;}
    $("takeoutFolder").click();
  });
  $("takeoutFolder").addEventListener("change",event=>{selectFiles(event.target.files);event.target.value="";});
  $("resetTakeout").addEventListener("click",()=>{$("takeoutReview").hidden=true;$("takeoutProgress").hidden=true;entries=[];imported.clear();failed.clear();$("takeoutFolder").click();});
  $("startTakeout").addEventListener("click",start);
  $("retryTakeout").addEventListener("click",()=>{$("retryTakeout").hidden=true;start();});
  translate();
  A.on(signIn);void signIn();
})();
