// Phishing detection: rules that recognize messages imitating a company to collect passwords, payments, or codes.
// Everything here is deterministic and runs on Munetios servers; the optional AI check is in ai-spam.js.
// No single sign is enough to send a message to Spam at the standard sensitivity: signs add up.
import { domainOf, htmlToText, normalizeEmail } from "./util.js";

// Reasons that mean a message looks like phishing, and not just unwanted mail.
export const PHISHING_REASONS = new Set(["brandImpersonation", "lookalikeDomain", "credentialRequest", "passwordForm", "hiddenLinkAddress", "loginOnFreeHost", "spoofedInternalSender", "aiPhishing"]);

// Companies that phishing often imitates, with the domains they really send from. "common" marks names that are also
// ordinary words or surnames: those only count next to a word like "support" or "security".
const BRANDS = [
    { name: "munetios", domains: ["munetios.com"] }, { name: "ganetios", domains: ["ganetios.com"] },
    { name: "paypal", domains: ["paypal.com"] }, { name: "microsoft", domains: ["microsoft.com", "microsoftonline.com", "office.com", "office365.com", "azure.com", "microsoftsupport.com"] },
    { name: "office365", domains: ["microsoft.com", "microsoftonline.com", "office.com", "office365.com"] }, { name: "outlook", domains: ["microsoft.com", "outlook.com", "office.com"] },
    { name: "onedrive", domains: ["microsoft.com", "onedrive.com", "live.com"] }, { name: "sharepoint", domains: ["microsoft.com", "sharepoint.com", "sharepointonline.com"] },
    { name: "google", domains: ["google.com", "withgoogle.com", "googlemail.com"] }, { name: "gmail", domains: ["google.com", "gmail.com"] },
    { name: "apple", domains: ["apple.com", "icloud.com"], common: true }, { name: "icloud", domains: ["apple.com", "icloud.com"] },
    { name: "amazon", domains: ["amazon.com", "amazonaws.com", "amazonses.com", "amazon.jobs", "amazonservices.com"] }, { name: "netflix", domains: ["netflix.com"] },
    { name: "facebook", domains: ["facebook.com", "facebookmail.com", "meta.com", "fb.com"] }, { name: "instagram", domains: ["instagram.com", "facebookmail.com"] },
    { name: "whatsapp", domains: ["whatsapp.com", "facebookmail.com"] }, { name: "linkedin", domains: ["linkedin.com"] }, { name: "tiktok", domains: ["tiktok.com"] },
    { name: "docusign", domains: ["docusign.com", "docusign.net"] }, { name: "dropbox", domains: ["dropbox.com", "dropboxmail.com"] }, { name: "adobe", domains: ["adobe.com", "adobesign.com"] },
    { name: "coinbase", domains: ["coinbase.com"] }, { name: "binance", domains: ["binance.com"] }, { name: "metamask", domains: ["metamask.io"] },
    { name: "steam", domains: ["steampowered.com", "steamcommunity.com"], common: true }, { name: "roblox", domains: ["roblox.com"] }, { name: "discord", domains: ["discord.com", "discordapp.com"], common: true },
    { name: "dhl", domains: ["dhl.com", "dhl-news.com"] }, { name: "fedex", domains: ["fedex.com"] }, { name: "ups", domains: ["ups.com", "upsemail.com"], common: true }, { name: "usps", domains: ["usps.com", "usps.gov"] },
    { name: "wellsfargo", domains: ["wellsfargo.com"] }, { name: "bankofamerica", domains: ["bankofamerica.com", "bofa.com"] }, { name: "chase", domains: ["chase.com", "jpmorgan.com"], common: true },
    { name: "citibank", domains: ["citi.com", "citibank.com"] }, { name: "capitalone", domains: ["capitalone.com"] }, { name: "americanexpress", domains: ["americanexpress.com", "aexp.com"] },
    { name: "santander", domains: ["santander.com"] }, { name: "hsbc", domains: ["hsbc.com"] }, { name: "irs", domains: ["irs.gov"] },
];

