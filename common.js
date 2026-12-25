const $ = (selector, root = document) => root.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LOCALE = "ar-EG-u-nu-latn";
const money = value => Number(value).toLocaleString(LOCALE, { maximumFractionDigits: 2 }) + " جنيه";
const cairo = options => new Intl.DateTimeFormat(LOCALE, { timeZone: "Africa/Cairo", ...options });
const timeFormat = cairo({ hour: "numeric", minute: "2-digit" });
const dayFormat = cairo({ weekday: "long", day: "numeric", month: "long" });
const clock = ms => timeFormat.format(ms);
const dayAndTime = ms => `${dayFormat.format(ms)}، ${clock(ms)}`;
const TYPES = { playstation: "مركز بلايستيشن", cafe: "كافيه" };

async function api(method, url, body) {
  const isForm = body instanceof FormData;
  let response;
  try {
    response = await fetch(url, { method, headers: body && !isForm ? { "Content-Type": "application/json" } : {}, body: isForm ? body : body && JSON.stringify(body) });
  } catch { throw new Error("مفيش اتصال بالسيرفر. راجع الإنترنت وحاول تاني."); }
  const data = await response.json().catch(() => ({}));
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

/** Runs an action from a button: no double clicks, and any error is shown. */
async function run(button, action) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try { return await action(); } catch (error) { toast(error.message, true); } finally { if (button) button.disabled = false; }
}

function fieldHtml(f) {
  const attrs = `name="${f.name}" ${f.required === false ? "" : "required"} ${Object.entries(f.attrs || {}).map(([k, v]) => `${k}="${esc(v)}"`).join(" ")}`;
  if (f.type === "checkbox") return `<label class="check wide"><input type="checkbox" name="${f.name}" ${f.value ? "checked" : ""}>${esc(f.label)}</label>`;
  const control = f.options ? `<select ${attrs}>${f.options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(f.value) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`
    : f.type === "textarea" ? `<textarea rows="3" ${attrs}>${esc(f.value)}</textarea>`
    : `<input type="${f.type || "text"}" value="${esc(f.value)}" ${attrs}>`;
  return `<label class="field ${f.wide ? "wide" : ""}">${esc(f.label)}${control}</label>`;
}

/** Opens a form in a dialog. onSubmit gets the values; an error keeps the dialog open and shows why. */
function openForm({ title, text = "", html = "", fields = [], submit = "حفظ", tone = "", onSubmit, after }) {
  const dialog = document.createElement("dialog");
  dialog.innerHTML = `<form class="stack"><h2>${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ""}${html}
    <div class="fields">${fields.map(fieldHtml).join("")}</div><p class="error" role="alert"></p>
    <div class="row"><button class="btn ${tone}">${esc(submit)}</button><button type="button" class="btn ghost" data-dismiss>رجوع</button></div></form>`;
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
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
