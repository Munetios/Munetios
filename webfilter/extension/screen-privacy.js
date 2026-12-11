/*!
 * Munetios WebFilter extension: screen privacy check (every frame)
 * A screen frame is only captured when no frame of the page has a password field or another
 * sensitive input: one-time codes, payment cards, security codes, bank or tax numbers, PINs.
 * Pages with plugins, fenced frames or frames we can't inspect are skipped too.
 */
(() => {
  "use strict";

  // Words that mark a sensitive field when they appear in its name, id, label or placeholder.
  const SENSITIVE_WORDS = [
    "passw", "passwd", "passcode", "one-time-code", "otp", "2fa", "mfa", "verification code", "security code",
    "cvv", "cvc", "csc", "cardnum", "card-num", "card_num", "card number", "ccnum", "cc-num", "creditcard", "credit-card", "credit card",
    "expiry", "exp-date", "ssn", "social security", "socialsecurity", "social-security", "iban", "routing", "accountnumber",
    "account-number", "account_number", "account number", "taxid", "tax-id", "tax_id", "national id", "nationalid", "passport",
  ];
  const fieldSelectors = word => ["name", "id", "aria-label", "placeholder"].map(attr => `input[${attr}*="${word}" i], [role="textbox"][${attr}*="${word}" i]`);
  const credential = [
    'input[type="password" i]', 'input[autocomplete*="password" i]', 'input[autocomplete~="one-time-code" i]',
    'input[autocomplete*="cc-" i]', 'input[autocomplete*="transaction-" i]',
    'input[name="pwd" i]', 'input[id="pwd" i]', 'input[name="pin" i]', 'input[id="pin" i]',
    'input[style*="text-security" i]', 'object', 'embed', 'fencedframe',
    ...SENSITIVE_WORDS.flatMap(fieldSelectors),
  ].join(",");
  const SENSITIVE_VALUE = new RegExp(["passw", "one-time-code", "text-security", "^pwd$", "^pin$", "cc-", "transaction-"]
    .concat(SENSITIVE_WORDS.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("|"), "i");
  const roots = new WeakSet();
  let revision = 0;
  let privatePage = false;
  const observer = new MutationObserver(checkChanges);
  const options = {
    subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true,
    attributeFilter: ["type", "autocomplete", "role", "aria-label", "placeholder", "name", "id", "style", "class", "src", "srcdoc"],
  };

  function inspect(root) {
    if (privatePage) return;
    const opaqueFrame = frame => frame.matches?.("iframe[src], frame[src]") &&
      !/^(https?:|about:blank$|about:srcdoc$)/i.test(frame.src);
    if (root.matches?.(credential) || root.querySelector?.(credential) ||
        opaqueFrame(root) || [...(root.querySelectorAll?.("iframe[src], frame[src]") || [])].some(opaqueFrame) ||
        [...(root.querySelectorAll?.("input") || [])].some(input => {
          const mask = getComputedStyle(input).webkitTextSecurity;
          return mask && mask !== "none";
        })) {
      privatePage = true;
      return;
    }
    const findShadow = element => {
      if (!(element instanceof HTMLElement)) return;
      const shadow = chrome.dom.openOrClosedShadowRoot(element);
      if (!shadow) return;
      if (!roots.has(shadow)) {
        roots.add(shadow);
        observer.observe(shadow, options);
        revision++;
      }
      inspect(shadow);
    };
    findShadow(root);
    for (const element of root.querySelectorAll?.("*") || []) {
      findShadow(element);
      if (privatePage) break;
    }
  }

  function checkChanges(records) {
    if (!records.length || privatePage) return;
    // Only invalidation-relevant changes should disrupt a capture.
    const significant = records.filter(record => record.type === "childList"
      ? [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === Node.ELEMENT_NODE)
      : record.type === "characterData"
        ? record.target.parentElement?.closest("input, textarea, [contenteditable], [role='textbox']") != null
        : record.type === "attributes");
    if (!significant.length) return;
    revision++;
    for (const record of significant) {
      if (record.type === "attributes" && record.target.matches("input, [role='textbox']")) {
        const oldValue = record.oldValue || "";
        if (record.target.matches(credential) || SENSITIVE_VALUE.test(oldValue)) {
          privatePage = true;
          return;
        }
      }
      for (const node of record.addedNodes) inspect(node);
      for (const node of record.removedNodes) inspect(node);
    }
  }

  observer.observe(document, options);
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== "mwf:screen-privacy" || sender.id !== chrome.runtime.id) return;
    checkChanges(observer.takeRecords());
    if (document.readyState !== "complete") { respond(null); return; }
    inspect(document);
    respond(privatePage ? null : revision);
  });
})();