// Words around a company name in a sender name or in a look-alike domain, as in "PayPal Security Team" or paypal-verify.com.
const NAME_WORDS = new Set(["support", "security", "secure", "team", "service", "services", "account", "accounts", "billing", "payment", "payments", "help", "helpdesk", "desk", "center", "centre", "alert", "alerts", "notification", "notifications", "notice",
    "customer", "care", "inc", "llc", "the", "online", "verification", "verify", "update", "updates", "department", "bank", "admin", "administrator", "official", "id", "login", "signin", "delivery", "refund", "refunds",
    "soporte", "seguridad", "cuenta", "servicio", "equipo", "banco", "segurança", "suporte", "conta", "sécurité", "assistance", "compte", "équipe", "sicherheit", "konto", "sicurezza", "assistenza"]);
const DOMAIN_WORDS = new Set(["login", "signin", "logon", "secure", "security", "verify", "verification", "account", "accounts", "support", "update", "billing", "payment", "payments", "help", "helpdesk", "alert", "alerts",
    "confirm", "recovery", "recover", "unlock", "refund", "wallet", "auth", "id", "password", "notice", "customer", "delivery", "tracking", "parcel", "online", "web"]);

// Asking for a password, payment details, an identity check, or a code, in the languages Munetios supports.
const CREDENTIALS = [
    /\b(?:verify|confirm|validate|update|re-?activate|restore|unlock|re-?enter|provide|submit|review)\b[^.!?\n]{0,40}\b(?:your|the)\b[^.!?\n]{0,30}\b(?:account|password|passcode|identity|log-?in|sign-?in|credentials|payment|billing|card|bank|wallet|mailbox|social security|ssn|recovery phrase|seed phrase)\b/i,
    /\b(?:your|the)\b[^.!?\n]{0,20}\b(?:password|mailbox|account)\b[^.!?\n]{0,30}\b(?:expires?|expired|will expire|is about to expire)\b/i,
    /\b(?:log ?in|sign ?in|click (?:here|below)|follow the link)\b[^.!?\n]{0,40}\b(?:to|and)\b[^.!?\n]{0,20}\b(?:verify|confirm|restore|unlock|keep|avoid|re-?activate|release)\b/i,
    /(?:verifi(?:que|ca|car)|confirm(?:e|a|ar)|actuali(?:ce|za|zar)|valid(?:e|a|ar))[^.!?\n]{0,40}(?:su|tu|sus|tus)\s[^.!?\n]{0,25}(?:cuenta|contraseña|identidad|datos|pago|tarjeta)/i,
    /(?:vérifi(?:ez|er)|confirm(?:ez|er)|mett(?:ez|re) à jour|valid(?:ez|er))[^.!?\n]{0,40}(?:votre|vos)\s[^.!?\n]{0,25}(?:compte|mot de passe|identité|informations|coordonnées|paiement|carte)/i,
    /(?:bestätigen|verifizieren|aktualisieren|überprüfen)[^.!?\n]{0,40}(?:ihr|ihre|ihren|dein|deine|deinen)\s[^.!?\n]{0,25}(?:konto|passwort|kennwort|identität|daten|zahlungs\p{L}*|karte)/iu,
    /(?:ihr|ihre|dein|deine)\s[^.!?\n]{0,25}(?:konto|passwort|kennwort|identität|daten)[^.!?\n]{0,40}(?:bestätigen|verifizieren|aktualisieren|überprüfen)/i,
    /(?:verific(?:a|hi|are)|conferm(?:a|i|are)|aggiorn(?:a|i|are))[^.!?\n]{0,40}(?:tuo|tua|tuoi|suo|sua|suoi)\s[^.!?\n]{0,25}(?:account|conto|password|identità|dati|pagamento|carta)/i,
    /(?:verifi(?:que|car)|confirm(?:e|ar)|atuali(?:ze|zar)|valid(?:e|ar))[^.!?\n]{0,40}(?:sua|seu|seus|suas)\s[^.!?\n]{0,25}(?:conta|senha|palavra-passe|identidade|dados|pagamento|cartão)/i,
    /(?:验证|確認|确认|驗證|更新|核实|核實)[^。！？\n]{0,12}(?:账户|帳戶|账号|帳號|密码|密碼|身份|付款|银行卡|銀行卡)/,
    /(?:계정|비밀번호|본인|결제\s?정보|카드\s?정보)[^.!?\n]{0,12}(?:확인|인증|업데이트)/,
    /(?:تأكيد|تحقق من|التحقق من|تحديث)[^.!?؟\n]{0,20}(?:حسابك|كلمة المرور|هويتك|بيانات الدفع|بطاقتك)/,
    /(?:खाता|खाते|पासवर्ड|पहचान|भुगतान)[^.!?।\n]{0,25}(?:सत्यापित|पुष्टि|अपडेट)/,
];
// Pressure: a threat or a short deadline.
const THREATS = [
    /\b(?:suspend(?:ed)?|locked|restricted|limited|disabled|deactivated|terminated|closed)\b[^.!?\n]{0,60}\b(?:account|access|mailbox|service)\b|\b(?:account|access|mailbox|service)\b[^.!?\n]{0,60}\b(?:suspend(?:ed)?|locked|restricted|limited|disabled|deactivated|terminated|closed)\b/i,
    /\b(?:unusual|suspicious|unauthori[sz]ed)\b[^.!?\n]{0,30}\b(?:activity|sign-?in|log-?in|transaction|access|attempt)\b/i,
    /\bwithin (?:the next )?(?:\d{1,2}|twenty-four|forty-eight) ?(?:hours?|hrs?)\b|\b(?:final|last) (?:notice|warning|reminder)\b|\bimmediate(?:ly)? (?:action|attention)\b/i,
    /(?:cuenta|acceso)[^.!?\n]{0,40}(?:suspendid|bloquead|limitad|desactivad)|(?:compte|accès)[^.!?\n]{0,40}(?:suspendu|bloqué|limité|désactivé)|(?:konto|zugang)[^.!?\n]{0,40}(?:gesperrt|eingeschränkt|deaktiviert)/i,
    /(?:account|conto|accesso)[^.!?\n]{0,40}(?:sospes|bloccat|limitat|disattivat)|(?:conta|acesso)[^.!?\n]{0,40}(?:suspens|bloquead|limitad|desativad)/i,
    /(?:账户|帳戶|账号|帳號)[^。！？\n]{0,15}(?:冻结|凍結|停用|暂停|暫停|锁定|鎖定)|계정[^.!?\n]{0,15}(?:정지|잠금|잠겼|제한|차단)|(?:تعليق|إيقاف|قفل|تقييد) حسابك|खात[ाे][^.!?।\n]{0,20}(?:निलंबित|बंद|ब्लॉक|लॉक)/,
];

