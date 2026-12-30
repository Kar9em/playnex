const $ = (selector, root = document) => root.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LOCALE = "ar-EG-u-nu-latn";
const money = value => Number(value).toLocaleString(LOCALE, { maximumFractionDigits: 2 }) + " جنيه";
const cairo = options => new Intl.DateTimeFormat(LOCALE, { timeZone: "Africa/Cairo", ...options });
const timeFormat = cairo({ hour: "numeric", minute: "2-digit" });
const dayFormat = cairo({ weekday: "long", day: "numeric", month: "long" });
const clock = ms => timeFormat.format(ms);
const dayAndTime = ms => `${dayFormat.format(ms)}، ${clock(ms)}`;
const hoursLabel = minutes => { const h = Math.round(minutes / 6) / 10; return h === .5 ? "نص ساعة" : h === 1 ? "ساعة" : h === 2 ? "ساعتين" : `${h.toLocaleString(LOCALE)} ${h > 2 && h <= 10 ? "ساعات" : "ساعة"}`; };
/** Opens WhatsApp with a message ready to send; without a phone it asks who to send it to. */
const whatsappLink = (phone, text) => `https://wa.me/${String(phone || "").replace(/^\+|^00/, "").replace(/^0/, "20")}?text=${encodeURIComponent(text)}`;
const TYPES = { playstation: "مركز بلايستيشن", cafe: "كافيه" };

let signedOut = null; // set by each page: what to do when the server no longer knows this visitor
async function api(method, url, body) {
  const isForm = body instanceof FormData;
  let response;
  try {
    response = await fetch(url, { method, headers: body && !isForm ? { "Content-Type": "application/json" } : {}, body: isForm ? body : body && JSON.stringify(body) });
  } catch { throw new Error("مفيش اتصال بالسيرفر. راجع الإنترنت وحاول تاني."); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) signedOut?.();
  if (!response.ok) throw Object.assign(new Error(data.error || "حصل خطأ. حاول تاني."), { status: response.status });
  return data;
}

/** A phone photo is often 4 MB; at this size it is a few hundred KB and still clear. Returns the original if it can't be read. */
async function shrinkImage(blob, longest = 1600) {
  try {
    const image = await createImageBitmap(blob), scale = Math.min(1, longest / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
    const paint = canvas.getContext("2d");
    paint.fillStyle = "#fff";
    paint.fillRect(0, 0, canvas.width, canvas.height);
    paint.drawImage(image, 0, 0, canvas.width, canvas.height);
    const small = await new Promise(done => canvas.toBlob(done, "image/jpeg", .82));
    return small && small.size < blob.size ? small : blob;
  } catch { return blob; }
}

/** Browser storage that never throws: private windows can refuse it. */
const keep = area => ({
  get(key) { try { return JSON.parse(area().getItem("playnex-" + key)); } catch { return null; } },
  set(key, value) { try { value === null ? area().removeItem("playnex-" + key) : area().setItem("playnex-" + key, JSON.stringify(value)); } catch { /* Not saved. */ } }
});
const device = keep(() => localStorage); // stays on this device
const visit = keep(() => sessionStorage); // survives a refresh, gone when the tab closes
function forgetVisitor() {
  device.set("email", null); device.set("owner", null);
  try { for (const key of Object.keys(sessionStorage)) if (key.startsWith("playnex-")) sessionStorage.removeItem(key); } catch { /* Nothing stored. */ }
}
const drafted = new WeakSet();
/** Keeps what is typed in a form through a refresh, except passwords, codes and files. */
function keepDraft(form, key) {
  drafted.add(form);
  const name = "draft-" + key, draft = visit.get(name) || {};
  const plain = el => el.name && !["password", "file", "hidden"].includes(el.type) && el.name !== "code";
  for (const el of form.elements) {
    if (!plain(el) || !(el.name in draft)) continue;
    if (el.type === "checkbox") el.checked = draft[el.name].includes(el.value); else el.value = draft[el.name];
  }
  form.addEventListener("input", ({ target: el }) => {
    if (!plain(el)) return;
    draft[el.name] = el.type === "checkbox" ? [...form.elements].filter(x => x.name === el.name && x.checked).map(x => x.value) : el.value;
    visit.set(name, draft);
  });
  return () => visit.set(name, null);
}

/** Changes only the parts of box that differ from html, so scrolling, focus, open sections and typing stay as they are.
 *  Changed buttons are replaced, never edited, because one may be waiting for its own request. */
function morph(box, html) {
  const next = document.createElement("template");
  next.innerHTML = html;
  morphChildren(box, next.content);
}
const ROW_KEYS = ["id", "room", "place", "booking", "stock", "edit", "chat", "debt"];
const nodeKey = n => n.nodeType === 1 ? [n.nodeName, n.id, n.classList[0], ...ROW_KEYS.map(k => n.dataset[k])].join("|") : n.nodeName;
function morphChildren(from, to) {
  let old = from.firstChild;
  for (const fresh of [...to.childNodes]) {
    const key = nodeKey(fresh);
    let match = old;
    while (match && nodeKey(match) !== key) match = match.nextSibling;
    if (!match) { from.insertBefore(fresh, old); continue; }
    while (old !== match) { const gone = old; old = old.nextSibling; gone.remove(); }
    old = match.nextSibling;
    if (match.isEqualNode(fresh) || match.dataset?.keep !== undefined) continue;
    if (match.nodeType !== 1) match.nodeValue = fresh.nodeValue;
    else if (match.nodeName === "BUTTON") match.replaceWith(fresh);
    else {
      for (const { name } of [...match.attributes]) if (!fresh.hasAttribute(name) && !(name === "open" && match.nodeName === "DETAILS")) match.removeAttribute(name);
      for (const { name, value } of fresh.attributes) if (match.getAttribute(name) !== value) match.setAttribute(name, value);
      morphChildren(match, fresh);
    }
  }
  while (old) { const gone = old; old = old.nextSibling; gone.remove(); }
}

/** Runs refresh as soon as the server says something changed, when the page is looked at again, and every 30 seconds
 *  for what only time changes or in case the connection is down. Returns what stops it. See src/live.js for watch. */
function stayLive(watch, refresh) {
  let source = null, soon = null, busy = false, again = false, stopped = false, last = 0;
  const now = async () => {
    soon = null;
    if (stopped || document.hidden) return;
    if (busy) { again = true; return; }
    busy = true; last = Date.now();
    try { await refresh(); } catch { /* The next signal tries again. */ }
    busy = false;
    if (again) { again = false; ask(); }
  };
  const ask = () => { if (!stopped) soon ||= setTimeout(now, Math.max(150, last + 1000 - Date.now())); }; // at most one a second
  const connect = () => {
    if (source && source.readyState !== EventSource.CLOSED) return;
    source = new EventSource(`/api/live?watch=${watch}`);
    let opened = false;
    source.onopen = () => { if (opened) ask(); opened = true; }; // something may have changed while it was down
    source.onmessage = ask;
    source.addEventListener("build", ({ data, lastEventId }) => updates.report(lastEventId, data));
  };
  // A hidden page holds no connection, which also lets the server rest.
  const seen = () => { if (document.hidden) { source?.close(); source = null; } else { connect(); ask(); } };
  document.addEventListener("visibilitychange", seen);
  const timer = setInterval(() => { if (!document.hidden) { connect(); ask(); updates.check(); } }, 30000);
  if (!document.hidden) connect();
  return () => { stopped = true; source?.close(); clearInterval(timer); clearTimeout(soon); document.removeEventListener("visibilitychange", seen); };
}

let toastTimer;
function toast(message, bad = false) {
  let box = $("#toast");
  if (!box) { box = document.createElement("div"); box.id = "toast"; box.popover = "manual"; box.setAttribute("role", "status"); document.body.append(box); }
  box.textContent = message;
  box.classList.toggle("bad", bad);
  // Reopening puts it above any dialog opened since.
  if (box.matches(":popover-open")) box.hidePopover();
  box.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.hidePopover(), bad ? 6000 : 3500);
}

