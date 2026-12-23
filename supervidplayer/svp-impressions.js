(() => {
  "use strict";
  if (!window.IntersectionObserver) return;
  const selector = 'a[href*="/supervidplayer/watch"]';
  const state = new WeakMap();
  const observed = new WeakSet();
  function payload(link) {
    const url = new URL(link.href);
    const videoId = url.searchParams.get("v");
    if (url.origin !== location.origin || !videoId) return null;
    const path = location.pathname.split("/")[2] || "home";
    return { videoId, id:crypto.randomUUID(), source:["search","followers","watch","home"].includes(path)?path:"channel" };
  }
  async function record(item, action) {
    const response = await fetch("/api/supervidplayer/impressions",{method:"POST",keepalive:true,headers:{"Content-Type":"application/json"},
      body:JSON.stringify({ ...item.data,action })});
    if (!response.ok) throw new Error();
  }
  const observer = new IntersectionObserver(entries=>{
    for (const entry of entries) {
      const link=entry.target,item=state.get(link);
      if (!item || item.sent) continue;
      clearTimeout(item.timer);
      if (entry.intersectionRatio>=0.5 && !document.hidden) item.timer=setTimeout(()=>{
        if (!document.hidden && link.isConnected) {
          item.sent=record(item,"impression").catch(()=>{item.sent=null;});
          observer.unobserve(link);
        }
      },1000);
    }
  },{threshold:[0,0.5]});
  function scan(root) {
    if (root.nodeType!==1) return;
    const links=root.matches(selector)?[root]:root.querySelectorAll(selector);
    for (const link of links) {
      if (observed.has(link)) continue;
      const data=payload(link);
      if (!data) continue;
      observed.add(link);state.set(link,{data});observer.observe(link);
    }
  }
  document.addEventListener("click",event=>{
    const link=event.target.closest?.(selector),item=link && state.get(link);
    if (item?.sent) record(item,"click").catch(()=>{});
  },true);
  scan(document.documentElement);
  new MutationObserver(changes=>{
    for(const change of changes) {
      for(const removed of change.removedNodes) if(removed.nodeType===1) {
        for(const link of removed.matches(selector)?[removed]:removed.querySelectorAll(selector)){
          observer.unobserve(link);clearTimeout(state.get(link)?.timer);observed.delete(link);
        }
      }
      change.addedNodes.forEach(scan);
    }
  }).observe(document.body,{subtree:true,childList:true});
})();
