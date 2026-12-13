// [Pages repository, Cloudflare directory, public subdomain]
export const apps = {
  search: ['Munetios-Search', null, 'www'],
  api: ['Munetios-API', null, 'api'],
  omniwrite: ['omniwrite', 'omniwrite', 'write'],
  calendar: ['Munetios-Calendar', 'calendar', 'calendar'],
  photos: ['Munetios-Photos', 'photos', 'photos'],
  supanotes: ['Munetios-SupaNotes', 'supanotes', 'notes'],
  tasks: ['Munetios-Tasks', 'tasks', 'tasks'],
  weather: ['Munetios-Weather', 'weather', 'weather'],
  maps: ['Maps', 'maps', 'maps'],
  supervidplayer: ['SuperVidPlayer', null, 'video'],
  blog: ['Munetios-Blog', null, 'blog'],
  calculator: ['Munetios-Calculator', null, 'calculator'],
  notebook: ['Munetios-Notebook', null, 'notebook'],
  accounts: ['Accounts', null, 'accounts'],
  ai: ['Munetios-AI', null, 'ai'],
  games: ['Games-Hub', null, 'games'],
  tetris: ['Munetios-Tetris', null, 'tetris'],
  docs: ['Munetios-Docs', null, 'docs'],
  ...Object.fromEntries(['drive','webfilter','wiki','help','mail','classroom','meals'].map(key => [key,[null,key,key]]))
}
export const migration = '2026-11-20'
export const hosts = new Map(Object.entries(apps).map(([name,[,,host]]) => [host + '.munetios.com',name]))
hosts.set('munetios.com','search')
hosts.set('account.munetios.com','accounts')
