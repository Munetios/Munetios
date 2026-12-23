const { randomUUID } = require('node:crypto');
const { publicIdentity } = require('./channel-public');
function installPlaylists(router,{store,route,requireAccount,access,video,text,key,failure,managedChannel,profileImage}) {
  router.get('/studio/playlists',route(async(req,res)=>{
    const channelId=req.query.channelId;
    await managedChannel(channelId,requireAccount(req),'content');
    const rows=await store.list('playlist',{parent:channelId,cursor:req.query.cursor || '',limit:51});
    // Studio's Playlists tab and the video editor's playlist picker (contains: whether ?videoId= is in each one)
    const videoId=req.query.videoId ? String(req.query.videoId) : '';
    const playlists=[];
    for (const value of rows.slice(0,50)) {
      const ids=(value.videoIds||[]).map(String);
      let thumbnail=value.thumbnail||null;
      if (!thumbnail && ids.length) thumbnail=(await store.get('video',ids[0]))?.thumbnail||null;
      playlists.push({id:value.id,title:value.title||value.name,description:value.description||'',visibility:value.visibility||'public',videoCount:ids.length,thumbnail,updatedAt:value.updatedAt||value.createdAt||null,...(videoId?{contains:ids.includes(videoId)}:{})});
    }
    res.json({playlists,nextCursor:rows.length>50?playlists.at(-1).id:null});
  }));
  async function expand(value,req) {
    const videos=[];
    let unavailable=0;
    const isOwner = value.ownerAccountId === req.svpAccount;
    for(const id of value.videoIds||[]) {
      try {
        const item=await video(id,req);
        // An unlisted video only appears in someone else's view of a playlist when its own creator put it there
        if(item.visibility==='unlisted'&&!item.isOwner&&!isOwner&&(await store.get('video',id))?.ownerAccountId!==value.ownerAccountId){unavailable++;continue;}
        videos.push(item);
      } catch(error){ if(!error.status)throw error; unavailable++; }
    }
    if (value.sort === 'title') videos.sort((a,b)=>a.title.localeCompare(b.title));
    if (value.sort === 'popular') videos.sort((a,b)=>(b.viewCount||0)-(a.viewCount||0));
    if (value.sort === 'newest') videos.sort((a,b)=>String(b.publishedAt || b.createdAt).localeCompare(String(a.publishedAt || a.createdAt)));
    const owner = value.channelId ? await store.get('channel',value.channelId) : null;
    const saved = req.svpAccount && !isOwner ? Boolean(await store.get('saved-playlist',key(req.svpAccount,value.id))) : false;
    return {...value,ownerAccountId:isOwner ? value.ownerAccountId : undefined,videoIds:videos.map(item=>item.id),videos,videoCount:videos.length,unavailableCount:isOwner?unavailable:0,totalDuration:videos.reduce((sum,item)=>sum+(Number(item.durationSeconds)||0),0),isOwner,canManage:isOwner,saved,owner:owner?publicIdentity(owner):null,allowEmbedding:value.allowEmbedding!==false};
  }
  async function comments(playlistId) {
    const rows = await store.list('playlist-comment', { parent:playlistId, limit:1000 });
    const result = [];
    for (const row of rows) {
      const channel = await store.get('channel', row.channelId);
      if (!channel || channel.deletedAt || channel.status === 'suspended' || channel.visibility === 'hidden') continue;
      result.push({ ...row, ownerAccountId: undefined, channel: publicIdentity(channel) });
    }
    return result;
  }
  async function watchLater(req) {
    const owner=requireAccount(req),id='watch-later-'+owner;
    let value=await store.get('playlist',id);
    if(!value)value=await store.put('playlist',{id,ownerAccountId:owner,name:'',title:'',watchLater:true,visibility:'private',videoIds:[],allowEmbedding:false});
    return value;
  }
  router.get('/playlists',route(async(req,res)=>{
    if(req.query.watchLater==='1')return res.json({playlist:await expand(await watchLater(req),req)});
    if(req.query.id){
      let value;
      if (req.query.manage==='1') {
        value=await store.get('playlist',req.query.id);
        if (!value?.channelId) throw failure('not_found',404);
        await managedChannel(value.channelId,requireAccount(req),'content');
      } else value=await access('playlist',req.query.id,req);
      if(req.query.embed==='1'&&value.allowEmbedding===false)throw failure('embedding_disabled',403);
      if(req.query.comments==='1')return res.json({comments:await comments(value.id)});
      if(req.query.blocked==='1')return res.json({blocked:await store.list('block',{owner:requireAccount(req),parent:value.id,limit:1000})});
      return res.json({playlist:await expand(value,req)});
    }
    if(req.query.saved==='1'){
      const owner=requireAccount(req),playlists=[];
      for(const entry of await store.list('saved-playlist',{owner,limit:1000})){try{playlists.push(await expand(await access('playlist',entry.playlistId,req),req));}catch(error){if(!error.status)throw error;}}
      return res.json({playlists});
    }
    const values=(await store.list('playlist',{owner:req.query.mine==='1'?requireAccount(req):undefined,parent:req.query.channel||undefined,query:req.query.q,limit:1000})).filter(value=>!value.watchLater),playlists=[];
    for(const value of values){try{ if(req.query.mine!=='1'&&value.visibility!=='public')continue; playlists.push(await expand(await access('playlist',value.id,req),req)); }catch(error){if(!error.status)throw error;}}
    // Which of these playlists already hold a video (for the Save dialog)
    if(req.query.contains){for(const playlist of playlists)playlist.containsVideo=(await store.get('playlist',playlist.id))?.videoIds?.includes(String(req.query.contains))||false;}
    res.json({playlists});
  }));
  router.post('/playlists',route(async(req,res)=>{
    const owner=requireAccount(req),body=req.body||{};
    if(body.action==='create'||body.action==='copy'){
      const original=body.action==='copy'?await access('playlist',body.id,req):null;
      const channel = body.channelId ? await managedChannel(body.channelId, owner, 'content') : null;
      const title=text(body.title||body.name||original?.title,200);if(!title)throw failure('title_required');
      const visibility=body.visibility||'public';if(!['public','unlisted','private','followers_only'].includes(visibility))throw failure('invalid_visibility');
      let videoIds = original?.videoIds || [];
      if (!original && body.videoIds !== undefined) {
        if (!Array.isArray(body.videoIds) || body.videoIds.some(id => typeof id !== 'string' || !id)) throw failure('invalid_video', 422);
        videoIds = [...new Set(body.videoIds)];
        for (const id of videoIds) await access('video', id, req);
      }
      const playlist={id:await store.nextId('playlist'),ownerAccountId:channel?.ownerAccountId||owner,channelId:body.channelId||'',name:title,title,description:text(body.description||original?.description),visibility,videoIds,allowEmbedding:body.allowEmbedding!==false,commentsEnabled:body.commentsEnabled!==false,thumbnail:body.thumbnail ? await profileImage(body.thumbnail,true) : null};
      await store.put('playlist',playlist);return res.status(201).json({playlist:await expand(playlist,req)});
    }
    if(body.action==='save'||body.action==='unsave'){
      const playlist=await access('playlist',body.id,req);
      if(playlist.visibility!=='public'||playlist.ownerAccountId===owner)throw failure('invalid_action');
      if(body.action==='save')await store.put('saved-playlist',{id:key(owner,playlist.id),ownerAccountId:owner,playlistId:playlist.id},{owner,parent:playlist.id});
      else await store.remove('saved-playlist',key(owner,playlist.id));
      return res.json({saved:body.action==='save'});
    }
    if(body.action==='unblock-commenter'){await store.remove('block',key(owner,body.blockedChannelId));return res.json({blocked:await store.list('block',{owner,parent:body.id,limit:1000})});}
    if(body.action==='comment'||body.action==='comment-update'){
      const playlist=await access('playlist',body.id,req);
      if(!playlist.commentsEnabled)throw failure('comments_disabled',403);
      const channel=await managedChannel(body.channelId,owner,'publish');
      if(await store.get('block',key(playlist.ownerAccountId,channel.id)))throw failure('blocked',403);
      if(body.action==='comment') {if(!text(body.content))throw failure('content_required');await store.put('playlist-comment',{id:randomUUID(),ownerAccountId:owner,playlistId:playlist.id,content:text(body.content),channelId:channel.id,channel:publicIdentity(channel),parentId:body.parentId||null},{owner,parent:playlist.id});}
      else {
        const [[entry]]=await store.db.execute("SELECT parent_id FROM munetios_svp_records WHERE kind='playlist-comment' AND id=?",[body.commentId]);
        if (!entry || entry.parent_id !== String(playlist.id)) throw failure('not_found',404);
        const comment=await store.get('playlist-comment',body.commentId);if(!comment)throw failure('not_found',404);
        if(comment.ownerAccountId!==owner&&playlist.ownerAccountId!==owner)throw failure('forbidden',403);
        if(body.commentAction==='delete')await store.remove('playlist-comment',comment.id);
        else await store.change('playlist-comment',comment.id,value=>{if(body.content!==undefined){if(value.ownerAccountId!==owner)throw failure('forbidden',403);value.content=text(body.content);value.edited=true;}else{if(playlist.ownerAccountId!==owner)throw failure('forbidden',403);if(body.commentAction==='pin')value.pinned=!value.pinned;if(body.commentAction==='heart')value.hearted=!value.hearted;}});
      }
      return res.json({comments:await comments(playlist.id)});
    }
    let value=body.action==='watch-later'?await watchLater(req):await store.get('playlist',body.action==='add-all'?body.targetId:body.id);
    if (!value) throw failure('not_found',404);
    if (value.channelId) await managedChannel(value.channelId, owner, body.action === 'delete' ? 'remove' : 'content');
    else if (value.ownerAccountId !== owner) throw failure('forbidden',403);
    if(body.action==='delete'){if(value.watchLater)throw failure('invalid_action');await store.remove('playlist',value.id);await store.db.execute("DELETE FROM munetios_svp_records WHERE kind='saved-playlist' AND parent_id=?",[String(value.id)]);return res.json({deleted:true});}
    if(body.action==='remove-watched'){
      const history=new Set((await store.list('history',{owner,limit:1000})).map(item=>String(item.videoId)));
      const progress=await store.list('progress',{owner,limit:1000});
      for(const item of progress){const v=await store.get('video',item.videoId);if(v&&item.positionSeconds>=(Number(v.durationSeconds)||Infinity)*0.9)history.add(String(item.videoId));}
      value=await store.change('playlist',value.id,playlist=>{playlist.videoIds=(playlist.videoIds||[]).filter(id=>!history.has(String(id)));});
      return res.json({playlist:await expand(value,req)});
    }
    const ids=body.action==='add-all'?(await access('playlist',body.id,req)).videoIds:body.videoIds||[body.videoId].filter(Boolean);
    if(['add','add-all','watch-later'].includes(body.action))for(const id of ids)await video(id,req);
    const thumbnail = body.action === 'update' && body.thumbnail !== undefined ? await profileImage(body.thumbnail,true) : undefined;
    value=await store.change('playlist',value.id,async (playlist,connection)=>{
      if (playlist.channelId) await managedChannel(playlist.channelId,owner,'content',connection);
      playlist.videoIds||=[];
      if(['add','add-all','watch-later'].includes(body.action)){if(body.remove)playlist.videoIds=playlist.videoIds.filter(id=>id!==body.videoId);else playlist.videoIds=[...new Set([...playlist.videoIds,...ids.map(String)])];}
      else if(body.action==='remove')playlist.videoIds=playlist.videoIds.filter(id=>id!==String(body.videoId));
      else if(body.action==='update'){
        if (thumbnail !== undefined) playlist.thumbnail=thumbnail;
        if (body.sort !== undefined && !['manual','title','newest','popular'].includes(body.sort)) throw failure('invalid_sort');
        if (body.sort !== undefined) playlist.sort=body.sort;
        for(const field of ['name','title','description'])if(body[field]!==undefined)playlist[field]=text(body[field]);
        if(body.visibility!==undefined){if(!['public','unlisted','private','followers_only'].includes(body.visibility))throw failure('invalid_visibility');playlist.visibility=body.visibility;}
        for(const field of ['allowEmbedding','commentsEnabled'])if(typeof body[field]==='boolean')playlist[field]=body[field];
        if(body.videoIds){if(!Array.isArray(body.videoIds)||new Set(body.videoIds).size!==body.videoIds.length||body.videoIds.some(id=>!playlist.videoIds.includes(id))||body.videoIds.length!==playlist.videoIds.length)throw failure('invalid_order');playlist.videoIds=body.videoIds;}
      }else throw failure('invalid_action');
    });res.json({playlist:await expand(value,req)});
  }));
}
module.exports={installPlaylists};