let running = 0; // actions under way, which a reload would cut off
/** Runs an action from a button: no double clicks, and any error is shown. */
async function run(button, action) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  running++;
  try { return await action(); } catch (error) { toast(error.message, true); } finally { running--; if (button) button.disabled = false; }
}

function fieldHtml(f) {
  const attrs = `name="${f.name}" ${f.required === false ? "" : "required"} ${Object.entries(f.attrs || {}).map(([k, v]) => `${k}="${esc(v)}"`).join(" ")}`;
  if (f.type === "checkbox") return `<label class="check ${f.narrow ? "" : "wide"}"><input type="checkbox" name="${f.name}" ${f.value ? "checked" : ""}>${esc(f.label)}</label>`;
  const control = f.options ? `<select ${attrs}>${f.options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(f.value) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`
    : f.type === "textarea" ? `<textarea rows="3" ${attrs}>${esc(f.value)}</textarea>`
    : `<input type="${f.type || "text"}" value="${esc(f.value)}" ${attrs}>`;
  return `<label class="field ${f.wide ? "wide" : ""}">${esc(f.label)}${control}</label>`;
}

/** Opens a form in a dialog. onSubmit gets the values; an error keeps the dialog open and shows why.
 *  What was typed survives a refresh unless draft is false. resume names a form that a refresh should open again. */
function openForm({ title, text = "", html = "", fields = [], submit = "حفظ", tone = "", onSubmit, after, draft = true, resume }) {
  const dialog = document.createElement("dialog");
  dialog.innerHTML = `<form class="stack"><h2>${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ""}${html}
    <div class="fields">${fields.map(fieldHtml).join("")}</div><p class="error" role="alert"></p>
    <div class="row"><button class="btn ${tone}">${esc(submit)}</button><button type="button" class="btn ghost" data-dismiss>رجوع</button></div></form>`;
  document.body.append(dialog);
  const dropDraft = draft && fields.length ? keepDraft($("form", dialog), title) : null, mark = resume && JSON.stringify(resume);
  if (resume) visit.set("open", resume);
  dialog.addEventListener("close", () => { dialog.remove(); dropDraft?.(); if (mark && JSON.stringify(visit.get("open")) === mark) visit.set("open", null); });
  $("[data-dismiss]", dialog).onclick = () => dialog.close();
  $("form", dialog).onsubmit = async event => {
    event.preventDefault();
    const button = $(".btn", event.target), values = Object.fromEntries(new FormData(event.target));
    for (const f of fields) if (f.type === "checkbox") values[f.name] = f.name in values;
    button.disabled = true;
    $(".error", dialog).textContent = "";
    try { await onSubmit(values); dialog.close(); } catch (error) { $(".error", dialog).textContent = error.message; } finally { button.disabled = false; }
  };
  dialog.showModal();
  after?.(dialog);
  return dialog;
}
