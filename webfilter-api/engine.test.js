'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../webfilter/webfilter-engine.js');

test('privacy categories stay blocked across allow rules, overrides and bypasses', () => {
  const policy = {
    global: {
      categoryOverrides: { 'draftkings.com': 'sports', 'www.pornhub.com': 'health', 'local-casino.example': 'gambling' },
      rules: [{ action: 'allow', type: 'domain', value: 'draftkings.com' }],
    },
    classes: [{ id: 'class-a', globalExceptions: { categories: ['gambling', 'adult'] } }],
  };
  const ctx = { classId: 'class-a', tempAllows: [{ pattern: 'pornhub.com' }] };
  for (const [domain, category] of [['draftkings.com', 'gambling'], ['www.pornhub.com', 'adult'], ['local-casino.example', 'gambling']]) {
    assert.equal(E.categorize(domain, policy).category, category);
    assert.equal(E.evaluateAccess(domain, policy, ctx).bypassable, false);
    assert.equal(E.evaluateAccess(domain, policy, ctx).rule.value, category);
  }
  assert.equal(E.normalizePolicy(policy).global.blockAdsAndTrackers, true);
  assert.equal(E.normalizePolicy({ global: { blockAdsAndTrackers: false } }).global.blockAdsAndTrackers, false);
});

test('hard block takes priority over allows and honors its scope and enabled state', () => {
  const rule = { action: 'hard-block', type: 'url', value: 'media.example/restricted' };
  const policy = {
    global: { rules: [{ action: 'allow', type: 'domain', value: 'media.example' }] },
    classes: [{ id: 'class-a', rules: [rule] }],
  };
  const target = 'https://media.example/restricted/embed';
  assert.equal(E.evaluateAccess(target, policy).blocked, false);
  assert.equal(E.evaluateAccess(target, policy, { classId: 'class-a', tempAllows: [{ pattern: 'media.example' }] }).bypassable, false);
  assert.equal(E.evaluateAccess('https://media.example/restricted-index', policy, { classId: 'class-a' }).blocked, false);
  rule.enabled = false;
  assert.equal(E.evaluateAccess(target, policy, { classId: 'class-a' }).blocked, false);
});

// Site safety defaults: strict SafeSearch on every engine and JavaScript URLs blocked.
const SAFETY_DEFAULTS = {
  safeSearch: ['google', 'bing', 'duckduckgo', 'yahoo', 'brave'], blockJavascriptUrls: true, blockTranslateProxies: false, httpsOnly: false,
};

test('site safety policies inherit global controls and isolate class video blocks', () => {
  const globalId = 'AbCdEf12345';
  const classId = 'ZYxWV_1234A';
  const rules = {
    global: { safeModes: { google: true, youtube: 'true' }, blockedYouTubeVideos: [globalId, 'https://youtu.be/' + globalId, 'invalid'] },
    classes: [
      { id: 'class-a', safeModes: { google: false, youtube: true, munetios: true }, blockedYouTubeVideos: ['https://www.youtube.com/shorts/' + classId] },
      { id: 'class-b' },
    ],
  };
  assert.deepEqual(E.effectiveSiteControls(rules, 'class-a'), {
    ...SAFETY_DEFAULTS, safeModes: ['google', 'youtube', 'munetios'], youtubeRestriction: 'Strict', blockedYouTubeVideos: [globalId, classId],
  });
  assert.deepEqual(E.effectiveSiteControls(rules, 'class-b'), {
    ...SAFETY_DEFAULTS, safeModes: ['google'], youtubeRestriction: null, blockedYouTubeVideos: [globalId],
  });
  for (const url of [
    'https://m.youtube.com/watch?list=abc&v=' + globalId,
    'https://www.youtube.com/live/' + globalId,
    'https://www.youtube-nocookie.com/embed/' + globalId,
    'https://youtu.be/' + globalId + '?t=15',
  ]) {
    assert.equal(E.youtubeVideoId(url), globalId);
  }
  assert.equal(E.youtubeVideoId('https://youtube.com.example/watch?v=' + globalId), '');
  assert.equal(E.youtubeVideoId('https://youtube.com/results?v=' + globalId), '');
  assert.equal(E.youtubeVideoId(globalId.toLowerCase()), globalId.toLowerCase());
});

test('a classroom can allow an inherited YouTube video block or block another video', () => {
  const inheritedVideo = 'AbCdEf12345';
  const classroomBlock = 'ZYxWV_1234A';
  const policy = {
    global: { safeModes: { youtube: true }, blockedYouTubeVideos: [inheritedVideo] },
    classes: [
      { id: 'class-a', allowedYouTubeVideos: ['https://youtu.be/' + inheritedVideo], blockedYouTubeVideos: [classroomBlock] },
      { id: 'class-b' },
    ],
  };
  // Strict SafeSearch is on by default, so Google SafeSearch is forced too.
  assert.deepEqual(E.effectiveSiteControls(policy, 'class-a'), {
    ...SAFETY_DEFAULTS, safeModes: ['google', 'youtube'], youtubeRestriction: 'Strict', blockedYouTubeVideos: [classroomBlock],
  });
  assert.deepEqual(E.effectiveSiteControls(policy, 'class-b').blockedYouTubeVideos, [inheritedVideo]);
  assert.deepEqual(E.effectiveSiteControls(policy).blockedYouTubeVideos, [inheritedVideo]);
  policy.classes[0].blockedYouTubeVideos.push(inheritedVideo);
  assert.ok(E.effectiveSiteControls(policy, 'class-a').blockedYouTubeVideos.includes(inheritedVideo));
});