// Services where anyone can publish a page or a form for free.
const FREE_HOSTS = ["web.app", "firebaseapp.com", "pages.dev", "workers.dev", "r2.dev", "netlify.app", "vercel.app", "github.io", "glitch.me", "weebly.com", "weeblysite.com", "wixsite.com", "wixstudio.com", "blogspot.com", "webflow.io",
    "square.site", "000webhostapp.com", "godaddysites.com", "forms.gle", "jotform.com", "typeform.com", "ngrok.io", "ngrok-free.app", "trycloudflare.com", "ipfs.io", "dweb.link", "azurewebsites.net", "web.core.windows.net", "herokuapp.com", "carrd.co"];
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "aol.com", "icloud.com", "proton.me", "protonmail.com", "gmx.com", "gmx.de", "gmx.net", "mail.com", "mail.ru", "yandex.com", "yandex.ru", "zoho.com", "tutanota.com", "qq.com", "163.com"]);
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "gob", "ac", "edu", "or", "ne", "go"]);

const isOrUnder = (host, domain) => host === domain || host.endsWith("." + domain);

// The part of a host name its owner registered: "mail.shop.example.co.uk" → "example.co.uk".
export function registeredDomain(host) {
    const labels = String(host || "").toLowerCase().replace(/\.$/, "").split(".");
    const size = labels.length > 2 && labels.at(-1).length === 2 && SECOND_LEVEL.has(labels.at(-2)) ? 3 : 2;
    return labels.slice(-size).join(".");
}

