/*!
 * SuperVidPlayer errors and API calls (svp-errors.js)
 *
 *   const data = await SVPApi.request("commentPost", "/video-comments", { method: "POST", body });
 *   catch (error) { ui.toast(SVPErrors.text(error)) }       // the operation's own message
 *
 * - Every operation has one user-facing message (American English source, translated in svp-video-i18n.js).
 *   Backend error codes stay separate: error.status and error.code are kept for logic, never shown.
 * - An expired or revoked session fails the operation with that operation's message. It never says
 *   "You've been signed out" and never redirects; the account menu is the only place that shows that.
 * - On 401, one quiet session check runs; if the session is valid again the request is retried once.
 */
(function () {
  "use strict";
  if (window.SVPApi) return;
  const ui = window.MunetiosExpressive;
  const api = "/api/supervidplayer";

  // operation -> message key
  const operations = {
    upload: "errUpload", uploadChunks: "errUploadChunks", uploadResume: "errUploadResume", process: "errProcess",
    thumbnail: "errThumbnail", saveDetails: "errSaveDetails", createDraft: "errCreateDraft", publish: "errPublish",
    schedule: "errSchedule", visibility: "errVisibility", deleteVideo: "errDeleteVideo",
    commentsLoad: "errCommentsLoad", commentPost: "errCommentPost", commentEdit: "errCommentEdit", commentDelete: "errCommentDelete",
    replyPost: "errReplyPost", commentPin: "errCommentPin", commentReport: "errCommentReport", commentModeration: "errCommentModeration", commentProcess: "errCommentProcess",
    captionsGenerate: "errCaptionsGenerate", captionsLoad: "errCaptionsLoad", captionsSave: "errCaptionsSave", captionsImport: "errCaptionsImport",
    captionsExport: "errCaptionsExport", captionsPublish: "errCaptionsPublish", captionTrackDelete: "errCaptionTrackDelete", captionPrefs: "errCaptionPrefs", audioProcess: "errAudioProcess",
    download: "errDownload", downloadResume: "errDownloadResume", downloadsLoad: "errDownloadsLoad", downloadRemove: "errDownloadRemove",
    downloadVerify: "errDownloadVerify", playlistDownload: "errPlaylistDownload", downloadChunks: "errDownloadChunks",
    playlistsLoad: "errPlaylistsLoad", playlistCreate: "errPlaylistCreate", playlistSave: "errPlaylistSave", playlistAdd: "errPlaylistAdd",
    playlistRemove: "errPlaylistRemove", playlistDelete: "errPlaylistDelete", playlistReorder: "errPlaylistReorder", playlistVisibility: "errPlaylistVisibility", playlistProcess: "errPlaylistProcess",
    videosLoad: "errVideosLoad", recommendationsLoad: "errRecommendationsLoad", recommendationSave: "errRecommendationSave",
    restoreVideos: "errRestoreVideos", restoreChannels: "errRestoreChannels", queueAdd: "errQueueAdd", videoReport: "errVideoReport",
    follow: "errFollow", unfollow: "errUnfollow",
    safeVideo: "errSafeVideo", safeComments: "errSafeComments", scan: "errScan", safetyScan: "errSafetyScan", moderationRequest: "errModerationRequest",
    changes: "errChanges", request: "errRequest", saveChanges: "errSaveChanges", connect: "errConnect", settingsLoad: "errSettingsLoad", preferences: "errPreferences",
  };

  // Player status messages and whether they can be retried.
  // retry: whether Try again can help (never for permanent restrictions)
  const playerReasons = {
    embedding_disabled: ["svpEmbedDisabled", false],
    organization_video_blocked: ["reasonUnavailable", false], organization_blocked: ["reasonUnavailable", false],
    webfilter_video_blocked: ["reasonUnavailable", false],
    fetch: ["reasonFetch", true], private: ["reasonPrivate", false], processing: ["reasonProcessing", true],
    followers_only: ["reasonFollowers", false], unavailable: ["reasonUnavailable", false], not_found: ["reasonUnavailable", false],
    channel_unavailable: ["reasonUnavailable", false], unsafe_video: ["reasonSafeVideo", false], country_restricted: ["reasonRegion", false],
    format: ["reasonFormat", false], connect: ["reasonConnect", true], offline: ["reasonOffline", true], offline_file: ["reasonOfflineFile", true],
    chunks: ["reasonChunks", true], age_restricted: ["reasonAge", false], birthday_required: ["matureBirthday", true], mature_confirmation: ["matureWarning", true], family_only: ["reasonPrivate", false], forbidden: ["reasonPrivate", false],
    license_expired: ["reasonLicense", false], other_account: ["reasonOtherAccount", false],
  };

  class OperationError extends Error {
    constructor(operation, { status = 0, code = "", cause } = {}) {
      super(operations[operation] || "errRequest");
      this.operation = operation; this.messageKey = operations[operation] || "errRequest";
      this.status = status; this.code = code; this.cause = cause;
    }
  }

  let sessionCheck = null;
  // A quiet, single check whether the session is usable again (for example after another tab signed in)
  function recheckSession() {
    sessionCheck ||= fetch("/api/auth/session", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(5000) })
      .then(response => response.ok ? response.json() : null).then(data => Boolean(data?.account)).catch(() => false)
      .finally(() => setTimeout(() => { sessionCheck = null; }, 5000));
    return sessionCheck;
  }

  async function request(operation, path, { method = "GET", body, signal, headers = {}, raw = false, retried = false } = {}) {
    method = method.toUpperCase();
    const options = { method, credentials: "same-origin", cache: "no-store", headers: { ...headers } };
    if (body instanceof Blob || body instanceof ArrayBuffer) { options.body = body; options.headers["Content-Type"] ||= "application/octet-stream"; }
    else if (body !== undefined) { options.body = JSON.stringify(body); options.headers["Content-Type"] = "application/json"; }
    const attempts = method === "GET" && !raw ? 3 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const controller = new AbortController();
      const abort = () => controller.abort(signal.reason);
      if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
      const timer = method === "GET" && !raw ? setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), 8000) : null;
      try {
        const response = await fetch(path.startsWith("/api/") ? path : api + path, { ...options, signal: raw ? signal : controller.signal });
        if ([502, 503, 504].includes(response.status) && attempt + 1 < attempts) { await response.body?.cancel(); await new Promise(resolve => setTimeout(resolve, 300 * 2 ** attempt)); continue; }
        if (response.status === 401 && !retried && method !== "GET" && await recheckSession()) {
          return request(operation, path, { method, body, signal, headers, raw, retried: true });
        }
        if (!response.ok) {
          let data = null;
          try { data = await response.json(); } catch { /* no body */ }
          const error = new OperationError(operation, { status: response.status, code: data?.error || "" });
          error.data = data;
          throw error;
        }
        if (raw) return response;
        return response.status === 204 ? null : await response.json();
      } catch (cause) {
        if (signal?.aborted) throw signal.reason || cause;
        if (cause instanceof OperationError) throw cause;
        if (attempt + 1 < attempts && navigator.onLine !== false) continue;
        throw new OperationError(operation, { code: navigator.onLine === false ? "offline" : controller.signal.aborted ? "timeout" : "network", cause });
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
      }
    }
  }

  // What the organization turned off or doesn't allow (Munetios Admin) says so instead of the operation's own message
  const organization = code => window.MunetiosOrgPolicies?.errorMessage(code) || null;
  const text = (error, fallback = "request") => organization(error?.code) || ui.t(error instanceof OperationError ? error.messageKey : operations[fallback] || "errRequest");
  function player(code) {
    const [key, retry] = playerReasons[code] || playerReasons.fetch;
    return { title: ui.t("playerFailed"), description: organization(code) || ui.t(key), retry, code };
  }
  function playerCodeFor(error) {
    if (!error) return "fetch";
    if (error.code === "offline") return "offline";
    if (error.code === "network") return "connect";
    if (playerReasons[error.code]) return error.code;
    if (error.status === 404 || error.status === 410) return "unavailable";
    if (error.status === 409) return "processing";
    return "fetch";
  }

  window.SVPErrors = Object.freeze({ operations, playerReasons, OperationError, text, player, playerCodeFor, key: operation => operations[operation] || "errRequest" });
  window.SVPApi = Object.freeze({ request, recheckSession });
})();
