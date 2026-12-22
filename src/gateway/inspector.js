// Added to preview pages only. Does nothing until the workspace (APP_ORIGIN) sends a message.
(() => {
  const APP = "__APP_ORIGIN__", PAGE = __PAGE__;
  if (window.parent === window) return;
  const send = (type, data = {}) => window.parent.postMessage({ aib: 1, type, page: PAGE, ...data }, APP);
  let on = false, selected = null;
  const css = document.createElement("style");
  css.textContent = "[data-aib-hover]{outline:2px dashed #2f6fed!important;outline-offset:2px!important;cursor:pointer!important}[data-aib-selected]{outline:3px solid #2f6fed!important;outline-offset:2px!important}";
  document.documentElement.append(css);
  const srcOf = (el) => el.closest("[data-aib-i]");
  function info(el) {
    const src = srcOf(el), cs = getComputedStyle(el), exact = src === el;
    const clean = el.cloneNode(true);
    for (const n of [clean, ...clean.querySelectorAll("*")]) for (const a of ["data-aib-i", "data-aib-hover", "data-aib-selected"]) n.removeAttribute(a);
    const path = [];
    for (let p = src?.parentElement?.closest("[data-aib-i]"); p && p !== document.body && path.length < 6; p = p.parentElement?.closest("[data-aib-i]")) path.push({ index: Number(p.dataset.aibI), tag: p.tagName.toLowerCase(), id: p.id });
    return {
      index: exact ? Number(el.dataset.aibI) : null, tag: el.tagName.toLowerCase(), text: [...el.children].every((c) => c.tagName === "BR") ? el.innerText : null,
      html: clean.outerHTML.slice(0, 1500), attrs: { href: el.getAttribute("href"), src: el.getAttribute("src"), alt: el.getAttribute("alt") }, parents: path,
      style: Object.fromEntries(["color", "background-color", "font-size", "font-weight", "text-align", "padding", "margin", "border-radius", "width", "height", "display"].map((k) => [k, cs.getPropertyValue(k)])),
    };
  }
  function select(el) {
    selected?.removeAttribute("data-aib-selected");
    selected = el;
    if (el) { el.setAttribute("data-aib-selected", ""); send("selected", { element: info(el) }); }
  }
  let hover = null;
  document.addEventListener("mouseover", (e) => { if (!on) return; hover?.removeAttribute("data-aib-hover"); hover = e.target; hover.setAttribute("data-aib-hover", ""); }, true);
  for (const t of ["click", "submit", "mousedown"]) document.addEventListener(t, (e) => { if (!on) return; e.preventDefault(); e.stopPropagation(); if (t === "click") select(e.target); }, true);
  addEventListener("message", (e) => {
    if (e.origin !== APP || e.source !== window.parent || !e.data?.aib) return;
    if (e.data.type === "edit") { on = !!e.data.on; hover?.removeAttribute("data-aib-hover"); if (!on) select(null); }
    if (e.data.type === "select") { const el = document.querySelector(`[data-aib-i="${Number(e.data.index)}"]`); if (el) { select(el); el.scrollIntoView({ block: "nearest" }); } }
  });
  addEventListener("error", (e) => send("error", { message: e.target !== window && e.target?.tagName ? `Could not load ${e.target.src || e.target.href}` : `${e.message} (${(e.filename || "").split("/").pop()}:${e.lineno})` }), true);
  addEventListener("unhandledrejection", (e) => send("error", { message: `Unhandled error: ${e.reason?.message ?? e.reason}` }));
  addEventListener("DOMContentLoaded", () => send("ready", { path: location.pathname, title: document.title }));
})();
