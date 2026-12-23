/*
 * SuperVidPlayer inside a document. The player loads as soon as it is on the page; there is no click-to-load step.
 *   <supervidplayer-embed video-id="..." video-title="..."></supervidplayer-embed>
 */
(() => {
  "use strict";
  if (customElements.get("supervidplayer-embed")) return;
  const HOME = "https://supervidplayer.net";
  const validId = (value) => /^[a-z0-9_-]+$/i.test(value || "");
  // A development copy uses its own player. Every published site uses supervidplayer.net.
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\]|supervidplayer\.net)$/.test(location.hostname);
  function address(id) {
    const url = new URL("/supervidplayer/embed/", local ? location.origin : HOME);
    url.searchParams.set("v", id);
    return url.href;
  }
  // Accepts a watch link, a share or embed link, a whole embed code, or just the video's ID.
  function videoId(value) {
    let text = String(value || "").trim();
    const code = /<iframe\b[^>]*\ssrc\s*=\s*["']([^"']+)["']/i.exec(text);
    if (code) text = code[1].replaceAll("&amp;", "&");
    if (validId(text) && !/^(?:www|video)$/i.test(text)) return text;
    let url;
    try { url = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text.replace(/^\/+/, "")); } catch { return null; }
    // supervidplayer.net is the player's own site; links from video.munetios.com name the same videos.
    const own = /^(?:(?:www|studio)\.)?supervidplayer\.net$/.test(url.hostname) || url.hostname === "video.munetios.com";
    if (!(own || url.hostname === "munetios.com" || url.hostname.endsWith(".munetios.com") || url.host === location.host)) return null;
    if (!own && !/^\/supervidplayer(?:\/|$)/.test(url.pathname)) return null;
    const id = url.searchParams.get("v") || url.searchParams.get("video") || new URLSearchParams(url.hash.replace(/^#[^?]*\?/, "")).get("v");
    return validId(id) ? id : null;
  }
  class SuperVidPlayerEmbed extends HTMLElement {
    static observedAttributes = ["video-id", "video-title"];
    connectedCallback() { this.render(); }
    attributeChangedCallback() { if (this.isConnected) this.render(); }
    render() {
      const id = this.getAttribute("video-id");
      const root = this.shadowRoot || this.attachShadow({ mode: "open" });
      if (!root.firstChild) {
        const style = document.createElement("style");
        style.textContent = ":host{display:block;width:100%;max-width:100%;aspect-ratio:16/9;overflow:hidden;border-radius:inherit}iframe{display:block;width:100%;height:100%;border:0;border-radius:inherit}";
        root.append(style);
      }
      let frame = root.querySelector("iframe");
      if (!validId(id)) { frame?.remove(); return; }
      if (!frame) {
        frame = document.createElement("iframe");
        frame.allow = "autoplay; fullscreen; picture-in-picture; encrypted-media";
        frame.allowFullscreen = true;
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        frame.loading = "eager";
      }
      frame.title = this.getAttribute("video-title") || "SuperVidPlayer";
      const source = address(id);
      if (frame.src !== source) frame.src = source;
      if (!frame.isConnected) root.append(frame);
    }
  }
  customElements.define("supervidplayer-embed", SuperVidPlayerEmbed);
  window.SuperVidPlayerEmbed = { videoId, address };
})();