test('YouTube Restricted Mode preserves legacy Strict policies and allows classes to strengthen Moderate', () => {
  const policy = {
    global: { safeModes: { youtube: true }, youtubeRestriction: 'Moderate' },
    classes: [
      { id: 'inherit' },
      { id: 'moderate', safeModes: { youtube: true }, youtubeRestriction: 'Moderate' },
      { id: 'strict', safeModes: { youtube: true } },
    ],
  };
  assert.equal(E.effectiveSiteControls(policy).youtubeRestriction, 'Moderate');
  assert.equal(E.effectiveSiteControls(policy, 'inherit').youtubeRestriction, 'Moderate');
  assert.equal(E.effectiveSiteControls(policy, 'strict').youtubeRestriction, 'Strict');
  policy.global.youtubeRestriction = 'Strict';
  assert.equal(E.effectiveSiteControls(policy, 'moderate').youtubeRestriction, 'Strict');
  policy.global.safeModes.youtube = false;
  assert.equal(E.effectiveSiteControls(policy).youtubeRestriction, null);
  assert.equal(E.effectiveSiteControls(policy, 'moderate').youtubeRestriction, 'Moderate');
  policy.classes[1].youtubeRestriction = 'invalid';
  assert.equal(E.effectiveSiteControls(policy, 'moderate').youtubeRestriction, 'Strict');
});

test('forced search and school mode replace conflicting values without changing the target site', () => {
  const modes = ['google', 'munetios'];
  const search = E.forcedSafeUrl('https://www.google.co.uk/search?q=math&safe=off&safe=blur#result', modes);
  assert.equal(search, 'https://www.google.co.uk/search?q=math&safe=active#result');
  assert.equal(E.forcedSafeUrl(search, modes), '');
  for (const host of ['www.munetios.com', 'beta.munetios.com']) {
    const url = `https://${host}/search?schoolMode=false&lesson=5#current`;
    assert.equal(E.forcedSafeUrl(url, modes), url.replace('false', 'true'));
    assert.equal(E.forcedSafeUrl(url, []), '');
  }
  for (const host of ['munetios.com', 'app.munetios.com', 'mail.munetios.com', 'other.www.munetios.com', 'other.beta.munetios.com']) {
    assert.equal(E.forcedSafeUrl(`https://${host}/notes?schoolMode=false`, modes), '');
  }
  assert.equal(E.forcedSafeUrl('https://accounts.google.com/preferences', modes), '');
  assert.equal(E.forcedSafeUrl('https://munetios.com.example/notes', modes), '');
});

const policy = {
  global: {
    allowlistOnly: false,
    rules: [
      { id: 'g1', type: 'domain', value: 'games.example', action: 'block' },
      { id: 'g2', type: 'domain', value: 'cdn.allowed.example', action: 'allow' },
      { id: 'g3', type: 'keyword', value: 'casino', action: 'block' },
      { id: 'g4', type: 'url', value: 'video.example/kids', action: 'allow' },
    ],
    userCss: { defaultMode: 'allowed', allowed: ['wiki.example'], blocked: ['bank.example'], partial: ['news.example'] },
    styles: [{ id: 's1', name: 'Wiki font', targets: ['wiki.example'], css: 'body { font-family: "Google Sans Flex"; }' }],
  },
  classes: [{
    id: 'c1', name: 'Period 1', allowlistOnly: false,
    rules: [{ id: 'c1r', type: 'domain', value: 'social.example', action: 'block' }, { id: 'c1a', type: 'domain', value: 'video.example', action: 'block' }],
    userCss: { defaultMode: 'inherit', allowed: [], blocked: ['wiki.example/private'], partial: ['wiki.example'] },
    styles: [{ id: 's2', name: 'Class colors', targets: [], css: 'p { color: #8f5cff; display: none; }' }],
  }],
};

test('web filter precedence: global block beats class allow; class block applies only to its class', () => {
  assert.equal(E.evaluateAccess('https://games.example/play', policy).reason, 'global-block');
  assert.equal(E.evaluateAccess('https://m.games.example', policy).blocked, true);
  assert.equal(E.evaluateAccess('https://bestcasino.example', policy).reason, 'global-block');
  assert.equal(E.evaluateAccess('https://social.example', policy).blocked, false);
  assert.equal(E.evaluateAccess('https://social.example', policy, { classId: 'c1' }).reason, 'class-block');
  assert.equal(E.evaluateAccess('https://video.example/kids/song', policy, { classId: 'c1' }).reason, 'class-block');
  assert.equal(E.evaluateAccess('chrome://settings', policy).reason, 'internal');
  const tmp = E.evaluateAccess('https://wiki.example', policy, { tempBlocks: [{ pattern: 'wiki.example', until: Date.now() + 60000 }] });
  assert.equal(tmp.reason, 'temporary');
  const expired = E.evaluateAccess('https://wiki.example', policy, { tempBlocks: [{ pattern: 'wiki.example', until: Date.now() - 1 }] });
  assert.equal(expired.blocked, false);
  const locked = { global: { allowlistOnly: true, rules: [{ type: 'domain', value: 'ok.example', action: 'allow' }] } };
  assert.equal(E.evaluateAccess('https://other.example', locked).reason, 'allowlist-only');
  assert.equal(E.evaluateAccess('https://ok.example', locked).blocked, false);
});

