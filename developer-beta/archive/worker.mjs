import icons from './icons.json' with { type: 'json' }
import history from './history.json' with { type: 'json' }
import { apps, hosts, migration } from './registry.mjs'
import { bootstrap } from './browser.mjs'

const types = {
  html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',json:'application/json',
  webmanifest:'application/manifest+json',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',
  gif:'image/gif',svg:'image/svg+xml',ico:'image/x-icon',webp:'image/webp',avif:'image/avif',
  woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',otf:'font/otf',mp3:'audio/mpeg',
  wav:'audio/wav',ogg:'audio/ogg',mp4:'video/mp4',webm:'video/webm',wasm:'application/wasm'
}
const suitePaths = new Set([...Object.values(apps).map(a=>a[1]).filter(Boolean),'fonts','shared','munetios-ui','account','signin','youtube','tone.js','munetios-logo.png','munetios-logo-icon.png'])
const cdns = 'https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://cdn.tailwindcss.com'
const policy = [
  "default-src 'none'", "base-uri 'self'", "form-action 'none'", "frame-ancestors 'self'",
  "script-src 'self' 'unsafe-inline' "+cdns,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com "+cdns,
  "img-src 'self' data: blob:", "media-src 'self' blob: data:",
  "font-src 'self' data: https://fonts.gstatic.com "+cdns,
  "connect-src 'self'", "worker-src blob:", "frame-src 'self'",
  "sandbox allow-scripts allow-same-origin allow-modals"
].join('; ')
const error = (status,message) => new Response(message,{status,headers:{'Cache-Control':'no-store'}})
const pathFor = (app,version) => '/munetios-'+app+'/v/'+version+'/'

export function resolve(app,version) {
  if (!Object.hasOwn(apps,app)) return null
  const [pages,folder] = apps[app]
  const date = /^\d{4}-\d\d-\d\d$/.test(version)
  if (date && (isNaN(Date.parse(version)) || new Date(version).toISOString().slice(0,10)!==version)) return null
  if (!date && !/^[a-f0-9]{7,40}$/.test(version)) return null
  const matches = []
  for (const repo of [pages,folder && 'Munetios'].filter(Boolean)) {
    if (date && repo !== (folder && version>=migration ? 'Munetios' : pages)) continue
    for (const [day,sha,,main] of history[repo]) {
      if (date ? (!main || day>version) : !sha.startsWith(version)) continue
      if (repo==='Munetios' && day<migration) continue
      matches.push({repo,sha,day:date ? version : day,commitDay:day,folder:repo==='Munetios'?folder:null})
      if (date) break
    }
  }
  return matches.length===1 ? matches[0] : null
}

