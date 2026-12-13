const {default:worker}=await import(process.env.ARCHIVE_MODULE || './worker.mjs')
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const server=createServer(async(req,res)=>{
  const result=await worker.fetch(new Request(origin+req.url,{headers:req.headers}))
  if(result.status>=400 && !req.url.includes('/api/')) console.log(result.status,req.url.slice(0,110))
  res.writeHead(result.status,Object.fromEntries(result.headers))
  res.end(Buffer.from(await result.arrayBuffer()))
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const origin=process.env.ARCHIVE_ORIGIN || 'http://127.0.0.1:'+server.address().port
const browser=await chromium.launch({channel:'chrome',headless:true,
  args:process.env.ARCHIVE_EDGE ? ['--host-resolver-rules=MAP archive.munetios.com '+process.env.ARCHIVE_EDGE] : []})
const context=await browser.newContext()
await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
const matrix = process.argv.length>2 ? process.argv.slice(2) :
  ['search/v/2026-03-19/','search/v/2026-03-20/','search/v/2026-12-12/',
   'omniwrite/v/2026-12-12/','calendar/v/2026-11-19/','calendar/v/2026-12-12/','photos/v/2026-12-12/']
try {
  for(const name of matrix) {
    const page=await context.newPage()
    page.on('pageerror',err=>console.log(name,err.message.slice(0,130)))
    const response=await page.goto(origin+'/munetios-'+name,{waitUntil:'domcontentloaded',timeout:30000})
    assert.equal(response.status(),200)
    await page.waitForTimeout(1100)
    const [title,content,features,previous]=await page.evaluate(()=>{
      const previous = localStorage.getItem('archive-test')
      localStorage.setItem('archive-test','written')
      return [document.title,document.body.innerText.slice(0,35),getComputedStyle(document.body).fontFeatureSettings,previous]
    })
    console.log(name,title,content.replaceAll('\n',' '),features)
    assert.equal(previous,null)
    const date=name.split('/')[2]
    const wrongLinks=await page.evaluate(day=>{
      const holder=document.createElement('div')
      holder.hidden=true
      for (const href of ['https://calendar.munetios.com/?view=day#today','https://archive.munetios.com/munetios-photos/v/latest/','https://www.munetios.com/?v=latest','https://example.org/']) {
        const a=document.createElement('a')
        a.href=href
        holder.append(a)
      }
      document.body.append(holder)
      return new Promise(resolve=>setTimeout(()=>{
        const bad=[...document.querySelectorAll('a[href],area[href]')].map(a=>new URL(a.getAttribute('href'),location.href)).filter(u=>u.origin!==location.origin || !u.pathname.includes('/v/'+day+'/')).map(u=>u.href)
        if(holder.querySelectorAll('a[href]').length!==3) bad.push('dynamic link count')
        holder.remove()
        resolve(bad)
      },30))
    },date)
    assert.deepEqual(wrongLinks,[])
    assert.ok(content.trim().length>0)
    if (name.includes('search/v/2026-03-19')) assert.match(features,/"ss01" 0/)
    if (name.includes('search/v/2026-03-20')) assert.match(features,/"ss01"(?: 1)?(?:,|$)/)
    if (name.startsWith('search/')) {
      const shortcuts=page.locator('#shortcutsList img, .add-shortcut-btn img, .shortcut img')
      if (await shortcuts.count()) {
        await page.waitForFunction(()=>[...document.querySelectorAll('#shortcutsList img, .add-shortcut-btn img, .shortcut img')].every(img=>img.complete),null,{timeout:7000})
        const broken=await shortcuts.evaluateAll(images=>images.filter(i=>!i.naturalWidth).map(i=>i.src))
        console.log('shortcuts',await shortcuts.count(),'broken',broken)
        assert.deepEqual(broken,[])
      }
      await page.locator('#appsBtn, #apps-icon').first().click({timeout:4000})
      await page.waitForTimeout(700)
      console.log('launcher',page.frames().slice(1).map(f=>f.url()))
      const launcher=page.frames().find(frame=>frame.url().includes('/apps/'))
      assert.ok(launcher?.url().includes(name))
      await launcher.waitForSelector('body',{timeout:5000})
      console.log('launcher content',await launcher.evaluate(()=>document.body.innerText.trim().slice(0,50)))
      await page.evaluate(()=>document.body.click())
      await page.locator('#settingsBtn, #customizeBtn').first().evaluate(el=>el.click())
      await page.waitForTimeout(350)
      assert.ok(await page.locator('#settingsModal, #saveCustomizeBtn').isVisible(),'Settings opened')
      for (const frame of [page.mainFrame(),launcher]) {
        const wrong=await frame.evaluate(date=>[...document.querySelectorAll('a[href],area[href]')].map(a=>new URL(a.getAttribute('href'),location.href)).filter(u=>u.origin!==location.origin || !u.pathname.includes('/v/'+date+'/')).map(u=>u.href),name.split('/')[2])
        assert.deepEqual(wrong,[])
      }
      const write=launcher.locator('a[href*="/munetios-omniwrite/"]').first()
      if (await write.count()) {
        const target = await write.getAttribute('href')
        console.log('launcher link',target)
        assert.ok(target.includes(name.split('/')[2]))
        await Promise.all([page.waitForURL('**/munetios-omniwrite/v/**',{timeout:12000,waitUntil:'commit'}),write.evaluate(link=>link.click())])
      }
    }
    await page.close()
  }
} finally {
  await browser.close()
  server.close()
}
