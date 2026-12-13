import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import worker from './worker.mjs'

export function listen(port=0) {
  const server=createServer(async(req,res)=>{
    try {
      const origin='http://127.0.0.1:'+server.address().port
      if (req.headers.host!==new URL(origin).host || !req.url.startsWith('/') || req.url.startsWith('//')) {
        res.writeHead(400).end()
        return
      }
      const response=await worker.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers}))
      res.writeHead(response.status,Object.fromEntries(response.headers))
      if (response.body) Readable.fromWeb(response.body).pipe(res)
      else res.end()
    } catch {
      res.writeHead(502).end('Failed to read archived file')
    }
  })
  server.listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+'/munetios-search/v/2026-03-20/'))
  return server
}
listen(Number(process.env.ARCHIVE_PORT || 8794))
