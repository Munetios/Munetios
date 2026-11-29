(() => {
    const folder = new URL('languages/', document.currentScript.src);
    const table = { en: {} };
    const files = new Set(['en']);
    const fallbacks = Object.create(null);
    const catalogs = new Map();
    const languages = new Map();

    function read(name) {
        if (!catalogs.has(name)) {
            const url = new URL(encodeURIComponent(name) + '.json', folder);
            catalogs.set(name, fetch(url).then(response => response.ok ? response.json() : null).catch(() => null));
        }
        return catalogs.get(name);
    }

    const metadata = read('index').then(index => {
        if (Array.isArray(index?.languages)) index.languages.forEach(locale => files.add(locale));
        Object.assign(fallbacks, index?.fallbacks);
    });
    const english = read('en').then(defaults => {
        if (defaults) table.en = { ...table.en, ...defaults };
    });

    function resolve(language) {
        let locale = String(language || 'en').replace(/_/g, '-');
        try { locale = Intl.getCanonicalLocales(locale)[0] || 'en'; } catch {}
        const base = locale.split('-')[0];
        if (files.has(locale) || Object.hasOwn(fallbacks, locale)) return locale;
        return files.has(base) ? base : 'en';
    }

    async function load(language) {
        await metadata;
        const locale = resolve(language);
        if (!languages.has(locale)) {
            languages.set(locale, (async () => {
                const chain = [];
                const seen = new Set();
                let current = locale;
                while (current && current !== 'en' && !seen.has(current)) {
                    seen.add(current);
                    if (files.has(current)) chain.unshift(current);
                    current = fallbacks[current] || (current.includes('-') ? current.split('-')[0] : '');
                }
                const [, ...layers] = await Promise.all([english, ...chain.map(read)]);
                if (locale !== 'en') table[locale] = Object.assign({}, table.en, ...layers);
                return locale;
            })());
        }
        return languages.get(locale);
    }

    window.OmniWriteLanguages = { table, resolve, load, loaded: () => Object.keys(table) };
})();
