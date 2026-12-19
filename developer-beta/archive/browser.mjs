// Runs before any archived script. Archive storage never uses production bindings.
export const bootstrap = String.raw`function bootstrap(prefix, day, routes, icons) {
  const scope = prefix + ':'
  for (const name of ['localStorage','sessionStorage']) {
    const storage = window[name]
    const keys = () => Object.keys(storage).filter(key=>key.startsWith(scope)).map(key=>key.slice(scope.length))
    const view = {
      getItem: key => storage.getItem(scope+key),
      setItem: (key,value) => storage.setItem(scope+key,value),
      removeItem: key => storage.removeItem(scope+key),
      clear: () => keys().forEach(key=>storage.removeItem(scope+key)),
      key: index => keys()[index] ?? null,
      get length() { return keys().length }
    }
    Object.defineProperty(window,name,{value:new Proxy(view,{
      get: (obj,key) => typeof key !== 'string' || key in obj ? obj[key] : obj.getItem(key) ?? undefined,
      set: (obj,key,value) => { obj.setItem(key,value); return true },
      deleteProperty: (obj,key) => { obj.removeItem(key); return true },
      ownKeys: keys,
      has: (obj,key) => key in obj || keys().includes(key),
      getOwnPropertyDescriptor: (obj,key) => keys().includes(key) ?
        {configurable:true,enumerable:true,writable:true,value:obj.getItem(key)} : undefined
    })})
  }
  for (const key of ['open','deleteDatabase']) {
    const original = indexedDB[key].bind(indexedDB)
    indexedDB[key] = (name,...args) => original(scope+name,...args)
  }
  if (indexedDB.databases) {
    const list = indexedDB.databases.bind(indexedDB)
    indexedDB.databases = async () => (await list()).filter(x=>x.name.startsWith(scope))
      .map(x=>({...x,name:x.name.slice(scope.length)}))
  }
  if (window.BroadcastChannel) window.BroadcastChannel = class extends BroadcastChannel {
    constructor(name) { super(scope+name) }
  }
  Object.defineProperty(document,'cookie',{get:()=>'',set:()=>{}})
  function disableCredentials(root) {
    const selector='input[type="password"],input[autocomplete="one-time-code"],input[name="apiKey" i],input[id*="apikey" i]'
    if (root.matches?.(selector)) root.disabled=true
    root.querySelectorAll?.(selector).forEach(field=>{field.disabled=true})
  }
  const Clock = Date
  const offset = new Clock(day+'T12:00:00').getTime()-Clock.now()
  window.Date = new Proxy(Clock,{
    construct: (target,args) => args.length ? new Clock(...args) : new Clock(Clock.now()+offset),
    apply: () => new Clock(Clock.now()+offset).toString(),
    get: (target,key) => key==='now' ? () => Clock.now()+offset : target[key]
  })
  function translate(input) {
    const url = new URL(input,location.href)
    if (!/^https?:$/.test(url.protocol)) return url.href
    if (url.origin===location.origin && /^\/munetios-[\w-]+\/v\//.test(url.pathname)) return url.href
    const base = url.origin===location.origin ? prefix : routes[url.hostname]
    return base ? location.origin+base+url.pathname.slice(1)+url.search+url.hash : url.href
  }
  // Resolve legacy favicon sources before the browser can request a live service.
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src')
  function imageSource(input) {
    try {
      const url = new URL(input,location.href)
      let host
      if (url.pathname==='/s2/favicons' || url.pathname==='/api/favicon') {
        const value = url.searchParams.get('domain_url') || url.searchParams.get('domain')
        if (!value) return input
        host = new URL(value.includes('://') ? value : 'https://'+value).hostname
      } else if (url.pathname==='/favicon.ico') host=url.hostname
      if (host) {
        host=host.replace(/^www\./,'')
        if (host==='chat.openai.com') host='chatgpt.com'
        if (icons.includes(host)) return prefix+'_icons/'+host
        if (host==='maps.munetios.com') return routes[host]+'favicon-32x32-new.png'
        return routes['www.munetios.com']+'favicon-32x32.png'
      }
      return translate(input)
    } catch { return input }
  }
  Object.defineProperty(HTMLImageElement.prototype,'src',{
    ...src,set(value) { src.set.call(this,imageSource(value)) }
  })
  const original = window.fetch.bind(window)
  window.fetch = async (input,options) => {
    const url = new URL(translate(input instanceof Request ? input.url : input))
    const method = options?.method || input?.method || 'GET'
    if (url.origin!==location.origin || !['GET','HEAD'].includes(method.toUpperCase())) return new Response(null,{status:403})
    return original(url,{method,credentials:'omit',signal:options?.signal})
  }
  const open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function(method,url,...args) {
    return open.call(this,method,translate(url),...args)
  }
  const pinned = new Map(Object.values(routes).map(base=>[base.split('/')[1],base]))
  function archived(input) {
    if (!input) return null
    try {
      const url = new URL(input,location.href)
      if (!/^https?:$/.test(url.protocol)) return null
      const local = url.origin===location.origin || url.hostname==='archive.munetios.com'
      let base = local ? prefix : routes[url.hostname]
      let path = url.pathname.slice(1)
      if (local) {
        const versioned = /^(munetios-[\w-]+)(?:\/v\/[^/]+)?(?:\/|$)/.exec(path)
        if (versioned) {
          base = pinned.get(versioned[1]) || '/'+versioned[1]+'/v/'+day+'/'
          path = path.slice(versioned[0].length)
        }
      }
      if (!base && /^[a-z0-9-]+\.munetios\.com$/.test(url.hostname)) {
        base = '/munetios-'+url.hostname.split('.')[0]+'/v/'+day+'/'
      }
      if (!base) return null
      if (/^account(?:\/|$)/.test(path) && pinned.has('munetios-accounts')) {
        base=pinned.get('munetios-accounts')
        path=path.replace(/^account\/?/,'')
      }
      const parts=path.split('/')
      const destination=pinned.get('munetios-'+parts[0])
      if (destination && destination!==base && url.hostname==='beta.munetios.com') {
        base=destination
        path=parts.slice(1).join('/')
      }
      if (/^(latest|\d{4}-\d\d-\d\d|[a-f0-9]{7,40})$/i.test(url.searchParams.get('v')||'')) url.searchParams.delete('v')
      return location.origin+base+path+url.search+url.hash
    } catch { return null }
  }
  function updateLink(link) {
    if (link.hasAttribute('download') && link.href.startsWith('blob:'+location.origin+'/')) return link.href
    const href = archived(link.getAttribute('href') || location.href)
    if (!href) {
      link.removeAttribute('href')
      link.setAttribute('aria-disabled','true')
      return null
    }
    if (link.href!==href && link.getAttribute('href')!==href) link.setAttribute('href',href)
    if (link.target==='_blank') link.target='_top'
    return href
  }
  // Some apps prepare links inside detached templates before displaying a menu.
  function pinTemplates() {
    for (const template of document.querySelectorAll('template')) {
      template.content.querySelectorAll('a[href],area[href]').forEach(updateLink)
    }
  }
  document.addEventListener('DOMContentLoaded',pinTemplates)
  window.addEventListener('load',pinTemplates)
  for (const type of [HTMLAnchorElement,HTMLAreaElement]) {
    const descriptor=Object.getOwnPropertyDescriptor(type.prototype,'href')
    if (!descriptor?.set) continue
    Object.defineProperty(type.prototype,'href',{...descriptor,set(value){
      const pinnedHref=archived(String(value))
      descriptor.set.call(this,pinnedHref || value)
    }})
  }
  new MutationObserver(records=>{
    for (const record of records) {
      if (record.type==='attributes') {
        if (record.target.matches('a[href],area[href]')) updateLink(record.target)
      }
      else for (const node of record.addedNodes) {
        disableCredentials(node)
        if (node.matches?.('a[href],area[href]')) updateLink(node)
        node.querySelectorAll?.('a[href],area[href]').forEach(updateLink)
      }
    }
  }).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['href']})
  if (window===top) addEventListener('message',event=>{
    if (event.origin!==location.origin || typeof event.data?.archiveNavigate!=='string') return
    const href=archived(event.data.archiveNavigate)
    if (href) location.assign(href)
  })
  function navigate(href) {
    if (top===window) location.assign(href)
    else top.postMessage({archiveNavigate:href},location.origin)
  }
  window.open = input=>{
    const href=archived(input)
    if (href) navigate(href)
    return null
  }
  window.navigation?.addEventListener('navigate',event=>{
    if (event.downloadRequest!=null && event.destination.url.startsWith('blob:'+location.origin+'/')) return
    if (!event.cancelable || event.hashChange || event.navigationType==='traverse' || event.navigationType==='reload') return
    const href=archived(event.destination.url)
    if (href!==event.destination.url) {
      event.preventDefault()
      if (href) queueMicrotask(()=>navigate(href))
    }
  })
  document.addEventListener('click',event=>{
    const link = event.target.closest?.('a[href],area[href]')
    if (!link) return
    const href = updateLink(link)
    if (!href) event.preventDefault()
    else if (window!==top && ['_top','_parent'].includes(link.target)) {
      event.preventDefault()
      navigate(href)
    }
  },true)
  document.addEventListener('submit',event=>event.preventDefault(),true)
}`
