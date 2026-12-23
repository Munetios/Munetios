const path = require('node:path');
const fs = require('node:fs/promises');
const { isNotComeOne, isAllowedLanguage, clientLocale } = require('./client-policy');
const root = path.join(__dirname,'..','apps','supervidplayer');
const catalogs = new Map();
const localeNames = ['en_US','en_GB','es_US','es_419','es_ES','pt_BR','pt_PT','fr_FR','de_DE','it_IT','funnyJoke'];
function localeFor(value='') {
  const code=String(value).replace(/-/g,'_');if(localeNames.includes(code))return code;
  return {en:'en_US',es:'es_US',pt:'pt_BR',fr:'fr_FR',de:'de_DE',it:'it_IT'}[code.split('_')[0]]||'en_US';
}
async function catalog(locale) { if(!catalogs.has(locale))catalogs.set(locale,JSON.parse(await fs.readFile(path.join(root,'languages',locale+'.json'),'utf8')));return catalogs.get(locale); }
function cookie(req, name) {
  return req.get('cookie')?.split(';').map(value => value.trim()).find(value => value.startsWith(name + '='))?.slice(name.length + 1);
}

function installSuperVidPlayerPages(app,{sendPage,resolveAccount,expectedOrigin}) {
  app.get('/apps/supervidplayer/assets/supervidplayer-offline-sw.js',(_req,res)=>res.set({'Service-Worker-Allowed':'/apps/supervidplayer','Cache-Control':'no-cache'}).sendFile(path.join(root,'assets','supervidplayer-offline-sw.js')));
  app.post('/api/supervidplayer/language',(req,res)=>{
    if (req.get('origin') !== expectedOrigin(req)) return res.sendStatus(403);
    const requested=req.body?.language;if(typeof requested!=='string'||requested.length>30)return res.status(400).json({error:'invalid_language'});
    if(isNotComeOne(req)&&!isAllowedLanguage(requested))return res.status(403).json({success:false,error:'languageFailed'});
    if(requested==='auto')res.clearCookie('munetios_locale',{path:'/'});
    else res.cookie('munetios_locale',localeFor(requested).replace('_','-'),{path:'/',sameSite:'lax',secure:req.secure,maxAge:31536000000});
    res.json({success:true,language:requested==='auto'?'auto':localeFor(requested).replace('_','-')});
  });
  app.get(['/apps/supervidplayer/i18n','/supervidplayer/i18n'],async(req,res,next)=>{
    try {const code=localeFor(clientLocale(req,req.query.locale||cookie(req,'munetios_locale')||cookie(req,'munetios_language')||req.get('accept-language')?.split(',')[0]));const copy=await catalog(code);res.set({'Cache-Control':'no-cache','Vary':'User-Agent, Cookie, Accept-Language'}).json({locale:code.replace('_','-'),direction:'ltr',copy:{...copy,__catalog:code}});}catch(error){next(error);}
  });
  app.get(['/apps/supervidplayer/languages','/supervidplayer/languages'],async(req,res,next)=>{
    try {const languages=await Promise.all(localeNames.filter(locale=>!isNotComeOne(req)||isAllowedLanguage(locale)).map(async locale=>({locale:locale.replace('_','-'),name:(await catalog(locale)).languageName||locale})));res.set({'Cache-Control':'no-store','Vary':'User-Agent'}).json({current:req.query.current||isNotComeOne(req)?localeFor(clientLocale(req,req.query.current||req.query.detected)).replace('_','-'):'auto',detectedName:(await catalog(localeFor(clientLocale(req,req.query.detected)))).languageName,languages});}catch(error){next(error);}
  });
  app.get(/^\/supervidplayer(?:\/.*)?$/, (req,res)=>res.redirect(308,'/apps'+req.originalUrl));
  app.get('/watch',(req,res)=>res.redirect(308,'/apps/supervidplayer/watch'+(req.originalUrl.includes('?')?req.originalUrl.slice(req.originalUrl.indexOf('?')):'')));
  app.get(/^\/apps\/supervidplayer(?:\/.*)?$/,async(req,res,next)=>{
    const suffix=req.path.slice('/apps/supervidplayer'.length);
    if (/^\/(?:assets|components|languages|vendor)(?:\/|$)/.test(suffix) || (path.extname(suffix) && !suffix.startsWith('/@') && suffix !== '/SuperVidPlayer.html')) return next();
    const known=/^(?:\/?|\/SuperVidPlayer\.html|\/(?:search|watch|ai|shorts|explore|clips|liked|help|followers|history|report-history|creators|watch-later|downloads)|\/settings(?:\/(?:appearance|notifications|recommendations))?|\/trending(?:\/(?:top-100|top-shorts|top-channels))?|\/category\/[a-z]+|\/@[^/]+(?:\/[a-z-]+(?:\/[^/]+\/comments)?)?|\/playlists(?:\/[^/]+(?:\/video\/[^/]+)?)?)\/?$/.test(suffix);
    if(!known)res.status(404);
    const cookieOptions = { path: '/apps/supervidplayer', sameSite: 'lax', secure: req.secure };
    try {
      const account = await resolveAccount(req, res);
      res.locals.svpSignedIn = Boolean(account);
      res.locals.svpOwner = account?.id || null;
      if (account) res.cookie('svp_offline_access', '1', cookieOptions);
      else if (cookie(req, 'svp_offline_access')) res.clearCookie('svp_offline_access', cookieOptions);
    } catch {
      res.locals.svpSignedIn = false;
    }
    return sendPage(res,next,'apps/supervidplayer/SuperVidPlayer.html');
  });
}
module.exports={installSuperVidPlayerPages,localeFor};
