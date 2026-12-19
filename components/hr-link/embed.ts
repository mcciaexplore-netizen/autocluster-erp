/**
 * How ERP1 pages are shown inside HR Studio (the Recruitment tab and the Attendance admin tab).
 *
 * HR Studio draws the page in a same-origin frame (ErpEmbed.tsx) that it names EMBED_FRAME_NAME. ERP1's own frame (app-shell.tsx) puts a tiny
 * script at its top: when the page is inside a frame of that name, the script adds a style that hides ERP1's header, side menu and bottom
 * bar (everything marked data-erp-chrome), because HR Studio already has its own. The module's own menu stays. Nothing else changes: the
 * page is the same page with the same sign-in, the same permission checks and the same data, so a person sees exactly what /recruitment or
 * /attendance/admin would show them, and nothing more.
 *
 * It is plain browser code that only runs when the page is framed and named, so a normal visit (and a print, and a search robot) is
 * unaffected. A page framed by another site is not named this and keeps its chrome (and ERP1 sends no frame-ancestors header, so only
 * same-origin framing is relied on).
 */
export const EMBED_FRAME_NAME = "hr-embed";

export const EMBED_CSS = "[data-erp-chrome]{display:none!important}main#main{padding:12px 12px 16px!important}";

/** Blocking inline script: runs before the content below it is drawn, so there is no flash of the ERP1 chrome. */
export const EMBED_SCRIPT = `try{if(window.self!==window.top&&window.name===${JSON.stringify(EMBED_FRAME_NAME)}){var s=document.createElement("style");s.setAttribute("data-erp-embed","");s.textContent=${JSON.stringify(EMBED_CSS)};document.head.appendChild(s);}}catch(e){}`;
