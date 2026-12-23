(() => {
  'use strict';
  const ui = window.MunetiosExpressive, controls = window.MunetiosUI;
  let modal;
  function open({ url, title }) {
    const address = new URL(url, location.href), id = address.searchParams.get('v') || address.searchParams.get('video');
    if (!id) return;
    modal?.remove();
    const h = window.SVPPosts.h;
    const preview = h('iframe', { title, allow: 'autoplay; fullscreen; picture-in-picture; encrypted-media', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin', 'data-embed-preview': true });
    const code = h('textarea', { class: 'mu-input', readonly: true, rows: 4, dir: 'ltr', 'aria-label': ui.t('svpEmbedCode'), 'data-embed-code': true });
    const option = (key, checked) => h('label', { class: 'mx-switch' }, [h('input', { type: 'checkbox', checked, 'data-embed-option': key }), h('span', { class: 'mx-switch-track' }, [h('span', { class: 'mx-switch-thumb' }, [ui.icon('check')])]), h('span', { i18n: 'svpEmbed' + key })]);
    const start = h('input', { type: 'number', class: 'mu-input', min: '0', step: '1', value: '0', 'data-embed-start': true });
    const copy = h('button', { type: 'button', class: 'mx-btn mx-btn-filled', i18n: 'svpShareCopy' });
    modal = h('div', { class: 'mu-modal', hidden: true }, [h('div', { class: 'mu-dialog liquid-glass svp-embed-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'svpEmbedHeading' }, [
      h('div', { class: 'mx-dialog-hero' }, [h('span', { class: 'mx-shape mx-shape-sunny' }, [ui.icon('code')]), h('h2', { id: 'svpEmbedHeading', i18n: 'svpEmbed' })]),
      preview,
      h('div', { class: 'svp-embed-options' }, [option('Autoplay', false), option('Muted', false), option('Loop', false), option('Details', true), h('label', {}, [h('span', { i18n: 'svpEmbedStart' }), start])]),
      code,
      h('div', { class: 'mu-dialog-actions' }, [copy, h('button', { type: 'button', class: 'mx-btn', 'data-mu-close': true, i18n: 'close' })]),
    ])]);
    function update() {
      const src = new URL('/supervidplayer/embed/', location.origin);
      src.searchParams.set('v', id);
      for (const input of modal.querySelectorAll('[data-embed-option]')) src.searchParams.set(input.dataset.embedOption.toLowerCase(), input.checked ? '1' : '0');
      src.searchParams.set('t', String(Math.max(0, Math.floor(Number(start.value) || 0))));
      if (preview.src !== src.href) preview.src = src.href;
      code.value = '<iframe width="560" height="315" src="' + src.href.replaceAll('&', '&amp;') + '" title="SuperVidPlayer video player" style="border:0;max-width:100%;aspect-ratio:16/9" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>';
    }
    modal.addEventListener('change', update);
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(code.value); ui.toast(ui.t('svpShareCopied')); }
      catch { code.focus(); code.select(); }
    });
    code.addEventListener('click', () => code.select());
    const currentModal = modal;
    const observer = new MutationObserver(() => { if (currentModal.hidden) { preview.src = 'about:blank'; observer.disconnect(); } });
    observer.observe(currentModal, { attributes: true, attributeFilter: ['hidden'] });
    document.body.append(modal);
    ui.enhance(modal); ui.translate(modal); update(); controls.openModal(modal);
  }
  window.SVPEmbed = { open };
})();
