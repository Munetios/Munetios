(() => {
  "use strict";
  const page=document.currentScript.closest("main");
  const panel=page.querySelector("[data-watch-comments]");
  const form=panel.querySelector("form");
  const list=panel.querySelector("ul");
  const status=panel.querySelector("[role=status]");
  const retry=panel.querySelector("[data-comments-retry]");
  const cancel=panel.querySelector("[data-comment-cancel]");
  const ui=window.MunetiosExpressive;
  let video,controller,parentId,acting;
  function resetReply() { parentId=null;cancel.hidden=true;form.elements.content.placeholder=""; }
  cancel.onclick=resetReply;
  async function load() {
    controller?.abort();
    const local=new AbortController();controller=local;
    retry.hidden=true; form.hidden=true; acting=null; list.replaceChildren();
    panel.hidden=video.madeForKids || video.commentsEnabled===false;
    if (panel.hidden) return;
    status.textContent=ui.t("loading");
    try {
      const response=await fetch("/api/supervidplayer/video-comments?videoId="+encodeURIComponent(video.id),{signal:local.signal});
      if(!response.ok)throw new Error();
      const {comments}=await response.json();
      if(!Array.isArray(comments))throw new Error();
      if(video.playbackOwner && video.playbackOwner!=="guest"){
        await window.SVPSettings.ready;
        const response=await fetch("/api/supervidplayer/channels",{signal:local.signal});
        if(!response.ok)throw new Error();
        const {channels}=await response.json();
        const active=window.SVPSettings.get().activeChannelId;
        const channel=channels.find(item=>item.id===active) || (!active && channels[0]);
        acting=channel && (channel.isOwner || ["owner","manager","editor","limitedEditor"].includes(channel.role)) ? channel : null;
      }
      if(local.signal.aborted)return;
      form.hidden=!acting;
      const byId=new Map(comments.map(comment=>[comment.id,comment]));
      for(const comment of comments){
        const row=document.createElement("li"),author=document.createElement("a"),body=document.createElement("p");
        author.href="/supervidplayer/channel/?id="+encodeURIComponent(comment.authorChannelId);
        author.textContent=comment.authorName;
        if(comment.authorVerified) author.append(" ",ui.icon("badge-check"));
        body.textContent=comment.content;body.dir="auto";
        const parent=byId.get(comment.parentId);
        if(parent)row.append("↳ @"+parent.authorHandle+" ");
        row.append(author,body);
        if(acting){
          const reply=document.createElement("button");
          reply.type="button";reply.className="mx-btn";reply.textContent=ui.t("svpReply");
          reply.onclick=()=>{parentId=comment.id;cancel.hidden=false;form.elements.content.placeholder="@"+comment.authorHandle;form.elements.content.focus();};
          row.append(reply);
        }
        list.append(row);
      }
      status.textContent=comments.length?"":ui.t("svpNoComments");
    }catch(error){if(error.name!=="AbortError"){status.textContent=ui.t("svpCommentsFailed");retry.hidden=false;}}
  }
  form.onsubmit=async event=>{
    event.preventDefault();if(!acting)return;
    form.inert=true;
    try {
      const response=await fetch("/api/supervidplayer/video-comments",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({videoId:video.id,channelId:acting.id,content:form.elements.content.value,parentId})});
      if(!response.ok)throw new Error();
      resetReply();form.reset();await load();
    }catch{status.textContent=ui.t("svpSavePreferenceFailed");}
    finally{form.inert=false;}
  };
  retry.onclick=load;
  page.addEventListener("svp-watch-video",event=>{video=event.detail;resetReply();load();});
  page.addEventListener("component-loading",()=>controller?.abort(),{once:true});
})();
