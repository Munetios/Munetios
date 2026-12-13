import { execFileSync } from 'node:child_process'
import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apps } from './registry.mjs'

const cache = process.env.ARCHIVE_GIT_DIR || join(tmpdir(),'munetios-history')
mkdirSync(cache,{recursive:true})
const git = (...args) => execFileSync('git',args,{encoding:'utf8'}).trim()
const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'})
const history = {}
for (const repo of new Set(['Munetios',...Object.values(apps).map(a=>a[0]).filter(Boolean)])) {
  const folder = join(cache,repo+'.git')
  const upstream = 'https://github.com/Munetios/'+repo+'.git'
  if (!existsSync(folder)) git('clone','--bare','--filter=blob:none',upstream,folder)
  const run = (...args) => git('-C',folder,...args)
  if (run('remote','get-url','origin').toLowerCase() !== upstream.toLowerCase() ||
      run('rev-parse','--is-shallow-repository') !== 'false') throw Error('Check clone: '+repo)
  const head = process.argv.includes('--offline') ? 'HEAD' : (run('fetch','--quiet','--filter=blob:none','origin','HEAD'),'FETCH_HEAD')
  const main = new Set(run('rev-list','--first-parent',head).split('\n'))
  history[repo] = run('log','--format=%H %ct',head).split('\n').map(line=>{
    const [sha,seconds] = line.split(' ')
    return [date.format(Number(seconds)*1000),sha,Number(seconds),Number(main.has(sha))]
  }).sort((a,b)=>b[2]-a[2])
  console.log(repo,history[repo].length)
}
writeFileSync(new URL('history.json',import.meta.url),JSON.stringify(history)+'\n')