// Decodes a "xn--" label (RFC 3492) so look-alike letters can be compared.
export function decodePunycode(label) {
    if (!label.startsWith("xn--")) return label;
    const input = label.slice(4);
    const split = input.lastIndexOf("-");
    const output = split > 0 ? [...input.slice(0, split)].map(character => character.codePointAt(0)) : [];
    let n = 128, i = 0, bias = 72;
    for (let index = split > 0 ? split + 1 : 0; index < input.length;) {
        const start = i;
        for (let weight = 1, k = 36; ; k += 36) {
            const code = input.charCodeAt(index++);
            const digit = code >= 97 && code <= 122 ? code - 97 : code >= 48 && code <= 57 ? code - 22 : -1;
            if (digit < 0) return label;
            i += digit * weight;
            const threshold = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
            if (digit < threshold) break;
            weight *= 36 - threshold;
        }
        const length = output.length + 1;
        let delta = start === 0 ? Math.floor(i / 700) : (i - start) >> 1;
        delta += Math.floor(delta / length);
        let k = 0;
        while (delta > 455) { delta = Math.floor(delta / 35); k += 36; }
        bias = k + Math.floor(36 * delta / (delta + 38));
        n += Math.floor(i / length);
        i %= length;
        if (n > 0x10ffff) return label;
        output.splice(i++, 0, n);
    }
    return String.fromCodePoint(...output);
}

