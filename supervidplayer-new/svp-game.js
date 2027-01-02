/*!
 * New SuperVidPlayer: a game's page, /explore?topic=game&game=minecraft (and &show=shorts, popular, recommended, playlists,
 * recent or about). svp-explore.js opens it. It isn't a topic of Explore, so it has its own tabs instead of Explore's.
 *
 * All of a game's tabs are one page: the banner stays, and a tab keeps what it loaded. The description comes from
 * supervidplayer/games/about/, in the languages its publisher wrote it in. In the others, the page writes one from the facts.
 */
import { gameArt, gameFollowButton, guestFollowsGame } from "./svp-game-follow.js";
import { listCard } from "./svp-playlists.js";
import { bone, count, el, goes, lines, openShare, own, picture, textButton, videoCard, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);

export const GAME_TABS = {
  videos: { icon: "play", label: "svpVideos" },
  shorts: { icon: "zap", label: "shorts" },
  popular: { icon: "flame", label: "svpGmPopular" },
  recommended: { icon: "sparkles", label: "svpChRecommended" },
  playlists: { icon: "list-video", label: "playlists" },
  recent: { icon: "clock", label: "svpGmRecent" },
  about: { icon: "info", label: "svpChAbout" },
};
const TAGS_SHOWN = 8; // in the banner, until all of them are asked for
const PLATFORMS = { windows: "Windows", mac: "macOS", linux: "Linux" };
const MODES = { single: "svpGmSingle", multi: "svpGmMulti", coop: "svpGmCoop" };

/* ------------------------------------------------------------- words */
const PARENTS = { "es-US": "es-419", "es-MX": "es-419", "es-ES": "es-419", "fr-CA": "fr-FR", "pt-PT": "pt-BR" };
/** The one in this language, or in the closest one. */
const inLanguage = (texts = {}) => texts[ui.locale] || texts[PARENTS[ui.locale]] || (ui.locale.startsWith("en") && texts["en-US"]) || "";
export const tagName = (tag) => inLanguage(tag.names) || tag.names?.["en-US"] || "";
export const tagAddress = (tag) => pages.explore({ topic: "games", tag: tag.id });
function listed(names, type = "conjunction") {
  try { if (Intl.ListFormat.supportedLocalesOf(ui.locale).length) return new Intl.ListFormat(ui.locale, { type }).format(names); } catch { /* below */ }
  return names.join(", ");
}
/** Developer and year, for a card. */
export const gameFacts = (game) => [game.year, game.developers?.length ? listed(game.developers) : ""].filter(Boolean).join(" · ");
/** The game that a copied, community-made or fan-made one comes from, as a link to its page. */
function originalOf({ original }) {
  if (!original) return null;
  return original.open ? goes(el("a", "svp-gm-original", own(original.title)), pages.explore({ topic: "game", game: original.id })) : own(original.title);
}
function written(game, facts) {
  return [
    facts.original ? t(facts.kind === "gdps" ? "svpGmGdps" : "svpGmBased", { game: game.title, original: facts.original.title }) : "",
    facts.developers.length ? t("svpGmBy", { game: game.title, developer: listed(facts.developers) }) : "",
    facts.year ? t("svpGmCame", { year: facts.year }) : "",
    facts.tags.length ? t("svpGmLike", { tags: listed(facts.tags.slice(0, 4).map(tagName)) }) : "",
  ].filter(Boolean).join(" ");
}
async function describe(view, game, facts) {
  let texts = {};
  try {
    const response = await fetch(`/supervidplayer/games/about/${encodeURIComponent(game.id)}.json`, { signal: AbortSignal.any([view.life.signal, AbortSignal.timeout(15000)]) });
    if (response.ok) texts = await response.json();
  } catch (error) { if (!view.life.signal.aborted) console.error("SuperVidPlayer could not load the game’s description", error); }
  return inLanguage(texts) || written(game, facts);
}