test('Always allow overrides ordinary block lists, keyword rules and blocked URL words', () => {
  const p = { global: {
    rules: [
      { id: 'al', type: 'domain', value: 'school.example', action: 'always-allow' },
      { id: 'bl', type: 'domain', value: 'school.example', action: 'block' },
      { id: 'kw', type: 'keyword', value: 'forbidden', action: 'block' },
      { id: 'other', type: 'domain', value: 'ordinary.example', action: 'allow' },
      { id: 'other-block', type: 'keyword', value: 'ordinary', action: 'block' },
    ],
    blockedText: ['casino'],
    blockedCategories: ['unrated'],
  }, classes: [{ id: 'math', rules: [{ id: 'class-block', action: 'block', type: 'domain', value: 'school.example' }] }] };
  const url = 'https://math.school.example/forbidden/casino?q=casino';
  const ctx = { classId: 'math', tempBlocks: [{ pattern: 'school.example' }] };
  assert.equal(E.evaluateAccess(url, p, ctx).reason, 'always-allow-rule');
  assert.equal(E.evaluateAccess(url, p, ctx).scope, 'global');
  assert.deepEqual(E.textFilterFor(url, p, ctx), { phrases: [], exempt: true });
  assert.equal(E.evaluateAccess('https://ordinary.example', p).reason, 'global-block');
  assert.equal(E.evaluateAccess('https://other.example/forbidden', p).reason, 'global-block');
  assert.equal(E.evaluateAccess('https://other.example/casino', p).reason, 'blocked-text');
  assert.equal(E.evaluateAccess('https://school.example.evil.test/forbidden', p).blocked, true);
  assert.equal(E.evaluateAccess('https://school.example/anything', p).reason, 'always-allow-rule');

  p.global.rules[0].enabled = false;
  assert.equal(E.evaluateAccess(url, p, ctx).reason, 'temporary');
  p.global.rules[0].enabled = true;
  p.global.rules.push({ id: 'hard', action: 'hard-block', type: 'domain', value: 'school.example' });
  assert.equal(E.evaluateAccess(url, p, ctx).bypassable, false);
  assert.equal(E.evaluateAccess('https://draftkings.com/', { global: { rules: [
    { type: 'domain', value: 'draftkings.com', action: 'always-allow' },
  ] } }).bypassable, false);
});

test('Always allow can be class-specific; ordinary Allow respects Global URL block rules', () => {
  const p = {
    global: { rules: [{ action: 'block', type: 'domain', value: 'docs.example' }] },
    classes: [
      { id: 'a', rules: [{ action: 'always-allow', type: 'domain', value: 'sub.docs.example' }] },
      { id: 'b', rules: [{ action: 'allow', type: 'domain', value: 'docs.example' }] },
    ],
  };
  assert.equal(E.evaluateAccess('https://sub.docs.example/', p, { classId: 'a' }).reason, 'always-allow-rule');
  assert.equal(E.evaluateAccess('https://docs.example/', p, { classId: 'a' }).reason, 'global-block');
  assert.equal(E.evaluateAccess('https://sub.docs.example/', p, { classId: 'b' }).reason, 'global-block');
  assert.equal(E.evaluateAccess('https://docs.example/', p).reason, 'global-block');
  assert.equal(E.normalizePolicy({ global: { rules: [{ action: 'always-allow', type: 'keyword', value: 'foo' }] } }).global.rules.length, 0);
});

test('UserCSS lists: most restrictive wins and blocked web filter pages are restricted', () => {
  assert.equal(E.resolveUserCssMode('https://wiki.example', policy).mode, 'allowed');
  assert.equal(E.resolveUserCssMode('https://wiki.example', policy, { classId: 'c1' }).mode, 'partial');
  assert.equal(E.resolveUserCssMode('https://wiki.example/private/x', policy, { classId: 'c1' }).mode, 'blocked');
  assert.equal(E.resolveUserCssMode('https://news.example', policy).mode, 'partial');
  assert.equal(E.resolveUserCssMode('https://bank.example', policy).mode, 'blocked');
  const restricted = E.computePageStyles('https://games.example', policy);
  assert.equal(restricted.mode, 'restricted');
  assert.equal(restricted.css, '');
  assert.deepEqual(restricted.styles, []);
});

test('blocked URLs never receive UserCSS but are not blocked by the web filter', () => {
  const page = E.computePageStyles('https://bank.example/login', policy);
  assert.equal(page.access.blocked, false);
  assert.equal(page.mode, 'blocked');
  assert.equal(page.css, '');
});

test('partial mode keeps only the 8 permitted properties', () => {
  const result = E.sanitizeCss('a { color: red; display: none; position: fixed; background: #fff; font-size: 20px; opacity: .5; backdrop-filter: blur(2px); font-weight: 300; font-feature-settings: "ss01" 1; font-variation-settings: "wght" 400; font-family: x; width: 10px }', { mode: 'partial' });
  assert.match(result.css, /color: red/);
  assert.match(result.css, /backdrop-filter: blur\(2px\)/);
  assert.doesNotMatch(result.css, /display|position|opacity|width/);
  assert.equal(result.violations.filter(v => v.code === 'partial-property').length, 4);
  assert.equal(E.sanitizeCss('@import url("https://api.munetios.com/a.css"); @keyframes x { from { color: red } }', { mode: 'partial' }).css, '');
});

test('imports and URL values use the fixed HTTPS resource hosts', () => {
  const css = [
    '@import "https://cdn.allowed.example/x.css";',
    '@import url(https://api.munetios.com/ok.css);',
    '@import "https://fonts.googleapis.com/css2?family=Roboto";',
    '.a { background: url(https://api.munetios.com.example/t.png); }',
    '.b { background-image: url("https://api.munetios.com/bg.png"); }',
    '.c { background: url(//fonts.gstatic.com/p.png); }',
    '.d { background: url(images/local.png); }',
    '.e { background: url(data:image/png;base64,AA); }',
    '.f { background: url(http://api.munetios.com/insecure.png); }',
    '.g { background: image-set("https://api.munetios.com/one.png" 1x, "https://fonts.gstatic.com/two.png" 2x); }',
    '.h { filter: url(#local-filter); }',
    "@font-face { font-family: 'X'; src: url('chrome-extension://abcdefghijklmnopabcdefghijklmnop/fonts/munetios-sans.ttf'); }",
  ].join('\n');
  const result = E.computePageStyles('https://school.example/', policy, { injectUserCss: true, userStyles: [{ id: 'test', targets: [], css }] });
  assert.match(result.css, /api\.munetios\.com\/ok\.css/);
  assert.match(result.css, /fonts\.googleapis\.com\/css2/);
  assert.match(result.css, /api\.munetios\.com\/bg\.png/);
  assert.doesNotMatch(result.css, /allowed\.example|gstatic\.com|munetios\.com\.example|local\.png|local-filter|data:|insecure\.png|chrome-extension|image-set/);
  assert.match(E.fontFaceCss('chrome-extension://abcdefghijklmnopabcdefghijklmnop/fonts/munetios-sans.ttf'), /munetios-sans\.ttf/);
});