function rewrite(text,app,version,snapshot,file) {
  const prefix = pathFor(app,version)
  const routes = Object.fromEntries([...hosts].map(([host,key])=>[host,key===app?prefix:pathFor(key,snapshot.day)]))
  // Only rewrite resource literals. Keep host comparisons and regular expressions intact.
  text = text.replace(/(https?:)?\/\/([\w.-]+\.munetios\.com|munetios\.com)\/(?=[^/\s])/gi,
    (match,scheme,host)=>routes[host.toLowerCase()] || match)
    .replace(/https:\/\/cdn\.tailwindcss\.com\/?(?=["'\s<>])/g,'https://cdn.tailwindcss.com/3.4.17')
    .replace(/https:\/\/unpkg\.com\/tone@14\//g,'https://unpkg.com/tone@14.8.49/')
    .replace(/\/npm\/tesseract\.js@5\//g,'/npm/tesseract.js@5.1.1/')
    .replace(/(\b(?:src|href|poster|action|srcset)\s*=\s*["']|url\(\s*["']?)\/(?!\/|munetios-[\w-]+\/v\/)/gi,'$1'+prefix)
    .replace(/(["'])\/(?!munetios-[\w-]+\/v\/)(?=(?:[\w.-]+\/)*[\w.-]+\.(?:css|js|png|svg|webp|html|woff2?|ttf|json|mp3)\b)/gi,'$1'+prefix)

  text = text.replace(/(\bhref\s*=\s*["'])https?:\/\/([\w.-]+\.munetios\.com|munetios\.com)\/?(?=["'?#])/gi,
    (match,attr,host)=>routes[host.toLowerCase()] ? attr+routes[host.toLowerCase()] : match)
  if (snapshot.folder) {
    text = text.replace(/(["'(])(?:\.\.\/)+(?=(?:shared|fonts|munetios-ui|account|signin|youtube|omniwrite)\/)/g,'$1'+prefix)
  }
  if (file==='beautiful-css/beautiful.css' && app==='api') {
    const value = snapshot.day >= '2026-03-20' ? 1 : 0
    text = text.replace(/(["']ss01["'])\s*(?:on|off|[01])?/gi,'$1 '+value)
    text += '\n* { font-feature-settings: "ss01" '+value+(value?' !important':'')+'; }\n'
  }
  if (!file.endsWith('.html')) return text
  text = text.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?(?:content-security-policy|refresh|x-frame-options)[^>]*>/gi,'')
    .replace(/<base\b[^>]*>/gi,'')
    .replace(/<link\b[^>]*rel=["'](?:manifest|preconnect|dns-prefetch)["'][^>]*>/gi,'')
  const init = '<script>('+bootstrap+')('+JSON.stringify(prefix)+','+JSON.stringify(snapshot.day)+','+JSON.stringify(routes)+','+JSON.stringify(Object.keys(icons))+')</script>'
  return /<head\b[^>]*>/i.test(text) ? text.replace(/<head\b[^>]*>/i,tag=>tag+init) : init+text
}

export async function serve(request,load=fetch) {
  if (!['GET','HEAD'].includes(request.method) || request.headers.has('Service-Worker')) return error(405,'Read only')
  const url = new URL(request.url)
  if (url.pathname==='/') return Response.redirect(new URL('/munetios-search/v/latest/',url).href,302)
  const catalog = /^\/munetios-([\w-]+)\/versions\.json$/.exec(url.pathname)
  if (catalog && Object.hasOwn(apps,catalog[1])) {
    const [pages,folder] = apps[catalog[1]]
    const commits = [pages,folder && 'Munetios'].filter(Boolean).flatMap(repo=>
      history[repo].filter(([day])=>repo!=='Munetios'||day>=migration)
        .map(([day,sha,time,main])=>({repo,day,sha,time,main:!!main,url:pathFor(catalog[1],sha)})))
    return Response.json(commits.sort((a,b)=>b.time-a.time))
  }
  const match = /^\/munetios-([\w-]+)(?:\/v\/([^/]+))?(\/.*)?$/i.exec(url.pathname)
  if (!match) return error(404,'Use /munetios-search/v/YYYY-MM-DD/')
  const app = match[1].toLowerCase()
  const version = (match[2] || url.searchParams.get('v') || '').toLowerCase()
  if (version==='latest' && Object.hasOwn(apps,app)) {
    const [repo,folder] = apps[app]
    const latest = history[folder?'Munetios':repo].find(row=>row[3])
    url.pathname = pathFor(app,latest[0])+(match[3]||'/').slice(1)
    url.searchParams.delete('v')
    return Response.redirect(url.href,302)
  }
  if (app==='account') {
    url.pathname='/munetios-accounts'+url.pathname.slice('/munetios-account'.length)
    return Response.redirect(url.href,302)
  }
  const snapshot = resolve(app,version)
  if (!snapshot) return error(404,'No archived commit for this app and version')
  let path
  try { path = decodeURIComponent((match[3]||'/').slice(1)) }
  catch { return error(400,'Invalid file') }
  if (/[\\%?#:\x00-\x1f]|(?:^|\/)\.|\/\/|(?:^|\/)(?:node_modules|api|functions|scripts-server|[^/]*-server|private|_worker|sw\.js|service-worker\.js|server\.js|package(?:-lock)?\.json)(?:\/|$)/i.test(path)) return error(404,'Unavailable file')
  const redirectTo = relative => {
    if (!match[2]) url.searchParams.delete('v')
    url.pathname = pathFor(app,version)+relative
    return Response.redirect(url.href,302)
  }
  if (!match[2] || !match[3]) return redirectTo(path)
  // Shared account-menu CSS and scripts belong to the host app. Account pages have their own history.
  if ((snapshot.folder || app==='accounts') && /^account(?:\/|$)/.test(path) && !/\.(?:css|m?js|json|png|svg|webp|woff2?|ttf)$/i.test(path)) {
    const target=app==='accounts' ? version : snapshot.day
    url.pathname=pathFor('accounts',target)+path.replace(/^account\/?/,'')
    return Response.redirect(url.href,302)
  }
  const requested = path
  const cleanPage = path && !path.endsWith('/') && (!path.split('/').pop().includes('.') || /\/\d+\.\d+$/.test(path))
  if (cleanPage) path+='.html'
  else if (!path || path.endsWith('/')) path+='index.html'
  if (path.startsWith('_icons/')) {
    const key = path.slice(7)
    if (!Object.hasOwn(icons,key)) return error(404,'Unavailable icon')
    const bytes = Uint8Array.from(atob(icons[key]),c=>c.charCodeAt(0))
    return new Response(request.method==='HEAD'?null:bytes,{headers:{
      'Content-Type':'image/png','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'
    }})
  }
  const ext = path.split('.').pop().toLowerCase()
  if (!Object.hasOwn(types,ext)) return error(404,'Unavailable file')
  const {folder,repo,sha,day,commitDay} = snapshot
  if (folder && !suitePaths.has(path.split('/')[0])) path=folder+'/'+path
  const upstream = file => 'https://raw.githubusercontent.com/Munetios/'+repo+'/'+sha+'/'+file.split('/').map(encodeURIComponent).join('/')
  let res
  try {
    const read = file => load(upstream(file),{redirect:'manual',headers:{'User-Agent':'Munetios-Archive/1.0'},cf:{cacheTtlByStatus:{'200-299':86400,'404':300}}})
    res = await read(path)
    if (res.status===404 && cleanPage) return redirectTo(requested+'/')
    // A directory URL must keep its slash for relative assets. Flat pages need the parent as their base.
    if (res.status===404 && requested.endsWith('/') && !requested.endsWith('//')) {
      const flat=path.slice(0,-'/index.html'.length)+'.html'
      const alternative=await read(flat)
      if (alternative.ok) return redirectTo(requested.slice(0,-1)+'.html')
      res=alternative
    }
  } catch (err) {
    console.error('Archive fetch failed',repo,err.message)
    return error(502,'Archive connection failed')
  }
  if (!res.ok && res.status!==404) console.warn('Archive upstream status',repo,res.status)
  if (!res.ok) return res.status===404 ? error(404,'No archived file at this commit') : error(502,'Archive source unavailable')
  const headers = {
    'Content-Type':types[ext]+(['html','css','js','mjs','json'].includes(ext)?'; charset=utf-8':''),
    'Cache-Control':ext==='html'?'no-cache':'public, max-age=3600',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy':app==='search' && path==='manage-data.html' ? policy+' allow-downloads' : policy,
    'X-Archive-Commit':sha,'X-Archive-Repository':repo,'X-Archive-Date':day,'X-Archive-Commit-Date':commitDay
  }
  if (request.method==='HEAD') return new Response(null,{headers})
  if (app==='calendar' && !folder && path==='index.html') {
    const page = await res.text()
    if (/location\.href\s*=\s*["']https:\/\/calendar\.munetios\.com\/new/.test(page))
      return Response.redirect(new URL(pathFor(app,version)+'new/'+url.search,url).href,302)
    return new Response(rewrite(page,app,version,snapshot,path),{headers})
  }
  const body = ['html','css','js','mjs'].includes(ext) ? rewrite(await res.text(),app,version,snapshot,path) : res.body
  return new Response(body,{headers})
}
export default { fetch(request) { return serve(request) } }