const CONFUSABLE = { а: "a", ɑ: "a", α: "a", с: "c", ϲ: "c", ԁ: "d", е: "e", ε: "e", ɡ: "g", һ: "h", і: "i", ı: "i", ι: "i", ј: "j", к: "k", κ: "k", ӏ: "l", м: "m", п: "n", ո: "n", о: "o", ο: "o", σ: "o", р: "p", ρ: "p", ԛ: "q", г: "r", ѕ: "s", т: "t", τ: "t", υ: "u", ս: "u", ν: "v", ѵ: "v", ԝ: "w", ω: "w", х: "x", χ: "x", у: "y", γ: "y" };
const INVISIBLE = /[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;
// Replaces letters from other alphabets, accents, and full-width forms with the Latin letters they imitate.
const latin = value => [...String(value || "").normalize("NFKC").toLowerCase().replace(INVISIBLE, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")].map(character => CONFUSABLE[character] || character).join("");
// Every plain reading of a name written with digits or letter pairs: "paypa1" → "paypal", "rnicrosoft" → "microsoft".
function readings(value) {
    const base = latin(value).replace(/0/g, "o").replace(/3/g, "e").replace(/5/g, "s").replace(/4/g, "a").replace(/vv/g, "w");
    const out = new Set([latin(value)]);
    for (const text of [base, base.replace(/rn/g, "m")]) { out.add(text.replace(/1/g, "l")); out.add(text.replace(/1/g, "i")); }
    return out;
}

// True for a company's own domains, including its country versions (paypal.co.uk, amazon.de).
function ownsDomain(brand, host) {
    if (brand.domains.some(domain => isOrUnder(host, domain))) return true;
    const [label, ...suffix] = registeredDomain(host).split(".");
    return label === brand.name && suffix.at(-1)?.length === 2;
}

// The company a sender name claims to be: the name alone, or with only words like "Support" or "Security Team" around it.
function claimedBrand(name) {
    const words = latin(name).replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
    const rest = words.filter(word => !NAME_WORDS.has(word));
    if (!rest.length) return null;
    const names = readings(rest.join(""));
    return BRANDS.find(brand => names.has(brand.name) && (!brand.common || rest.length < words.length)) || null;
}

// True when a host is made to look like a company's: paypa1.com, paypal-verify.com, or paypal.com.example.ru.
export function isLookalikeHost(host) {
    const value = String(host || "").toLowerCase().replace(/\.$/, "");
    if (!value.includes(".") || BRANDS.some(brand => ownsDomain(brand, value))) return false;
    const registered = registeredDomain(value);
    const prefix = value.slice(0, -registered.length);
    const raw = registered.split(".")[0];
    const label = decodePunycode(raw);
    const names = readings(label);
    const tokens = label.split("-").filter(Boolean);
    return BRANDS.some(brand => {
        if (brand.domains.some(domain => ("." + prefix).includes("." + domain + "."))) return true;
        if (names.has(brand.name)) return raw !== brand.name;
        if (tokens.length > 1 && tokens.some(token => readings(token).has(brand.name)) && tokens.some(token => DOMAIN_WORDS.has(token))) return true;
        return !brand.common && [...names].some(name => (name.startsWith(brand.name) && DOMAIN_WORDS.has(name.slice(brand.name.length))) || (name.endsWith(brand.name) && DOMAIN_WORDS.has(name.slice(0, -brand.name.length))));
    });
}

const parseUrl = value => { try { const url = new URL(value); return /^https?:$/.test(url.protocol) ? url : null; } catch { return null; } };

// Web addresses in links and in plain text.
export function messageUrls(links, text) {
    const urls = [];
    for (const value of [...links.map(link => link.href), ...(String(text || "").match(/https?:\/\/[^\s<>"')\]]+/gi) || [])]) {
        const url = parseUrl(value);
        if (url) urls.push(url);
    }
    return urls;
}

// The readable text of a message, from both its plain and HTML versions (phishing sometimes only fills in one).
export const messageText = parsed => ((parsed.text || "") + "\n" + htmlToText(parsed.html)).replace(INVISIBLE, "");

// Returns the points and reasons for each sign of phishing. links comes from extractLinks(); auth from authResults().
export function phishingSigns(parsed, { links, auth }) {
    const signs = [];
    const add = (points, reason) => signs.push({ points, reason });
    const from = normalizeEmail(parsed.from?.address);
    const senderDomain = domainOf(from);
    const text = messageText(parsed);
    const content = (parsed.subject || "") + "\n" + text;
    const html = String(parsed.html || "");
    const urls = messageUrls(links, text);
    const hosts = urls.map(url => url.hostname.toLowerCase());

    const brand = claimedBrand(parsed.from?.name);
    const impersonates = Boolean(brand && senderDomain && !ownsDomain(brand, senderDomain));
    if (impersonates) add(3, "brandImpersonation");
    const lookalike = isLookalikeHost(senderDomain) || hosts.some(isLookalikeHost);
    if (lookalike) add(3.5, "lookalikeDomain");

    const htmlFile = (parsed.attachments || []).some(item => /\.(?:html?|xhtml|shtml|mht|mhtml)$/i.test(item.filename || ""));
    // A verified sender linking only to its own site is an ordinary account message, unless it's posing as someone else.
    const ownLinksOnly = auth.dmarc === "pass" && hosts.every(host => registeredDomain(host) === registeredDomain(senderDomain));
    const asks = CREDENTIALS.some(pattern => pattern.test(content));
    const threatens = THREATS.some(pattern => pattern.test(content));
    if (asks && (hosts.length || htmlFile) && (impersonates || lookalike || htmlFile || !ownLinksOnly)) {
        add(impersonates || lookalike ? 4 : 2, "credentialRequest");
        if (threatens) add(1.5, "urgentThreat");
    }
    if ((asks || impersonates) && hosts.some(host => FREE_HOSTS.some(domain => isOrUnder(host, domain)))) add(2, "loginOnFreeHost");
    if (/<input\b[^>]*\btype\s*=\s*["']?password/i.test(html)) add(4, "passwordForm");
    if (urls.some(url => url.username && /[.@]|%40/i.test(url.username))) add(3, "hiddenLinkAddress");
    if (htmlFile) add(2, "webPageAttachment");
    const replyTo = domainOf(parsed.replyTo?.[0]?.address);
    if (replyTo && senderDomain && FREE_MAIL.has(replyTo) && !FREE_MAIL.has(senderDomain)) add(1.5, "replyToMismatch");
    return signs;
}