test('approved imports are sanitized recursively and resources never follow redirects', async t => {
  const styles = new Map([
    ['https://fonts.googleapis.com/base.css', '@import "https://api.munetios.com/nested.css"; .imported { color: blue; background-image: url(https://fonts.gstatic.com/blocked.png); }'],
    ['https://api.munetios.com/nested.css', '@import "https://fonts.googleapis.com/base.css"; .nested { color: green; background: url(https://api.munetios.com/image.png); }'],
  ]);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    if (url.endsWith('/redirect.png')) throw new TypeError('redirect refused');
    const response = styles.has(url)
      ? new Response(styles.get(url), { headers: { 'Content-Type': 'text/css' } })
      : new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  });
  const { css } = E.sanitizeCss(`
    @import url('https://fonts.googleapis.com/base.css') layer(school) supports(display: grid) screen;
    .card { color: red; background: url('https://api.munetios.com/redirect.png'); }
    .picture { background: image-set('https://api.munetios.com/image.png' 1x); }
  `);
  const resolved = await E.resolveCssResources(css, 'allowed');
  assert.deepEqual(calls.sort(), [...styles.keys(), 'https://api.munetios.com/image.png', 'https://api.munetios.com/redirect.png'].sort());
  assert.match(resolved, /@layer school[\s\S]+@supports \(display: grid\)[\s\S]+@media screen/);
  assert.match(resolved, /\.imported \{\s+color: blue;/);
  assert.match(resolved, /\.nested \{\s+color: green;\s+background: url\("data:image\/png;base64,AQID"\)/);
  assert.match(resolved, /\.card \{\s+color: red;\s*}/);
  assert.match(resolved, /image-set\("data:image\/png;base64,AQID" 1x\)/);
  assert.doesNotMatch(resolved, /@import|https:\/\//);
});

test('workspace import permissions cover HTTPS origins or exact stylesheets and never grant url() access', async t => {
  const policy = { global: { userCss: { importUrls: ['styles.example', 'https://cdn.example/staff.css', 'http://invalid.example', 'https://*.example'] } } };
  const css = `
    @import 'https://styles.example/theme.css';
    @import 'https://cdn.example/staff.css';
    @import 'https://cdn.example/other.css';
    @import 'https://sub.styles.example/theme.css';
    .banner { background: url(https://styles.example/image.png); }
  `;
  const page = E.computePageStyles('https://school.example', policy, { injectUserCss: true, userStyles: [{ id: 'theme', css }] });
  assert.deepEqual(page.importUrls, ['https://styles.example', 'https://cdn.example/staff.css']);
  assert.deepEqual(E.computePageStyles('https://school.example', policy, { injectUserCss: false, userStyles: [{ id: 'theme', css }] }).css, '');
  assert.match(page.css, /styles\.example\/theme\.css/);
  assert.match(page.css, /cdn\.example\/staff\.css/);
  assert.doesNotMatch(page.css, /other\.css|sub\.styles|image\.png/);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    const response = new Response('.banner { color: blue; background: url(https://styles.example/image.png); }', { headers: { 'Content-Type': 'text/css' } });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  });
  const resolved = await E.resolveCssResources(page.css, page.mode, undefined, page.importUrls);
  assert.deepEqual(calls.sort(), ['https://cdn.example/staff.css', 'https://styles.example/theme.css']);
  assert.match(resolved, /color: blue/);
  assert.doesNotMatch(resolved, /image\.png|@import/);
});

