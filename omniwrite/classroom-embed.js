/*
 * OmniWrite inside Munetios Classroom (?embed=classroom). Classroom frames OmniWrite on the same origin and shows its
 * own header, title, and Turn in around the editor, so OmniWrite hides its navigation (sidebar, document list, pin and
 * lock) and shows only the document. Nothing changes when the page isn't framed by Classroom.
 */
(function () {
    'use strict';
    if (new URLSearchParams(location.search).get('embed') !== 'classroom') return;
    let framed = false;
    try { framed = window.top !== window && window.parent.location.origin === location.origin; } catch { framed = false; }
    if (!framed) return;
    document.documentElement.classList.add('omni-classroom-embed');
    window.OmniClassroomEmbed = true;
})();
