// Same-origin Google Takeout transfer into the existing Munetios Drive upload pipeline.
// No Google API calls: the user explicitly selects local files from their Takeout export.
import { state, emit } from "./state.js";
import { get, post } from "./api.js";
import * as Uploads from "./uploads.js";
const Account = window.MunetiosAccount;
const trustedOrigin = location.origin;
const requests = new Map();

const sanitize = input => {
  if(typeof input!=="string" || input.length>4096 || input.startsWith("/") || input.includes("\\") || input.split("/").some(p=>p==="." || p===".." || !p))return null;
  return input;
};
function active(id){
  return !!state.account?.id && String(state.account.id)===String(id) &&
    String(Account?.state?.account?.id)===String(id) && !Account?.state?.revocation && !state.guest;
}
function send(port,data){try{port.postMessage(data);}catch{}}
async function handle(data,port){
  const {accountId,entries}=data;
  if(!active(accountId)){send(port,{type:"error",reason:"Please sign in to the same Munetios account."});return;}
  if(!Array.isArray(entries) || !entries.length || entries.length>50000){send(port,{type:"error",reason:"Invalid file selection."});return;}
  const accepted=[];
  let bytes=0;
  for(const entry of entries){
    if(!(entry.file instanceof File) || !entry.key || entry.key!==entry.path){send(port,{type:"error",reason:"Invalid file entry."});return;}
    const path=sanitize(entry.path);
    if(!path){send(port,{type:"error",reason:"Invalid file path."});return;}
    bytes+=entry.file.size;
    if(!Number.isFinite(bytes)){send(port,{type:"error",reason:"Invalid file sizes."});return;}
    accepted.push({file:entry.file,path:path.split("/").slice(0,-1).join("/"),key:entry.key});
  }
  if(state.usage && bytes>state.usage.quota-state.usage.used-state.usage.reserved){
    send(port,{type:"error",reason:"Insufficient Munetios Drive storage space."});return;
  }
  // Unique per-import directory. A retry from the Account page needs a new transfer.
  const prefix="Google Takeout "+new Date().toISOString().replace(/[:.]/g,"-");
  const uploaded=new Set();
  const failed=new Set();

  const pending=new Set(accepted.map(entry=>entry.key));
  const finish=()=>{
    if(pending.size)return;
    send(port,{type:"finished",uploaded:uploaded.size,failed:[...failed]});
    port.close();requests.delete(port);
  };
  requests.set(port,{accountId,pending});
  try{
    const folder=await post("/folders/path",{parentId:state.rootId,path:[prefix]},{retry:true});
    if(!active(accountId))throw new Error("Account changed during import.");
    // Uploads.upload queues in the existing Drive uploader, with pause/resume/retry.
    // onComplete reports confirmed server writes; no false completed status for enqueued files.
    const list=accepted.map(item=>({file:item.file,path:item.path,key:item.key}));
    await Uploads.upload(list,{parentId:folder.item.id,onComplete:(item,file)=>{
      const key=accepted.find(entry=>entry.file===file)?.key;
      if(key && pending.has(key)){pending.delete(key);uploaded.add(key);failed.delete(key);send(port,{type:"progress",status:"completed",key,name:file.name});finish();}
    },onFailure:(file,reason)=>{
      const key=accepted.find(entry=>entry.file===file)?.key;
      if(key && pending.has(key)){failed.add(key);send(port,{type:"progress",status:"failed",key,name:file.name,reason:reason?.code||"uploadFailed"});}
    }});
    // Drive upload tasks remain in the existing tray, where users may retry failures.
    // Do not claim the entire import completed until each file has actually finished.
    send(port,{type:"queued",count:list.length,folderId:folder.item?.id});
  }catch(error){
    send(port,{type:"error",reason:error?.message||"Failed to start the Drive upload."});
    requests.delete(port);port.close();
  }
}
export function setupTakeoutImport(){
  window.addEventListener("message",event=>{
    if(event.origin!==trustedOrigin || !event.source || !active(Account?.state?.account?.id))return;
    if(event.data?.type==="munetios-takeout-hello"){
      if(typeof event.data.challenge!=="string" || event.data.challenge.length>200)return;
      // Require a live same-origin opener; reject messages from arbitrary origins/tabs.
      if(event.source!==window.opener)return;
      event.source.postMessage({type:"munetios-takeout-ready",challenge:event.data.challenge},trustedOrigin);
      return;
    }
    if(event.data?.type!=="munetios-takeout-import" || event.source!==window.opener || !event.ports?.[0])return;
    void handle(event.data,event.ports[0]);
  });
}
