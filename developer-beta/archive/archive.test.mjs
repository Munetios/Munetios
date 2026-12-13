import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resolve,serve} from './worker.mjs'
import history from './history.json' with {type:'json'}
const base = 'https://archive.munetios.com/munetios-'
const request = (suffix,init) => new Request(base+suffix,init)
const fixture = body => async () => new Response(body)

test('every Search commit has a stable direct link',async ()=>{
  const list=await (await serve(request('search/versions.json'))).json()
  assert.equal(list.length,history['Munetios-Search'].length)
  for (const row of list) assert.equal(resolve('search',row.sha).sha,row.sha)
  assert.equal(resolve('search','700dca0').sha.slice(0,7),'700dca0')
})
test('Eastern day boundary, mainline and migration gap',()=>{
  assert.equal(resolve('search','2026-03-20').commitDay,'2026-03-20')
  assert.ok(resolve('search','2026-03-19').commitDay<'2026-03-20')
  for(const app of ['omniwrite','photos','calendar']) {
    assert.notEqual(resolve(app,'2026-11-19').repo,'Munetios')
    assert.equal(resolve(app,'2026-11-20'),null)
    assert.equal(resolve(app,'2026-12-12').repo,'Munetios')
  }
  assert.equal(resolve('drive','2026-01-01'),null)
})
test('versioned launcher, API, shared paths, pinned CDN and Google Fonts',async ()=>{
  const html='<head><link href="https://api.munetios.com/beautiful-css/beautiful.css"><link href="https://fonts.googleapis.com/css2"><script src="https://cdn.tailwindcss.com"></script></head><iframe src="https://www.munetios.com/apps/"></iframe><script src="../shared/a.js"></script>'
  const r=await serve(request('omniwrite/v/2026-12-12/'),fixture(html))
  const s=await r.text()
  for(const part of ['/munetios-api/v/2026-12-12/beautiful-css/beautiful.css','https://fonts.googleapis.com/css2','https://cdn.tailwindcss.com/3.4.17','/munetios-search/v/2026-12-12/apps/','/munetios-omniwrite/v/2026-12-12/shared/a.js']) assert.ok(s.includes(part),part)
  assert.match(r.headers.get('content-security-policy'),/form-action 'none'/)
})
test('beautiful.css uses the requested date even on the same API commit',async ()=>{
  for(const [date,val] of [['2026-03-19',0],['2026-03-20',1]]) {
    const r=await serve(request('api/v/'+date+'/beautiful-css/beautiful.css'),fixture('*{font-feature-settings:"liga" 0}'))
    const css=await r.text()
    assert.ok(css.includes('"ss01" '+val))
    assert.equal(css.includes('* { font-feature-settings: "ss01" 1 !important; }'),val===1)
  }
})
test('only read-only pinned source requests, no cookies or live fallback',async ()=>{
  let calls=0
  const load=async(url,init)=>{
    calls++
    assert.match(url,/^https:\/\/raw\.githubusercontent\.com\/Munetios\/Munetios\/[a-f0-9]{40}\/shared\/app-links\.js$/)
    assert.deepEqual(Object.keys(init.headers),['User-Agent'])
    assert.equal(init.redirect,'manual')
    return new Response(null,{status:404})
  }
  const r=await serve(request('photos/v/2026-12-12/shared/app-links.js',{headers:{cookie:'test=1'}}),load)
  assert.equal(r.status,404)
  for(const path of ['unknown/v/2026-01-01/','search/v/2026-02-30/','search/v/main/','api/v/2026-03-19/.env','search/v/2026-01-01/sw.js','photos/v/2026-12-12/api/auth/session','search/v/2026-01-01/%2e%2e%2fserver.js'])
    assert.ok((await serve(request(path),load)).status>=400)
  assert.equal((await serve(request('photos/v/2026-12-12/',{method:'POST'}),load)).status,405)
  assert.equal(calls,1)
})
test('query shortcut preserves other options', async ()=>{
  const r=await serve(request('search?v=2026-03-20&lang=en'))
  assert.equal(r.headers.get('location'),base+'search/v/2026-03-20/?lang=en')
})
test('clean pages and directory links stay on the requested commit',async()=>{
  const route='search/v/2026-12-12/'
  const sha=resolve('search','2026-12-12').sha
  const paths=[]
  const load=async url=>{
    assert.ok(url.includes('/'+sha+'/'))
    const path=url.split('/'+sha+'/')[1]
    paths.push(path)
    return ['manage-data.html','doodles.html','timeline/2025/advanced.html','search/2.1.html','apps/index.html'].includes(path)
      ? new Response('<head></head>') : new Response(null,{status:404})
  }
  for(const file of ['manage-data','doodles','timeline/2025/advanced','search/2.1','apps/']) {
    const r=await serve(request(route+file),load)
    assert.equal(r.status,200)
    assert.equal(r.headers.get('content-security-policy').includes('allow-downloads'),file==='manage-data')
  }
  assert.equal((await serve(request(route+'apps?x=1'),load)).headers.get('location'),base+route+'apps/?x=1')
  assert.equal((await serve(request(route+'doodles/?x=1'),load)).headers.get('location'),base+route+'doodles.html?x=1')
  assert.equal((await serve(request(route+'absent/'),load)).status,404)
  assert.ok(paths.includes('doodles/index.html'))
})
test('Accounts stays on its dedicated history and AI embeds the matching account date',async()=>{
  assert.equal(resolve('accounts','2026-02-01'),null)
  assert.equal(resolve('accounts','2026-04-01').repo,'Accounts')
  assert.equal(resolve('accounts','2026-12-12').repo,'Accounts')
  assert.equal(resolve('accounts','2026-12-12').folder,null)
  assert.equal(resolve('accounts',resolve('omniwrite','2026-12-12').sha),null)
  const accountLink=await serve(request('omniwrite/v/2026-12-12/account/index.html'))
  assert.equal(accountLink.headers.get('location'),base+'accounts/v/2026-12-12/index.html')
  const ai=await serve(request('ai/v/2026-12-12/'),fixture('<head></head><iframe src="https://accounts.munetios.com/#/manage"></iframe>'))
  assert.ok((await ai.text()).includes('src="/munetios-accounts/v/2026-12-12/#/manage"'))
})
