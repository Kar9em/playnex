const STATUS = { pending_review: "جديد", needs_review: "محتاج قرار", approved: "معتمد", rejected: "مرفوض" };
const ADVICE = { needs_review: "محتاج مراجعة", likely_legitimate: "غالباً حقيقي", suspicious: "مشكوك فيه" };
let active = "applications", places = [], overview = {};

function drawTabs() {
  $("#tabs").innerHTML = [["applications", "طلبات التوثيق", overview.waiting], ["places", "الأماكن"], ["reviews", "التقييمات"]].map(([key, label, count]) => `<button class="chip" role="tab" data-tab="${key}" aria-selected="${active === key}">${label}${count ? `<span class="count">${count}</span>` : ""}</button>`).join("");
}
async function load() {
  overview = await api("GET", "/api/admin/overview");
  $("#totals").innerHTML = [["أماكن ظاهرة", overview.live], ["عملاء", overview.customers], ["حجوزات آخر 7 أيام", overview.bookings_week]].map(([k, v]) => `<div><p class="muted small">${k}</p><p class="price num">${v}</p></div>`).join("");
  drawTabs();
  await { applications, places: placesTab, reviews }[active]();
}
const link = (url, label) => /^https:\/\//i.test(url || "") ? `<a href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : "";
async function applications() {
  const rows = await api("GET", "/api/admin/business-applications");
  $("#tab").innerHTML = rows.map(x => `<article class="panel stack" data-id="${x.id}">
    <div class="row between"><h2>${esc(x.place_name)} <span class="muted small ltr">@${esc(x.username)}</span></h2><span class="badge ${x.status}">${STATUS[x.status]}</span></div>
    <p>${esc(x.address)}<br><span class="ltr">${esc(x.phone)}</span> <span class="ltr">${esc(x.business_email)}</span> ${link(x.maps_url, "الخريطة")} ${link(x.social_url, "السوشيال")}</p>
    ${x.description ? `<p>${esc(x.description)}</p>` : ""}
    <div class="thumbs">${x.evidence.map(src => `<a href="${esc(src)}" target="_blank"><img src="${esc(src)}" alt="صورة إثبات"></a>`).join("")}</div>
    ${x.ai_result ? `<div><p><strong>رأي Gemini: ${ADVICE[x.ai_result.recommendation] || ""}، ${x.ai_score}/100</strong></p><p class="muted">${esc(x.ai_result.summary)}</p>${(x.ai_result.signals || []).length ? `<p class="muted small">${x.ai_result.signals.map(esc).join("، ")}</p>` : ""}</div>` : ""}
    <label class="field">ملاحظة (بتوصل لصاحب المكان عند الرفض)<textarea rows="2" maxlength="1000">${esc(x.admin_note)}</textarea></label>
    <div class="row">${x.status === "approved" ? "" : `<button class="btn good" data-decision="approved">اعتماد</button>`}${x.status === "rejected" ? "" : `<button class="btn bad" data-decision="rejected">${x.status === "approved" ? "سحب التوثيق" : "رفض"}</button>`}<button class="btn ghost" data-analyze>تحليل Gemini</button></div></article>`).join("") || `<div class="empty">مفيش طلبات.</div>`;
}
async function placesTab() {
  places = await api("GET", "/api/admin/places");
  $("#tab").innerHTML = `<div><button class="btn" data-add>+ مكان جديد</button></div><section class="panel lines">${places.map(p => `<div class="row between" data-place="${p.id}"><div><strong>${esc(p.name)}</strong> <span class="muted small ltr">@${esc(p.username)}</span><p class="muted small">${TYPES[p.type]}${p.governorate ? `، ${esc(p.governorate)}` : ""}، <span class="ltr">${esc(p.phone)}</span>، رومات: ${p.rooms}، حجوزات: ${p.bookings}</p></div>
    <div class="row"><span class="badge ${p.suspended ? "rejected" : p.verification || ""}">${p.suspended ? "موقوف" : STATUS[p.verification] || "ما قدّمش طلب"}</span><button class="btn ghost slim" data-edit>تعديل</button><button class="btn ghost slim" data-suspend>${p.suspended ? "إظهار" : "إيقاف"}</button><button class="btn ghost slim" data-delete>حذف</button></div></div>`).join("") || `<p class="muted">مفيش أماكن.</p>`}</section>`;
}
async function reviews() {
  const rows = await api("GET", "/api/admin/reviews");
  $("#tab").innerHTML = `<section class="panel lines">${rows.map(r => `<div class="row between"><div><strong>${esc(r.place_name)}</strong> <span class="num">★ ${r.rating}</span><p>${esc(r.author)}${r.comment ? `: ${esc(r.comment)}` : ""}</p></div><button class="btn ghost slim" data-review="${r.id}">حذف</button></div>`).join("") || `<p class="muted">مفيش تقييمات.</p>`}</section>`;
}
function placeForm(p) {
  openForm({
    title: p ? `تعديل ${p.name}` : "مكان جديد",
    fields: [{ name: "name", label: "الاسم", value: p?.name }, { name: "type", label: "النوع", value: p?.type, options: Object.entries(TYPES) }, { name: "username", label: "اسم المستخدم", value: p?.username, attrs: { dir: "ltr", minlength: 3, autocomplete: "off" } }, { name: "phone", label: "التليفون", type: "tel", value: p?.phone, attrs: { dir: "ltr" } },
      { name: "email", label: "البريد (اختياري)", type: "email", required: false, value: p?.email, attrs: { dir: "ltr" } }, { name: "password", label: p ? "كلمة مرور جديدة (اختياري)" : "كلمة المرور", type: "password", required: !p, attrs: { minlength: 8, autocomplete: "new-password", dir: "ltr" } },
      ...(p ? [] : [{ name: "address", label: "العنوان", wide: true, required: false }, { name: "approve", label: "اعتمده فوراً وأظهره للعملاء", type: "checkbox" }])],
    onSubmit: async values => { await api(p ? "PUT" : "POST", `/api/admin/places${p ? "/" + p.id : ""}`, values); await load(); }
  });
}
$("#panel").onclick = event => {
  const button = event.target.closest("button");
  if (!button) return;
  const d = button.dataset, card = button.closest("[data-id]"), place = places.find(p => p.id === Number(button.closest("[data-place]")?.dataset.place));
  if (d.tab) { active = d.tab; return run(null, load); }
  if (d.decision) return run(button, async () => { await api("POST", `/api/admin/business-applications/${card.dataset.id}/decision`, { status: d.decision, note: $("textarea", card).value }); await load(); });
  if ("analyze" in d) return run(button, async () => { button.textContent = "جاري التحليل..."; try { await api("POST", `/api/admin/business-applications/${card.dataset.id}/analyze`); await load(); } finally { button.textContent = "تحليل Gemini"; } });
  if ("add" in d) return placeForm();
  if ("edit" in d) return placeForm(place);
  if ("suspend" in d) return run(button, async () => { await api("PUT", `/api/admin/places/${place.id}`, { suspended: !place.suspended }); await load(); });
  if ("delete" in d) return openForm({ title: `تحذف ${place.name}؟`, text: "هيتحذف معاه الرومات والحجوزات والرسايل والتقييمات، ومش هترجع. لو عايز تخفيه بس، استخدم «إيقاف».", submit: "حذف نهائي", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/admin/places/${place.id}`); await load(); } });
  if (d.review) return openForm({ title: "تحذف التقييم؟", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/admin/reviews/${d.review}`); await load(); } });
};
function show(signedIn) { $("#login").hidden = signedIn; $("#panel").hidden = $("#logout").hidden = !signedIn; if (signedIn) run(null, load); }
$("#login").onsubmit = event => { event.preventDefault(); run($("#login .btn"), async () => { await api("POST", "/api/admin/login", Object.fromEntries(new FormData(event.target))); event.target.reset(); show(true); }); };
$("#logout").onclick = () => run($("#logout"), async () => { await api("POST", "/api/logout"); show(false); });
api("GET", "/api/session").then(({ role }) => show(role === "admin")).catch(error => { show(false); toast(error.message, true); });