test('risky CSS is stripped even on Allowed URLs', () => {
  const css = [
    '.x { width: expression(alert(1)); color: red; }',
    '.y { -moz-binding: url(x.xml#b); behavior: url(x.htc); }',
    '.z { background: url("javascript:alert(1)"); }',
    '.w { background: url(data:text/html,<script>); }',
    '.v { z-index: 2147483647; }',
    '.u { z-index: 9999; }',
    '.overlay { position: fixed; inset: 0; background: white; }',
    '.overlay2 { position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; }',
    '.ok { position: fixed; bottom: 16px; right: 16px; }',
    'iframe { opacity: 0; pointer-events: none; }',
    'button.buy { opacity: 0.01; }',
    'input[type="password"][value^="a"] { background: url(https://cdn.allowed.example/a); }',
    'input[value$="z"] { background-image: var(--leak); }',
    "@font-face { font-family: spy; src: url(https://cdn.allowed.example/a.woff); unicode-range: U+0061; }",
    '#munetios-webfilter-block { display: none; }',
    'munetios-webfilter-notice { visibility: hidden; }',
    'html { opacity: 0; color: red; }',
    ':root { filter: blur(20px); }',
    '* { visibility: hidden; }',
    '.c\\6f lor { color: red; }',
    '.e { c\\olor: red; }',
    '.nest { color: red; & .child { color: blue; } }',
  ].join('\n');
  const result = E.sanitizeCss(css, { mode: 'allowed' });
  const codes = result.violations.map(v => v.code);
  for (const code of ['script-vector', 'z-index-extreme', 'viewport-overlay', 'interactive-spoofing', 'exfiltration', 'font-tracking', 'protected-target', 'protected-overlay', 'escape-obfuscation', 'nested-rule']) {
    assert.ok(codes.includes(code), 'missing ' + code + ' in ' + codes.join(','));
  }
  assert.doesNotMatch(result.css, /expression|binding|behavior|javascript|text\/html|2147483647|munetios|unicode-range|value\^=|value\$=/i);
  assert.match(result.css, /z-index: 9999/);
  assert.match(result.css, /\.ok \{\n  position: fixed;/);
  assert.doesNotMatch(result.css, /\.overlay \{[^}]*position/);
  assert.match(result.css, /html \{\n  color: red;\n\}/);
  assert.doesNotMatch(result.css, /visibility: hidden|filter: blur\(20px\)/);
  assert.match(result.css, /\.nest \{\n  color: red;\n\}/);
});

test('ordinary hiding rules on classes keep working', () => {
  const result = E.sanitizeCss('.ad-banner { display: none; } main article p { font-family: "Google Sans Flex"; }', { mode: 'allowed' });
  assert.match(result.css, /\.ad-banner \{\n  display: none;/);
  assert.equal(result.violations.length, 0);
});

test('computePageStyles combines matching global and class styles and sanitizes them for the mode', () => {
  const page = E.computePageStyles('https://wiki.example/article', policy, { classId: 'c1' });
  assert.equal(page.mode, 'partial');
  assert.equal(page.styles.length, 2);
  assert.match(page.css, /color: #8f5cff/);
  assert.doesNotMatch(page.css, /display/);
  assert.equal(page.usesGoogleSansFlex, true);
});

test('auto-suggest filters to the 8 permitted properties in partial mode', () => {
  const partial = E.propertySuggestions('', 'partial');
  const firstNine = partial.slice(0, 9).map(item => item.name).sort();
  assert.deepEqual(firstNine, [...E.PARTIAL_PROPERTIES].sort());
  assert.equal(partial.find(item => item.name === 'display').allowed, false);
  assert.equal(E.propertySuggestions('disp', 'allowed')[0].allowed, true);
  assert.ok(E.valueSuggestions('font-family', 'google').includes("'Google Sans Flex'"));
  assert.ok(E.valueSuggestions('backdrop-filter', '').includes('blur(2px)'));
  assert.ok(E.valueSuggestions('font-feature-settings', 'ss01').includes('"ss01" 1'));
});

test('the /blocked page is never filtered (no redirect loops) and never styled', () => {
  const ctx = { blockPageUrl: 'https://wf.school.example/blocked' };
  const strict = { global: { allowlistOnly: true, rules: [], userCss: { defaultMode: 'allowed' }, styles: [{ id: 's', css: 'body { color: red; }' }] }, classes: [] };
  assert.equal(E.evaluateAccess('https://wf.school.example/blocked?mode=blocked', strict, ctx).blocked, false);
  assert.equal(E.evaluateAccess('https://wf.school.example/blocked?mode=blocked', strict, ctx).reason, 'webfilter-page');
  assert.equal(E.evaluateAccess('https://wf.school.example/other', strict, ctx).reason, 'allowlist-only');
  assert.equal(E.evaluateAccess('https://evil.example/blocked', strict, ctx).blocked, true);
  const page = E.computePageStyles('https://wf.school.example/blocked/', strict, ctx);
  assert.equal(page.mode, 'restricted');
  assert.equal(page.css, '');
});

test('the injected @font-face never sets font-feature-settings on page elements', () => {
  const css = E.fontFaceCss('chrome-extension://abcdefghijklmnopabcdefghijklmnop/fonts/munetios-sans.ttf');
  assert.match(css, /^@font-face \{[\s\S]*\}\n$/);
  assert.equal((css.match(/\{/g) || []).length, 1);
});

test('blocked text applies to ordinary Allow but not Always allow, and matches whole words only', () => {
  const p = { global: { rules: [{ type: 'domain', value: 'kids.example', action: 'allow' }, { type: 'domain', value: 'trusted.example', action: 'always-allow' }], blockedText: ['bad word', 'casino'] }, classes: [{ id: 'c', name: 'C', blockedText: ['poker'] }] };
  assert.equal(E.evaluateAccess('https://search.example/?q=Bad+Word', p).reason, 'blocked-text');
  assert.equal(E.evaluateAccess('https://search.example/bad-word', p).rule.value, 'bad word');
  assert.equal(E.evaluateAccess('https://search.example/?q=badwords', p).blocked, false);
  assert.equal(E.evaluateAccess('https://kids.example/?q=casino', p).reason, 'blocked-text');
  assert.equal(E.evaluateAccess('https://trusted.example/?q=casino', p).reason, 'always-allow-rule');
  assert.equal(E.evaluateAccess('https://x.example/?q=poker', p).blocked, false);
  assert.equal(E.evaluateAccess('https://x.example/?q=poker', p, { classId: 'c' }).scope, 'c');
  assert.equal(E.findBlockedText('a classic class', ['ass']), null);
  assert.equal(E.findBlockedText('ｃａｓｉｎｏ night', ['casino']), 'casino');
  assert.equal(E.stripBlockedText('Play CASINO now', ['casino']), 'Play  now');
  assert.deepEqual(E.textFilterFor('https://kids.example/', p), { phrases: ['bad word', 'casino'], exempt: false });
  assert.deepEqual(E.textFilterFor('https://trusted.example/?q=casino', p), { phrases: [], exempt: true });
  assert.deepEqual(E.textFilterFor('https://a.example/', p, { classId: 'c' }).phrases, ['bad word', 'casino', 'poker']);
  assert.equal(E.textFilterFor('https://wf.example/blocked?url=casino', p, { blockPageUrl: 'https://wf.example/blocked' }).exempt, true);
});

test('categories: built-in list, custom overrides, Unrated default, and allow rules win', () => {
  const p = { global: { rules: [{ type: 'domain', value: 'chess.com', action: 'allow' }], blockedCategories: ['games', 'unrated'], categoryOverrides: { 'myschool.example': 'education', 'www.cool.example': 'games', 'bad key!': 'games', 'x.example': 'not-a-category' } }, classes: [{ id: 'c', name: 'C', blockedCategories: ['social', 'bogus'] }] };
  assert.equal(E.categorize('https://www.roblox.com/', p).category, 'games');
  assert.equal(E.categorize('https://music.youtube.com/', p).category, 'music');
  assert.equal(E.categorize('https://www.youtube.com/', p).category, 'video');
  assert.deepEqual(E.categorize('https://never-heard-of.example/', p), { category: 'unrated', source: 'unrated', domain: 'never-heard-of.example' });
  assert.equal(E.categorize('https://a.myschool.example/', p).source, 'custom');
  assert.equal(E.categorize('https://cs.stanford.edu/', p).category, 'education');
  assert.equal(E.categorize('https://www.nasa.gov/', p).category, 'government');
  assert.equal(E.categorize('http://127.0.0.1:3000/', p).category, 'unrated');
  assert.equal(E.evaluateAccess('https://www.roblox.com/', p).reason, 'category-block');
  assert.equal(E.evaluateAccess('https://chess.com/', p).reason, 'allow-rule');
  assert.equal(E.evaluateAccess('https://unknown.example/', p).rule.value, 'unrated');
  assert.equal(E.evaluateAccess('https://myschool.example/', p).blocked, false);
  assert.equal(E.evaluateAccess('https://www.instagram.com/', p).blocked, false);
  assert.equal(E.evaluateAccess('https://www.instagram.com/', p, { classId: 'c' }).scope, 'c');
  const normalized = E.normalizePolicy(p);
  assert.deepEqual(Object.keys(normalized.global.categoryOverrides).sort(), ['myschool.example', 'www.cool.example']);
  assert.deepEqual(normalized.classes[0].blockedCategories, ['social']);
  assert.equal(E.evaluateAccess('https://wf.example/blocked', p, { blockPageUrl: 'https://wf.example/blocked' }).blocked, false);
});

test('teachers: class rules come first and Global rules, categories and words can be switched off for one class', () => {
  const p = { global: { rules: [{ id: 'g1', type: 'domain', value: 'youtube.com', action: 'block' }, { id: 'g2', type: 'domain', value: 'games.example', action: 'block' }], blockedText: ['casino'], blockedCategories: ['games'] },
    classes: [{ id: 'bio', name: 'Bio', rules: [{ id: 'c1', type: 'domain', value: 'youtube.com', action: 'allow' }], globalExceptions: { rules: ['g2'], categories: ['games'], text: ['casino'] } }, { id: 'art', name: 'Art' }] };
  // An ordinary class Allow respects the Global block until the Teacher switches that rule off for the class.
  assert.equal(E.evaluateAccess('https://youtube.com', p, { classId: 'bio' }).reason, 'global-block');
  p.classes[0].globalExceptions.rules.push('g1');
  assert.equal(E.evaluateAccess('https://youtube.com', p, { classId: 'bio' }).reason, 'allow-rule');
  p.classes[0].globalExceptions.rules.pop();
  assert.equal(E.evaluateAccess('https://youtube.com', p, { classId: 'art' }).reason, 'global-block');
  assert.equal(E.evaluateAccess('https://games.example', p, { classId: 'bio' }).blocked, false);
  assert.equal(E.evaluateAccess('https://games.example', p, { classId: 'art' }).blocked, true);
  assert.equal(E.evaluateAccess('https://roblox.com', p, { classId: 'bio' }).blocked, false);
  assert.equal(E.evaluateAccess('https://roblox.com', p, { classId: 'art' }).reason, 'category-block');
  assert.equal(E.evaluateAccess('https://x.example/?q=casino', p, { classId: 'bio' }).blocked, false);
  assert.equal(E.evaluateAccess('https://x.example/?q=casino', p, { classId: 'art' }).reason, 'blocked-text');
  assert.deepEqual(E.textFilterFor('https://x.example/', p, { classId: 'bio' }).phrases, []);
});

test("students' own UserCSS runs only when injection is on and still goes through the policy sandbox", () => {
  const own = [{ id: 'u', name: 'Mine', targets: ['news.example'], css: 'p { color: red; position: fixed; inset: 0; }' }];
  const policy = { global: { userCss: { defaultMode: 'allowed', partial: ['partial.example'], blocked: ['bank.example'] } } };
  assert.equal(E.computePageStyles('https://news.example/', policy, { userStyles: own, injectUserCss: false }).css, '');
  const on = E.computePageStyles('https://news.example/', policy, { userStyles: own, injectUserCss: true });
  assert.match(on.css, /color: red/);
  assert.doesNotMatch(on.css, /position/);
  assert.equal(on.styles[0].scope, 'user');
  assert.equal(E.computePageStyles('https://other.example/', policy, { userStyles: own, injectUserCss: true }).css, '');
  const everywhere = [{ id: 'u2', targets: [], css: 'p { color: blue; display: none; }' }];
  assert.doesNotMatch(E.computePageStyles('https://partial.example/', policy, { userStyles: everywhere, injectUserCss: true }).css, /display/);
  assert.equal(E.computePageStyles('https://bank.example/', policy, { userStyles: everywhere, injectUserCss: true }).css, '');
});

test('the built-in category list covers over 5,000 websites, each a valid domain in exactly one category', () => {
  const data = require('../webfilter/webfilter-categories.js');
  const domain = /^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
  const seen = new Map();
  for (const [category, domains] of Object.entries(data)) {
    assert.ok(E.CATEGORIES.includes(category) && category !== 'unrated', 'unknown category ' + category);
    for (const name of domains) {
      assert.match(name, domain, name);
      assert.ok(!seen.has(name), `${name} is in both ${seen.get(name)} and ${category}`);
      seen.set(name, category);
    }
  }
  assert.ok(seen.size > 5000, 'only ' + seen.size + ' sites');
  assert.ok(E.BUILTIN_CATEGORY_COUNT > 5000);
  for (const [name, category] of seen) assert.equal(E.categorize('https://www.' + name + '/', {}).category, category, name);
});

test('scenes: Lesson Allow only and Block, Free time allow lists, scheduled ends and session allows', () => {
  const now = 10000;
  const scenes = [
    { id: 'lesson-allow', name: 'Math lesson', type: 'lesson', mode: 'allow', sites: ['desmos.com'] },
    { id: 'lesson-block', name: 'Quiz', type: 'lesson', mode: 'block', sites: ['wikipedia.org'] },
    { id: 'free', name: 'Free time', type: 'free', sites: ['coolmathgames.com'] },
  ];
  const policy = active => ({
    global: { rules: [{ action: 'block', type: 'domain', value: 'coolmathgames.com' }, { action: 'hard-block', type: 'domain', value: 'blocked.example' }] },
    classes: [{ id: 'c', scenes, activeScene: active, session: { id: 's', startedAt: 0, endsAt: now + 1000, allows: ['news.example'] } }],
  });
  const ctx = { classId: 'c', now };
  const allowOnly = policy({ sceneId: 'lesson-allow', startedAt: 0, endsAt: 0 });
  assert.equal(E.evaluateAccess('https://www.desmos.com/calculator', allowOnly, ctx).reason, 'scene-allow');
  const other = E.evaluateAccess('https://example.org/', allowOnly, ctx);
  assert.equal(other.reason, 'scene-block');
  assert.equal(other.rule.scene, 'Math lesson');
  assert.equal(E.evaluateAccess('https://news.example/', allowOnly, ctx).reason, 'session-allow');
  assert.equal(E.evaluateAccess('https://blocked.example/', allowOnly, ctx).reason, 'global-block');

  const blockList = policy({ sceneId: 'lesson-block', startedAt: 0, endsAt: 0 });
  assert.equal(E.evaluateAccess('https://en.wikipedia.org/wiki/Cell', blockList, ctx).reason, 'scene-block');
  assert.equal(E.evaluateAccess('https://example.org/', blockList, ctx).blocked, false);

  const free = policy({ sceneId: 'free', startedAt: 0, endsAt: now + 500 });
  assert.equal(E.evaluateAccess('https://coolmathgames.com/', free, ctx).reason, 'scene-allow');
  assert.equal(E.evaluateAccess('https://coolmathgames.com/', free, { classId: 'c', now: now + 600 }).reason, 'global-block');
  assert.equal(E.evaluateAccess('https://news.example/', free, { classId: 'c', now: now + 2000 }).blocked, false);
  assert.equal(E.evaluateAccess('https://news.example/', free, { classId: 'c', now: now + 2000 }).reason, 'open');
});

test('block page settings are cleaned and default to showing every button', () => {
  assert.deepEqual(E.normalizePolicy(null).global.blockPage, { title: '', message: '', showBypass: true });
  const custom = E.normalizePolicy({ global: { blockPage: { title: '  Hold on \u0007', message: 'x'.repeat(700), showRequest: false, showBypass: false } } }).global.blockPage;
  assert.equal(custom.title, 'Hold on');
  assert.equal(custom.message.length, 600);
  assert.equal('showRequest' in custom, false);
  assert.equal(custom.showBypass, false);
});

test('active Scenes change class access without affecting other classes', () => {
  const now = Date.now();
  const lesson = { id: 'lesson', name: 'Reading', type: 'lesson', mode: 'allow', sites: ['reading.example'] };
  const free = { id: 'free', name: 'Break', type: 'free', sites: ['games.example'] };
  const p = { classes: [
    { id: 'reading', scenes: [lesson, free], activeScene: { sceneId: lesson.id, startedAt: now, endsAt: 0 } },
    { id: 'other' },
  ] };
  const context = { classId: 'reading', now };
  assert.equal(E.evaluateAccess('https://reading.example/chapter', p, context).reason, 'scene-allow');
  assert.equal(E.evaluateAccess('https://games.example/play', p, context).reason, 'scene-block');
  assert.equal(E.evaluateAccess('https://games.example/play', p, { classId: 'other', now }).blocked, false);
  p.classes[0].activeScene = { sceneId: free.id, startedAt: now, endsAt: now + 60_000 };
  assert.equal(E.evaluateAccess('https://games.example/play', p, context).reason, 'scene-allow');
  assert.equal(E.evaluateAccess('https://reading.example/chapter', p, context).blocked, false);
  assert.equal(E.activeScene(E.normalizePolicy(p).classes[0], now + 61_000), null);
});

test('Scenes cannot bypass hard blocks and expired Scenes stop enforcing', () => {
  const now = Date.now();
  const p = { global: { rules: [{ id: 'hard', type: 'domain', value: 'private.example', action: 'hard-block' }] },
    classes: [{ id: 'class-a', scenes: [{ id: 'lesson', type: 'lesson', mode: 'allow', sites: ['private.example'] }],
      activeScene: { sceneId: 'lesson', startedAt: now - 120_000, endsAt: now + 1_000 } }] };
  assert.equal(E.evaluateAccess('https://private.example/', p, { classId: 'class-a', now }).bypassable, false);
  assert.equal(E.evaluateAccess('https://ordinary.example/', p, { classId: 'class-a', now }).reason, 'scene-block');
  assert.equal(E.evaluateAccess('https://ordinary.example/', p, { classId: 'class-a', now: now + 2_000 }).reason, 'open');
});

test('strict SafeSearch is forced on every search engine by default and can be turned off per engine', () => {
  const open = { global: {}, classes: [] };
  const controls = E.effectiveSiteControls(open);
  const force = url => E.forcedSafeUrl(url, controls.safeModes, controls.safeSearch);
  assert.equal(force('https://www.google.com/search?q=x&safe=off'), 'https://www.google.com/search?q=x&safe=active');
  assert.equal(force('https://www.bing.com/search?q=x'), 'https://www.bing.com/search?q=x&adlt=strict');
  assert.equal(force('https://duckduckgo.com/?q=x'), 'https://duckduckgo.com/?q=x&kp=1');
  assert.equal(force('https://search.yahoo.com/search?p=x'), 'https://search.yahoo.com/search?p=x&vm=r');
  assert.equal(force('https://search.brave.com/search?q=x'), 'https://search.brave.com/search?q=x&safesearch=strict');
  assert.equal(force('https://www.bing.com/search?q=x&adlt=strict'), '');
  assert.equal(force('https://example.org/search?q=x'), '');
  const off = { global: { siteSafety: { safeSearch: { bing: false, google: false } } }, classes: [] };
  const relaxed = E.effectiveSiteControls(off);
  assert.deepEqual(relaxed.safeSearch, ['duckduckgo', 'yahoo', 'brave']);
  assert.equal(relaxed.safeModes.includes('google'), false);
  // A class Google SafeSearch switch still forces Google.
  off.classes.push({ id: 'class-a', safeModes: { google: true } });
  assert.ok(E.effectiveSiteControls(off, 'class-a').safeSearch.includes('google'));
});

test('JavaScript URLs are blocked by default except on allowed websites', () => {
  assert.equal(E.javascriptUrlAllowed({ global: {}, classes: [] }, 'https://example.org/'), false);
  const policy = { global: { siteSafety: { javascriptAllowedSites: ['tools.example', 'bad pattern ##'] } }, classes: [] };
  assert.deepEqual(E.normalizePolicy(policy).global.siteSafety.javascriptAllowedSites, ['tools.example']);
  assert.equal(E.javascriptUrlAllowed(policy, ['https://app.tools.example/page']), true);
  assert.equal(E.javascriptUrlAllowed(policy, ['https://example.org/', 'https://tools.example/']), true);
  assert.equal(E.javascriptUrlAllowed(policy, ['about:blank', 'https://example.org/']), false);
  assert.equal(E.javascriptUrlAllowed({ global: { siteSafety: { blockJavascriptUrls: false } }, classes: [] }, 'https://example.org/'), true);
  for (const value of ['javascript:alert(1)', '  JavaScript:void(0)', '\u0001java\tscript:x', 'java\nscript:x']) assert.equal(E.isJavascriptUrl(value), true, value);
  for (const value of ['https://javascript.info', '#javascript:', 'data:text/html,x']) assert.equal(E.isJavascriptUrl(value), false, value);
});

test('translation proxies are blocked only when Site safety turns it on, and never bypassable', () => {
  const on = { global: { siteSafety: { blockTranslateProxies: true } }, classes: [] };
  for (const url of ['https://games-example-com.translate.goog/', 'https://translate.google.com/translate?u=https://games.example', 'https://translate.googleusercontent.com/x']) {
    const verdict = E.evaluateAccess(url, on, { tempAllows: [{ pattern: 'translate.goog' }] });
    assert.equal(verdict.blocked, true, url);
    assert.equal(verdict.bypassable, false, url);
  }
  assert.equal(E.evaluateAccess('https://translate.google.com/?sl=en', on).blocked, false);
  assert.equal(E.evaluateAccess('https://games-example-com.translate.goog/', { global: {}, classes: [] }).blocked, false);
});

test('scheduled rules apply only on their days and times, including overnight windows', () => {
  const at = (day, hours, minutes = 0) => new Date(2026, 11, 13 + day, hours, minutes).getTime(); // Dec 13, 2026 is a Sunday
  const block = { id: 'r1', action: 'block', type: 'domain', value: 'games.example', schedule: { days: [1, 2, 3, 4, 5], start: '08:00', end: '15:00' } };
  const policy = { global: { rules: [block] }, classes: [{ id: 'class-a', rules: [{ id: 'r2', action: 'allow', type: 'domain', value: 'video.example', schedule: { days: [5], start: '13:00', end: '14:00' } }], allowlistOnly: true }] };
  assert.equal(E.evaluateAccess('https://games.example', policy, { now: at(1, 9) }).blocked, true);
  assert.equal(E.evaluateAccess('https://games.example', policy, { now: at(1, 15) }).blocked, false);
  assert.equal(E.evaluateAccess('https://games.example', policy, { now: at(6, 9) }).blocked, false);
  // A scheduled allow inside allow-only mode.
  assert.equal(E.evaluateAccess('https://video.example', policy, { classId: 'class-a', now: at(5, 13, 30) }).blocked, false);
  assert.equal(E.evaluateAccess('https://video.example', policy, { classId: 'class-a', now: at(5, 14) }).blocked, true);
  // Overnight: Friday 22:00 to Saturday 06:00.
  const night = { days: [5], start: '22:00', end: '06:00' };
  assert.equal(E.scheduleActive(night, at(5, 23)), true);
  assert.equal(E.scheduleActive(night, at(6, 5, 59)), true);
  assert.equal(E.scheduleActive(night, at(6, 6)), false);
  assert.equal(E.scheduleActive(night, at(4, 23)), false);
  // Next change times drive extension alarms and dashboard refreshes.
  assert.equal(E.nextScheduleChange([block], at(1, 9)), at(1, 15));
  assert.equal(E.nextScheduleChange([block], at(5, 16)), at(8, 8));
  assert.equal(E.nextScheduleChange([{ ...block, enabled: false }], at(1, 9)), 0);
  // Broken schedules never loosen the filter.
  assert.equal(E.isRuleActive({ action: 'block', schedule: { days: [], start: '08:00', end: '09:00' } }, at(1, 8)), true);
  assert.equal(E.isRuleActive({ action: 'allow', schedule: { days: [1], start: '25:00', end: '09:00' } }, at(1, 8)), false);
  assert.equal(E.normalizeSchedule({ days: [1, 1, 9, '2'], start: '08:00', end: '08:00' }), null);
  assert.deepEqual(E.normalizeSchedule({ days: [3, 1, 1, '2'], start: '08:00', end: '09:30' }), { days: [1, 2, 3], start: '08:00', end: '09:30' });
});