/* ------------------------------------------------------------- the banner */
function tagChip(tag) {
  const chip = goes(el("a", "mx-chip svp-gm-tag", own(tagName(tag))), tagAddress(tag));
  chip.setAttribute("data-mu-press", "");
  return chip;
}
function tagRow(tags) {
  const chips = tags.map(tagChip);
  const row = el("div", "svp-gm-tags", chips);
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", t("svpGmTags"));
  if (tags.length <= TAGS_SHOWN + 1) return row;
  const more = textButton("mx-chip svp-gm-tag", "plus", "");
  const draw = (open) => {
    chips.forEach((chip, index) => { chip.hidden = !open && index >= TAGS_SHOWN; });
    more.setAttribute("aria-expanded", String(open));
    more.querySelector("icon").replaceWith(ui.icon(open ? "minus" : "plus"));
    wordsOf(more).textContent = t(open ? "svpGmFewerTags" : "svpGmMoreTags");
  };
  more.addEventListener("click", () => draw(more.getAttribute("aria-expanded") !== "true"));
  row.append(more);
  draw(false);
  return row;
}
const fact = (icon, label, value) => el("div", "svp-gm-fact", [ui.icon(icon), el("dt", "", label), el("dd", "", value)]);
function heading(text) {
  const title = el("h1", "", text);
  title.id = "svpExploreTitle";
  title.tabIndex = -1;
  return title;
}
/** Only for someone who came from Explore: from a channel, a video or a link there's no list to go back to. */
const fromGames = () => pages.openedFrom() === "explore";
function drawBack() { for (const back of document.querySelectorAll(".svp-gm-back")) back.hidden = !fromGames(); }
document.addEventListener("svp-route-change", drawBack);
addEventListener("popstate", drawBack);
function backLink() {
  const back = goes(el("a", "mx-btn svp-gm-back", [ui.icon("arrow-left"), el("span", "", t("svpGmAllGames"))]), pages.explore({ topic: "games" }));
  back.setAttribute("data-mu-press", "");
  back.hidden = !fromGames();
  return back;
}
const icon = (game) => el("span", "svp-ex-game-icon", picture(gameArt(game?.icon), () => ui.icon("gamepad-2")));
function art(game) {
  const image = () => picture(gameArt(game?.banner), () => el("span"));
  const box = el("div", "svp-gm-art", [el("div", "svp-gm-glow", image()), el("div", "svp-gm-picture", image())]);
  box.setAttribute("aria-hidden", "true");
  return box;
}
function drawUnknown(hero) {
  hero.classList.remove("is-bone");
  hero.replaceChildren(art(null), backLink(), el("div", "svp-gm-top", [icon(null), el("div", "svp-gm-name", heading(t("svpGame")))]));
}
function drawHero(view, hero, data) {
  const { game, facts, following } = data;
  let { followers } = data;
  const amount = el("span");
  const draw = () => { amount.textContent = new Intl.NumberFormat(ui.locale).format(followers); };
  draw();
  const follow = gameFollowButton(game, following || guestFollowsGame(game.id), (on) => {
    if (!settings.signedIn()) return; // the count is of accounts
    followers = data.followers = Math.max(0, followers + (on ? 1 : -1));
    draw();
  });
  const share = textButton("mx-btn", "share-2", t("share"));
  share.addEventListener("click", () => openShare(null, share, 0, { link: new URL(pages.explore({ topic: "game", game: game.id }), location.origin).href, title: game.title, by: gameFacts(game), art: icon(game) }));
  const about = el("p", "svp-gm-about", lines("is-title", "is-short"));
  hero.classList.remove("is-bone");
  hero.replaceChildren(
    art(game), backLink(),
    el("div", "svp-gm-top", [icon(game), el("div", "svp-gm-name", [heading(own(game.title)), el("div", "svp-gm-actions", [follow, share])])]),
    el("dl", "svp-gm-facts", [
      facts.year ? fact("calendar", t("svpGmYear"), String(facts.year)) : null,
      facts.developers.length ? fact("code-xml", t("svpGmDeveloper"), own(listed(facts.developers))) : null,
      facts.original ? fact("gamepad-2", t("svpGmOriginal"), originalOf(facts)) : null,
      fact("users", t("followers"), amount),
    ]),
    about,
    ...(facts.tags.length ? [tagRow(facts.tags)] : []),
  );
  ui.enhance(hero);
  data.description.then((text) => { about.replaceChildren(own(text)); about.hidden = !text; });
}

