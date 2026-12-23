'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const surface of ['watch', 'shorts']) {
  function fixture({ hidden = false } = {}) {
    const item = { id: 'v', selectedReaction: null, likeCount: hidden ? null : 10, dislikeCount: hidden ? null : 2 };
    const button = { classList: { add() {}, remove() {} } };
    const slide = { item, like: { button }, dislike: { button } };
    let failed = true, held, pending = false;
    let selected = null, likes = 10, dislikes = 2, requests = 0;
    const context = vm.createContext({
      video: item, reacting: false, isOffline: false, lifecycle: { signal: { aborted: false } },
      guestHeader: () => ({}), syncRatings() {}, failToast() {}, setTimeout() {},
      ui: { toast() {} },
      window: {
        SVPErrors: { text: () => 'Failed' },
        SVPApi: { async request(_op, _url, options) {
          requests++;
          if (pending) await new Promise(resolve => { held = resolve; });
          if (failed) throw new Error('Unavailable');
          const reaction = options.body.reaction;
          const next = selected === reaction ? null : reaction;
          likes += (next === 'like') - (selected === 'like');
          dislikes += (next === 'dislike') - (selected === 'dislike');
          selected = next;
          return { counts: { likeCount: likes, dislikeCount: dislikes } };
        } },
      },
    });
    const source = fs.readFileSync(path.join(__dirname, '../supervidplayer/svp-' + surface + '.js'), 'utf8');
    const start = source.indexOf('  async function react(');
    const end = source.indexOf(surface === 'watch' ? '  // ------------------------------------------------------------------ playlist' : '  async function toggleFollow', start);
    vm.runInContext(source.slice(start, end), context);
    return {
      item, click: reaction => context.react(...(surface === 'watch' ? [reaction] : [slide, reaction])),
      success: () => { failed = false; }, hold: () => { pending = true; }, release: () => held(), count: () => requests,
    };
  }

  test(surface + ': failed clicks increase only their local count; successful clicks toggle', async () => {
    const f = fixture();
    await f.click('like');
    await f.click('like');
    await f.click('dislike');
    assert.equal(f.item.likeCount, 12);
    assert.equal(f.item.dislikeCount, 3);
    assert.equal(f.item.selectedReaction, null);
    f.success();
    await f.click('like');
    assert.equal(f.item.likeCount, 11);
    assert.equal(f.item.dislikeCount, 2);
    assert.equal(f.item.selectedReaction, 'like');
    await f.click('like');
    assert.equal(f.item.likeCount, 10);
    assert.equal(f.item.selectedReaction, null);
    await f.click('dislike');
    assert.equal(f.item.selectedReaction, 'dislike');
    await f.click('like');
    assert.equal(f.item.dislikeCount, 2);
    assert.equal(f.item.selectedReaction, 'like');
  });

  test(surface + ': overlapping clicks do not issue conflicting requests', async () => {
    const f = fixture();
    f.hold();
    const first = f.click('like');
    await f.click('dislike');
    assert.equal(f.count(), 1);
    f.release();
    await first;
    assert.equal(f.item.likeCount, 11);
    assert.equal(f.item.dislikeCount, 2);
  });

  test(surface + ': hidden counts remain hidden after failed and successful reactions', async () => {
    const f = fixture({ hidden: true });
    await f.click('like');
    f.success();
    await f.click('dislike');
    assert.equal(f.item.likeCount, null);
    assert.equal(f.item.dislikeCount, null);
    assert.equal(f.item.selectedReaction, 'dislike');
  });
}
