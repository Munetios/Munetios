/*!
 * New SuperVidPlayer language picker, <svp-language-picker>: on the sign-in and account pages. It's the only part of
 * SuperVidPlayer in a shadow root, so its styles are all here. Colors come from the page's theme.
 * Choosing a language saves it and loads the page again, like Language in the More menu.
 */
import { setLanguage } from "./svp-more.js";

const ui = window.MunetiosExpressive;
const languages = window.SVPLanguages; // NotComeOne has fewer, and doesn't load the page again
const STYLE = `
:host { display: block; position: relative; font: inherit; font-size: 18px; color: var(--mu-text); }
:host([hidden]), [hidden] { display: none !important; }
* { box-sizing: border-box; }
button { font: inherit; font-size: 18px; color: inherit; cursor: pointer; }
icon { display: inline-block; flex: none; width: 1em; height: 1em; font-size: 22px; background: currentColor; -webkit-mask: var(--mx-icon-src) center / contain no-repeat; mask: var(--mx-icon-src) center / contain no-repeat; }
#open { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 8px 18px; border: 1px solid var(--mu-border); border-radius: 28px; background: var(--mu-field); text-align: start; }
#open:hover, #open[aria-expanded="true"] { background: var(--mu-field-hover); }
#open span { display: grid; flex: 1; min-width: 0; line-height: 1.3; }
#open bdi { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
small { font-size: 18px; color: var(--mu-text-muted); }
:is(button, [role="option"]):focus-visible { outline: 2px solid var(--mu-accent); outline-offset: 2px; }
#list { position: absolute; z-index: 60; inset-inline: 0; bottom: calc(100% + 8px); max-height: min(420px, 60vh); margin: 0; padding: 8px; overflow-y: auto; border: 1px solid var(--mu-border); border-radius: 28px; background: var(--mu-glass); -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px); box-shadow: var(--mu-shadow); scrollbar-width: thin; scrollbar-color: var(--mu-accent) transparent; animation: in 0.18s ease both; }
#list::before { content: ""; position: sticky; display: block; }
#list.is-under { bottom: auto; top: calc(100% + 8px); }
[role="option"] { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; padding: 8px 16px; border-radius: 20px; background: color-mix(in srgb, var(--mu-bg) 50%, transparent); cursor: pointer; }
[role="option"] + [role="option"] { margin-top: 4px; }
[role="option"]:hover { background: var(--mu-field-hover); }
[role="option"][aria-selected="true"] { background: color-mix(in srgb, var(--mu-accent) 28%, transparent); }
[role="option"]:not([aria-selected="true"]) icon { visibility: hidden; }
@keyframes in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { #list { animation: none; } }
`;
const node = (tag, props = {}, children = []) => { const made = Object.assign(document.createElement(tag), props); made.append(...children); return made; };

class LanguagePicker extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    const open = node("button", { id: "open", type: "button" }, [ui.icon("languages"), node("span", {}, [node("small", { textContent: ui.t("language") }), node("bdi", { textContent: ui.localeName(languages.chosen()) })]), ui.icon("chevrons-up-down")]);
    open.setAttribute("aria-haspopup", "listbox");
    open.setAttribute("aria-expanded", "false");
    const list = node("div", { id: "list", hidden: true }, languages.list().map(([code, name]) => {
      const option = node("div", { tabIndex: -1, lang: code }, [node("bdi", { textContent: name }), ui.icon("check")]);
      option.dataset.value = code;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(code === languages.chosen()));
      return option;
    }));
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", ui.t("language"));
    root.append(node("style", { textContent: STYLE }), open, list);
    const options = [...list.querySelectorAll("[role=option]")];
    const show = (on, back = true) => {
      if (on === !list.hidden) return;
      list.hidden = !on;
      open.setAttribute("aria-expanded", String(on));
      if (on) {
        const box = open.getBoundingClientRect();
        list.classList.toggle("is-under", box.top < innerHeight - box.bottom);
        (options.find((option) => option.dataset.value === languages.chosen()) || options[0]).focus();
      } else if (back) open.focus();
    };
    open.addEventListener("click", (event) => show(event.isTrusted ? list.hidden : true)); // a script's click only opens it
    const choose = (option) => {
      show(false);
      if (option.dataset.value === languages.chosen()) return;
      Promise.resolve(setLanguage(option.dataset.value)).catch((error) => { console.error("SuperVidPlayer could not change the language", error); ui.toast(ui.t("svpSavePreferenceFailed"), { type: "error" }); });
    };
    list.addEventListener("click", (event) => { const option = event.target.closest("[role=option]"); if (option) choose(option); });
    document.addEventListener("svp-settings-change", () => {
      const code = languages.chosen();
      open.querySelector("bdi").textContent = ui.localeName(code);
      for (const option of options) option.setAttribute("aria-selected", String(option.dataset.value === code));
    });
    let typed = "", typedAt = 0;
    list.addEventListener("keydown", (event) => {
      const at = options.indexOf(root.activeElement);
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: options.length - 1 }[event.key];
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); show(false); }
      else if (event.key === "Tab") show(false, false);
      else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(options[at]); }
      else if (to !== undefined) { event.preventDefault(); options[Math.max(0, Math.min(options.length - 1, to))].focus(); }
      else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
        typed = (Date.now() - typedAt < 900 ? typed : "") + event.key.toLocaleLowerCase();
        typedAt = Date.now();
        options.find((option) => option.textContent.toLocaleLowerCase().startsWith(typed))?.focus();
      }
    });
    if (!/notcomeone/i.test(navigator.userAgent)) document.addEventListener("pointerdown", (event) => { if (!event.composedPath().includes(this)) show(false, false); }, true);
  }
}
if (!customElements.get("svp-language-picker")) customElements.define("svp-language-picker", LanguagePicker);