/* ------------------------------------------------------------- About */
function drawAbout(view, panel, data, kit) {
  const { game, facts, similar } = data;
  const card = (...children) => el("section", "svp-gm-card liquid-glass", children);
  const title = (name, text) => el("h2", "", [ui.icon(name), el("span", "", text)]);
  const about = el("p", "svp-gm-long");
  const words = card(title("info", t("svpChAbout")), about);
  data.description.then((text) => { about.replaceChildren(own(text)); words.hidden = !text; });
  const source = /^https:\/\//.test(game.source || "") && !game.source.includes("/watch?") ? el("a", "mx-btn svp-gm-store", [ui.icon("external-link"), el("span", "", t("svpGmStore"))]) : null;
  if (source) Object.assign(source, { href: game.source, target: "_blank", rel: "noopener noreferrer" });
  const age = Number(game.minimumAge);
  const list = el("dl", "svp-gm-list", [
    [t("svpGmDeveloper"), facts.developers.length && own(listed(facts.developers))],
    [t("svpGmOriginal"), originalOf(facts)],
    [t("svpGmPublisher"), facts.publishers.length && own(listed(facts.publishers))],
    [t("svpGmYear"), facts.year && String(facts.year)],
    [t("svpGmPlatforms"), facts.platforms.length && listed(facts.platforms.map((id) => PLATFORMS[id]))],
    [t("svpGmModes"), facts.modes.length && listed(facts.modes.map((id) => t(MODES[id])))],
    [t("svpGmAge"), age > 0 && el("bdi", "", `${new Intl.NumberFormat(ui.locale).format(age)}+`)],
    [t("svpGmAliases"), game.aliases?.length && own(listed(game.aliases))],
  ].filter(([, value]) => value).map(([name, value]) => el("div", "", [el("dt", "", name), el("dd", "", value)])));
  panel.append(...[
    el("div", "svp-gm-cards", [words, list.childElementCount || source ? card(title("list", t("svpChDetails")), list, source) : null]),
    facts.tags.length ? card(title("tags", t("svpGmTags")), el("div", "svp-gm-tags", facts.tags.map(tagChip))) : null,
    similar.length ? kit.row(view, { icon: "joystick", heading: t("svpGmSimilar"), kind: "game", load: async () => similar }) : null,
  ].filter(Boolean));
}

