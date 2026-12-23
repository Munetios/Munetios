'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const root = path.resolve(__dirname, '../supervidplayer/games');
const source = 'https://raw.githubusercontent.com/jsnli/steamappidlist/master/data/games_appid.json';
(async () => {
  await fs.mkdir(path.join(root, 'art'), { recursive: true });
  const response = await fetch(source); if (!response.ok) throw new Error('Catalog source unavailable');
  const all = await response.json();
  const priority = [322170, 730, 570, 440, 620, 400, 292030, 960090, 1172470, 252490, 1086940, 1091500, 1245620, 578080, 105600, 413150, 271590, 4000, 70, 220, 550];
  const entries = [...priority.map(id => all.find(game => game.appid === id)).filter(Boolean), ...all.filter(game => !priority.includes(game.appid))];
  const games = []; let next = 0;
  async function worker() {
    while (games.length < 1200 && next < entries.length) {
      const item = entries[next++], id = 'steam-' + item.appid;
      if (!item.name?.trim() || /(?:dedicated server|benchmark|playtest|\bdemo\b|sdk|soundtrack|development kit)/i.test(item.name)) continue;
      const imageSource = 'https://cdn.akamai.steamstatic.com/steam/apps/' + item.appid + '/header.jpg';
      try {
        const icon = path.join(root, 'art', id + '-icon.webp'), banner = path.join(root, 'art', id + '-banner.webp');
        try { await fs.access(icon); await fs.access(banner); }
        catch {
          const image = await fetch(imageSource, { signal: AbortSignal.timeout(15000) }); if (!image.ok) continue;
          const bytes = Buffer.from(await image.arrayBuffer());
          await sharp(bytes).resize(960, 450, { fit: 'cover', withoutEnlargement: true }).webp({ quality: 80 }).toFile(banner);
          const info = await (await fetch('https://api.steamcmd.net/v1/info/' + item.appid)).json();
          const hash = info.data[item.appid].common.icon;
          if (!hash) continue;
          const iconImage = await fetch('https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/' + item.appid + '/' + hash + '.jpg');
          if (!iconImage.ok) continue;
          await sharp(Buffer.from(await iconImage.arrayBuffer())).resize(128, 128).webp({ quality: 85 }).toFile(icon);
        }
        games.push({ id, title: item.name.trim(), aliases: [], minimumAge: null, icon: '/supervidplayer/games/art/' + id + '-icon.webp', banner: '/supervidplayer/games/art/' + id + '-banner.webp', source: 'https://store.steampowered.com/app/' + item.appid, artworkSource: imageSource });
        if (games.length % 100 === 0) console.log('Bundled', games.length, 'games');
      } catch { /* A missing image excludes the entry rather than shipping a broken asset. */ }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  if (games.length <= 1000) throw new Error('Fewer than 1,001 complete catalog entries');
  const watch = await (await fetch('https://supervidplayer.net/api/supervidplayer/watch?video=11&safevideo=off')).json();
  const channel = (await (await fetch('https://supervidplayer.net/api/supervidplayer/channel?key=' + watch.video.channelId)).json()).channel;
  const imageSource = new URL(channel.banner, 'https://supervidplayer.net'); imageSource.searchParams.set('safevideo', 'off');
  const image = await fetch(imageSource); if (!image.ok) throw new Error('Munet Dash artwork unavailable');
  const bytes = Buffer.from(await image.arrayBuffer());
  await sharp(bytes).resize(960, 450, { fit: 'cover', withoutEnlargement: true }).webp({ quality: 85 }).toFile(path.join(root, 'art/munet-dash-banner.webp'));
  const logo = await fetch('https://munet-dash.munetios.workers.dev/assets/munet-dash-icon.png');
  await sharp(Buffer.from(await logo.arrayBuffer())).resize(256, 256).webp({ quality: 85 }).toFile(path.join(root, 'art/munet-dash-icon.webp'));
  games.unshift({ id: 'munet-dash', title: 'Munet Dash', minimumAge: 0, aliases: ['MunetDash', 'Munet Dash GDPS'], icon: '/supervidplayer/games/art/munet-dash-icon.webp', banner: '/supervidplayer/games/art/munet-dash-banner.webp', source: 'https://supervidplayer.net/supervidplayer/watch?v=11', artworkSource: String(imageSource) });
  const manual = JSON.parse(await fs.readFile(path.join(root, 'manual-catalog.json'), 'utf8'));
  for (const entry of manual) if (!games.some(game => game.id === entry.id)) games.splice(1, 0, entry);
  await fs.writeFile(path.join(root, 'catalog.json'), JSON.stringify(games, null, 2) + '\n');
  await fs.writeFile(path.join(root, 'SOURCES.txt'), 'Catalog names and Steam app identifiers: ' + source + '\nGame artwork belongs to its respective publishers; bundled for game identification. Source URLs are recorded per entry. Munet Dash artwork is from its creator’s published SuperVidPlayer video.\n');
  console.log('Complete:', games.length, 'games with local icons and banners');
})().catch(error => { console.error(error); process.exitCode = 1; });
