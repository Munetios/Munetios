'use strict';
/*
 * Domain ownership checks. An organization proves it controls a domain by publishing a TXT record:
 *   munetios-verification=<token>
 * on the domain itself. Lookups use the platform resolver (node:dns), and fall back to Cloudflare's
 * DNS-over-HTTPS JSON API where node:dns isn't available. Only the domain name is sent.
 */
const RECORD_PREFIX = 'munetios-verification=';
const DOMAIN = /^(?=.{4,253}$)(?:(?!-)[a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,63}$/;
// Munetios's own domains can never be claimed by an organization.
const RESERVED = ['munetios.com', 'ganetios.com', 'localhost', 'example.com', 'example.org', 'example.net'];

function normalizeDomain(value) {
    const domain = String(value || '').trim().toLowerCase().replace(/\.$/, '');
    if (!DOMAIN.test(domain)) return null;
    if (RESERVED.some(reserved => domain === reserved || domain.endsWith('.' + reserved))) return null;
    return domain;
}

async function dohTxt(domain, fetchImpl = globalThis.fetch) {
    const url = new URL('https://cloudflare-dns.com/dns-query');
    url.searchParams.set('name', domain);
    url.searchParams.set('type', 'TXT');
    const response = await fetchImpl(url, { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw Object.assign(new Error('dnsUnavailable'), { code: 'dnsUnavailable' });
    const body = await response.json();
    // Status 3 is NXDOMAIN: the domain has no records at all.
    if (body.Status === 3) return [];
    if (body.Status !== 0) throw Object.assign(new Error('dnsUnavailable'), { code: 'dnsUnavailable' });
    return (body.Answer || []).filter(answer => answer.type === 16).map(answer => String(answer.data).replace(/^"|"$/g, '').replace(/"\s*"/g, ''));
}

function createTxtResolver({ fetchImpl } = {}) {
    let nodeDns;
    try { nodeDns = require('node:dns').promises; } catch { nodeDns = null; }
    return async function resolveTxt(domain) {
        if (nodeDns?.resolveTxt) {
            try {
                return (await nodeDns.resolveTxt(domain)).map(parts => parts.join(''));
            } catch (error) {
                if (['ENODATA', 'ENOTFOUND', 'NXDOMAIN'].includes(error.code)) return [];
                if (!['ENOTIMP', 'ERR_METHOD_NOT_IMPLEMENTED', 'ECONNREFUSED'].includes(error.code) && error.code) throw Object.assign(new Error('dnsUnavailable'), { code: 'dnsUnavailable' });
            }
        }
        return dohTxt(domain, fetchImpl);
    };
}

async function verifyDomainToken(resolveTxt, domain, token) {
    const records = await resolveTxt(domain);
    return records.some(record => record.trim() === RECORD_PREFIX + token);
}

module.exports = { RECORD_PREFIX, normalizeDomain, createTxtResolver, verifyDomainToken, dohTxt };