/* ------------------------------------------------------------- the page */
/** `kit` has what it shares with Explore: ask, endless, row, note, allowed, isShort and change. */
export function drawGame(view, kit) {
  const { game: id } = view.state;
  const path = `/games/${encodeURIComponent(id)}`;
  const hero = el("header", "svp-gm-hero is-bone", [el("div", "svp-gm-top", [bone("svp-ex-game-icon"), lines("is-title", "is-short")]), lines("is-title", "is-title", "is-short")]);
  const bar = el("div", "svp-ch-bar svp-gm-bar liquid-glass");
  const tabs = el("div", "mx-tabs svp-ch-tabs", el("span", "mx-tabs-indicator"));
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", t("svpGmPages"));
  bar.append(tabs);
  const mark = el("div", "svp-gm-mark"); // out of sight: the tabs are under the top bar
  const box = el("div", "svp-gm-panels");
  view.node.replaceChildren(hero, mark, bar, box);
  new IntersectionObserver(([entry]) => bar.classList.toggle("is-stuck", !entry.isIntersecting && entry.boundingClientRect.top < 100), { rootMargin: "-85px 0px 0px" }).observe(mark);

  /* What every tab needs. It's asked for once, and again if it failed. */
  let asked = null;
  const load = () => asked ||= kit.ask(view, path).then((data) => {
    data.similar ||= [];
    data.facts ||= { developers: [], publishers: [], platforms: [], modes: [], tags: [] }; // an older server
    data.description = describe(view, data.game, data.facts);
    drawHero(view, hero, data);
    kit.named(view, data.game.title);
    return data;
  }).catch((error) => {
    asked = null;
    if (!view.life.signal.aborted) drawUnknown(hero);
    throw error;
  });

  const wide = (video) => videoCard(video, false, "home"); // Shorts among videos have the same card
  const empty = (name, text) => () => kit.note(name, t(text), t("svpGmEmptyBody"));
  const videos = (tab, more = {}) => kit.endless(view, { kind: "video", card: wide, empty: empty("gamepad-2", "svpGmNoVideos"), ...more, async next(cursor) {
    const [data] = await Promise.all([kit.ask(view, `${path}/videos`, { tab, ...(tab === "popular" && { sort: "views" }), ...(cursor && { cursor }) }), load()]);
    return { items: (data.videos || []).filter(kit.allowed), next: data.nextCursor };
  } });
  const DRAW = {
    videos(panel) {
      const popular = kit.row(view, { icon: "flame", heading: t("svpGmPopular"), kind: "video", card: wide, address: pages.explore({ topic: "game", game: id, show: "popular" }), async load() {
        const found = ((await kit.ask(view, `${path}/videos`, { tab: "popular", sort: "views", limit: "20" })).videos || []).filter(kit.allowed);
        return found.length > 1 ? found : []; // one video is already in the list below
      } });
      panel.append(popular, el("div", "svp-home-row-head svp-ex-list-head", el("h2", "", [ui.icon("play"), el("span", "", t("svpVideos"))])), videos("videos"));
    },
    shorts: (panel) => panel.append(videos("shorts", { kind: "short", card: undefined, empty: empty("zap", "svpGmNoShorts") })),
    popular: (panel) => panel.append(videos("popular", { places: true, className: "has-top" })),
    recommended: (panel) => panel.append(videos("recommended")),
    recent: (panel) => panel.append(videos("recent")),
    playlists: (panel) => panel.append(kit.endless(view, { kind: "video", card: listCard, empty: empty("list-video", "svpGmNoPlaylists"), async next(cursor) {
      const [data] = await Promise.all([kit.ask(view, `${path}/playlists`, cursor ? { cursor } : {}), load()]);
      return { items: data.playlists || [], next: data.nextCursor };
    } })),
    about(panel) {
      const start = async () => {
        panel.replaceChildren(el("div", "svp-gm-card liquid-glass", lines("is-title", "is-title", "is-short")));
        try {
          const data = await load();
          panel.replaceChildren();
          drawAbout(view, panel, data, kit);
          ui.enhance(panel);
        } catch (error) {
          if (view.life.signal.aborted) return;
          console.error("SuperVidPlayer could not load the game", error);
          pages.failed(panel, () => void start());
        }
      };
      void start();
    },
  };

  const panels = new Map();
  const buttons = Object.entries(GAME_TABS).map(([name, { icon: picture_, label }]) => {
    const tab = el("button", "", [ui.icon(picture_), el("span", "", t(label))]);
    tab.type = "button";
    tab.value = name;
    tab.id = `svpGmTab-${++sequence}`;
    tab.setAttribute("role", "tab");
    tab.addEventListener("click", () => {
      if (name !== view.state.show) kit.change(view, { show: name });
      if (bar.classList.contains("is-stuck")) scrollTo({ top: mark.getBoundingClientRect().top + scrollY - 84, behavior: "instant" }); // the new tab from its start
    });
    tabs.append(tab);
    return tab;
  });
  // The arrow keys move the shared tabs; the page follows
  tabs.addEventListener("keyup", (event) => {
    const tab = event.target.closest?.('[role="tab"]');
    if (/^(Arrow|Home|End)/.test(event.key) && tab && tab.value !== view.state.show) tab.click();
  });
  function choose() {
    const { show } = view.state;
    let panel = panels.get(show);
    const fresh = !panel;
    const chosen = buttons.find((tab) => tab.value === show);
    if (fresh) {
      panel = el("div", "svp-gm-panel");
      panel.id = `${chosen.id}-panel`;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", chosen.id);
      chosen.setAttribute("aria-controls", panel.id);
      panels.set(show, panel);
      box.append(panel);
      DRAW[show](panel);
      ui.enhance(panel);
    }
    for (const [name, other] of panels) other.hidden = name !== show;
    ui.selectTab(chosen);
    const [frame, tab] = [tabs.getBoundingClientRect(), chosen.getBoundingClientRect()];
    if (tab.left < frame.left || tab.right > frame.right) tabs.scrollBy({ left: tab.left + tab.width / 2 - frame.left - frame.width / 2, behavior: "instant" });
  }
  for (const tab of buttons) tab.setAttribute("aria-selected", String(tab.value === view.state.show));
  view.onShow.push(choose);
  ui.enhance(bar);
}
let sequence = 0;

/* ------------------------------------------------------------- a video's game, under its description */
export function gameCard(game) {
  const facts = gameFacts(game);
  const link = goes(el("a", "svp-gm-link liquid-glass", [icon(game), el("span", "svp-gm-link-text", [el("span", "svp-gm-link-label", t("svpGame")), own(game.title), facts ? el("span", "svp-gm-link-label", facts) : null]), ui.icon("chevron-right")]), pages.explore({ topic: "game", game: game.id }));
  link.setAttribute("data-mu-press", "");
  return link;
}
