// Munetios Classroom: OmniWrite inside Classroom. Documents open in an OmniWrite frame (same origin, OmniWrite's
// Classroom embed mode hides its own navigation), so people edit with the full OmniWrite editor while Classroom keeps
// its own header, Turn in, and navigation around it.
import { t } from "./i18n.js";
import { esc, icon, el, dialog, toast, busy } from "./ui.js";

export const NATIVE = /\.(mwrite|msheet)$/i;

export function omniwriteFrameUrl(itemId, context = {}) {
  const query = new URLSearchParams({ drive: itemId, embed: "classroom" });
  if (context.classId && context.postId) { query.set("classroom", context.classId); query.set("assignment", context.postId); }
  return "/omniwrite/?" + query;
}

// An OmniWrite frame for one Drive document. frame.flush() resolves true once every edit is saved to Drive.
export function createOmniFrame(itemId, context = {}, title = "") {
  const frame = el("iframe", { class: "cr-omni-frame", src: omniwriteFrameUrl(itemId, context), title: title || t("documentEditor"), allow: "clipboard-read; clipboard-write; fullscreen" });
  frame.binding = () => { try { return frame.contentWindow?.OmniDriveDocumentBinding?.() || null; } catch { return null; } };
  frame.flush = async () => {
    const binding = frame.binding();
    if (!binding) return true; // Nothing was opened or typed yet.
    try { return Boolean(await binding.flush()); } catch { return false; }
  };
  return frame;
}

// Edit a document in a large dialog, for example to type the starting text students will see before assigning it.
export function openDocumentDialog(attachment, { hint = "" } = {}) {
  const frame = createOmniFrame(attachment.itemId, {}, attachment.name);
  const d = dialog({ title: attachment.name, iconName: "edit_document", size: "doc",
    body: `${hint ? `<p class="cr-dialog-text">${esc(hint)}</p>` : ""}<div class="cr-doc-dialog-stage"></div>`,
    actions: `<button type="button" class="mu-btn mu-btn-primary" data-done>${icon("check")}<span>${esc(t("done"))}</span></button>` });
  d.q(".cr-doc-dialog-stage").append(frame);
  const done = d.q("[data-done]");
  done.addEventListener("click", () => busy(done, async () => {
    if (await frame.flush()) { d.close(); toast.success(t("documentSaved"), { icon: "cloud_done" }); }
    else toast.error(t("errSaveDocument"));
  }));
  return d.closed;
}
