const STATUS = { pending_review: "جديد", needs_review: "محتاج قرار", approved: "معتمد", rejected: "مرفوض" };
const ADVICE = { needs_review: "محتاج مراجعة", likely_legitimate: "غالباً حقيقي", suspicious: "مشكوك فيه" };
let active = "applications", places = [], sponsors = [], overview = {};

function drawTabs() {
  morph($("#tabs"), [["applications", "طلبات التوثيق", overview.waiting], ["places", "الأماكن"], ["reviews", "التقييمات"], ["requests", "الوظائف والرعاية", overview.requests], ["sponsors", "الرعاة"]].map(([key, label, count]) => `<button class="chip" role="tab" data-tab="${key}" aria-selected="${active === key}">${label}${count ? `<span class="count">${count}</span>` : ""}</button>`).join(""));
}
async function load() {
  overview = await api("GET", "/api/admin/overview");
  morph($("#totals"), [["أماكن ظاهرة", overview.live], ["عملاء", overview.customers], ["حجوزات آخر 7 أيام", overview.bookings_week]].map(([k, v]) => `<div><p class="muted small">${k}</p><p class="price num">${v}</p></div>`).join(""));
  drawTabs();
  await { applications, places: placesTab, reviews, requests, sponsors: sponsorsTab }[active]();
}
let watching;
async function watch(ids) {
  if (active !== "applications" || $("#panel").hidden) return;
  const states = await Promise.all(ids.map(id => api("GET", `/api/admin/business-applications/${id}/analysis`))).catch(() => null);
  if (states?.some(s => s.state !== "running")) await applications().catch(() => {});
  else watching = setTimeout(watch, 3000, ids);
}
const link = (url, label) => /^https:\/\//i.test(url || "") ? `<a href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : "";
async function applications() {
  const rows = await api("GET", "/api/admin/business-applications");
  // Notes being typed survive a refresh of the list.
  const typed = new Map([...document.querySelectorAll("article textarea")].filter(t => t.value !== t.defaultValue).map(t => [t.closest("[data-id]").dataset.id, t.value]));
  morph($("#tab"), rows.map(x => `<article class="panel stack" data-id="${x.id}">
    <div class="row between"><h2>${esc(x.place_name)} <span class="muted small ltr">@${esc(x.username)}</span></h2><span class="badge ${x.status}">${STATUS[x.status]}</span></div>
    <p>${esc(x.address)}<br><span class="ltr">${esc(x.phone)}</span> <span class="ltr">${esc(x.business_email)}</span> ${link(x.maps_url, "الخريطة")} ${link(x.social_url, "السوشيال")}</p>
    ${x.description ? `<p>${esc(x.description)}</p>` : ""}
    <div class="thumbs">${x.evidence.map(src => `<a href="${esc(src)}" target="_blank"><img src="${esc(src)}" alt="صورة إثبات"></a>`).join("")}</div>
    ${x.ai_result ? `<div><p><strong>رأي Gemini: ${ADVICE[x.ai_result.recommendation] || ""}، ${x.ai_score}/100</strong></p><p class="muted">${esc(x.ai_result.summary)}</p>${(x.ai_result.signals || []).length ? `<p class="muted small">${x.ai_result.signals.map(esc).join("، ")}</p>` : ""}</div>` : ""}
    <label class="field">ملاحظة (بتوصل لصاحب المكان عند الرفض)<textarea rows="2" maxlength="1000">${esc(x.admin_note)}</textarea></label>
    <div class="row">${x.status === "approved" ? "" : `<button class="btn good" data-decision="approved">اعتماد</button>`}${x.status === "rejected" ? "" : `<button class="btn bad" data-decision="rejected">${x.status === "approved" ? "سحب التوثيق" : "رفض"}</button>`}<button class="btn ghost" data-analyze ${x.analysis?.state === "running" ? "disabled" : ""}>${x.analysis?.state === "running" ? "جاري التحليل..." : "تحليل Gemini"}</button></div>
    ${x.analysis?.state === "failed" ? `<p class="error">تعذر التحليل: ${esc(x.analysis.error)}</p>` : x.analysis ? `<p class="muted small">ممكن ياخد كام دقيقة لو النت بطيء. تقدر تكمّل شغلك عادي.</p>` : ""}</article>`).join("") || `<div class="empty">مفيش طلبات.</div>`);
  for (const [id, value] of typed) { const box = $(`[data-id="${id}"] textarea`); if (box) box.value = value; }
  clearTimeout(watching);
  if (rows.some(x => x.analysis?.state === "running")) watching = setTimeout(watch, 3000, rows.filter(x => x.analysis?.state === "running").map(x => x.id));
}
async function placesTab() {
  places = await api("GET", "/api/admin/places");
  morph($("#tab"), `<div><button class="btn" data-add>+ مكان جديد</button></div><section class="panel lines">${places.map(p => `<div class="row between" data-place="${p.id}"><div><strong>${esc(p.name)}</strong> <span class="muted small ltr">@${esc(p.username)}</span><p class="muted small">${TYPES[p.type]}${p.governorate ? `، ${esc(p.governorate)}` : ""}، <span class="ltr">${esc(p.phone)}</span>، رومات: ${p.rooms}، حجوزات: ${p.bookings}</p></div>
    <div class="row"><span class="badge ${p.suspended ? "rejected" : p.verification || ""}">${p.suspended ? "موقوف" : STATUS[p.verification] || "ما قدّمش طلب"}</span><button class="btn ghost slim" data-edit>تعديل</button><button class="btn ghost slim" data-suspend>${p.suspended ? "إظهار" : "إيقاف"}</button><button class="btn ghost slim" data-delete>حذف</button></div></div>`).join("") || `<p class="muted">مفيش أماكن.</p>`}</section>`);
}
async function reviews() {
  const rows = await api("GET", "/api/admin/reviews");
  morph($("#tab"), `<section class="panel lines">${rows.map(r => `<div class="row between"><div><strong>${esc(r.place_name)}</strong> <span class="num">★ ${r.rating}</span> ${r.visited ? `<span class="verified">✓ زيارة مؤكدة</span>` : `<span class="muted small">من غير زيارة مؤكدة</span>`}<p>${esc(r.author)}${r.comment ? `: ${esc(r.comment)}` : ""}</p>${r.reply ? `<p class="muted small">رد المكان: ${esc(r.reply)}</p>` : ""}</div><button class="btn ghost slim" data-review="${r.id}">حذف</button></div>`).join("") || `<p class="muted">مفيش تقييمات.</p>`}</section>`);
}
async function requests() {
  const rows = await api("GET", "/api/admin/requests");
  morph($("#tab"), rows.map(r => `<article class="panel stack" data-id="${r.id}">
    <div class="row between"><h2>${esc(r.name)}</h2><span class="badge ${r.done ? "" : "pending"}">${r.kind === "job" ? "طلب وظيفة" : "طلب رعاية"}${r.done ? "، اتراجع" : ""}</span></div>
    ${r.kind === "job" ? `<p><strong>الوظيفة:</strong> ${esc(r.subject)}${r.area ? `، ${esc(r.area)}` : ""}</p>` : ""}
    <p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(r.body)}</p>
    <p><a class="ltr" href="tel:${esc(r.phone)}">${esc(r.phone)}</a> ${r.email ? `<a class="ltr" href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ""} ${link(r.link, "الرابط اللي بعته")} <span class="muted small">${dayAndTime(r.created_at)}</span></p>
    <div class="row"><a class="btn good slim" href="${esc(whatsappLink(r.phone, `أهلاً ${r.name}، معاك Pausa بخصوص ${r.kind === "job" ? "طلب الوظيفة" : "طلب الرعاية"}.`))}" target="_blank" rel="noopener">واتساب</a><button class="btn ghost slim" data-done="${r.done ? "" : 1}">${r.done ? "رجّعه جديد" : "اتراجع"}</button><button class="btn ghost slim" data-drop-request>حذف</button></div></article>`).join("") || `<div class="empty">لسه مفيش طلبات.</div>`);
}
async function sponsorsTab() {
  sponsors = await api("GET", "/api/admin/sponsors");
  morph($("#tab"), `<div><button class="btn" data-add-sponsor>+ راعي جديد</button></div><section class="panel lines">${sponsors.map(s => `<div class="row between" data-id="${s.id}"><div class="who"><span class="plate"><img src="${esc(s.logo)}" alt=""></span><div><strong>${esc(s.name)}</strong> ${s.main ? `<span class="small official">الراعي الرسمي</span>` : ""} ${s.hidden ? `<span class="badge rejected">مخفي</span>` : ""}<p class="muted small">${esc(s.about)}</p>${link(s.url, "الرابط")}</div></div>
    <div class="row"><button class="btn ghost slim" data-edit-sponsor>تعديل</button><button class="btn ghost slim" data-drop-sponsor>حذف</button></div></div>`).join("") || `<p class="muted">لسه مفيش رعاة. أول ما تضيف راعي، لوجوه هيظهر تحت الأماكن في الصفحة الرئيسية.</p>`}</section>`);
}
function sponsorEditor(s) {
  openForm({
    title: s ? `تعديل ${s.name}` : "راعي جديد",
    fields: [{ name: "name", label: "الاسم", value: s?.name, attrs: { minlength: 2, maxlength: 60 } }, { name: "url", label: "الرابط (اختياري)", type: "url", required: false, value: s?.url, attrs: { dir: "ltr", placeholder: "https://" } },
      { name: "about", label: "سطر عنه أو عرض منه (اختياري)", wide: true, required: false, value: s?.about, attrs: { maxlength: 140 } }, { name: "logo", label: s ? "لوجو جديد (اختياري)" : "اللوجو (PNG أو JPG أو WEBP، لحد 2 ميجا)", type: "file", wide: true, required: !s, attrs: { accept: "image/png,image/jpeg,image/webp" } },
      { name: "main", label: "الراعي الرسمي (بيظهر أكبر وفي الأول)", type: "checkbox", value: s?.main }, { name: "hidden", label: "مخفي عن الناس", type: "checkbox", value: s?.hidden }],
    onSubmit: async values => {
      const body = new FormData();
      for (const [key, value] of Object.entries(values)) if (!(value instanceof File) || value.size) body.append(key, value);
      await api(s ? "PUT" : "POST", `/api/admin/sponsors${s ? "/" + s.id : ""}`, body); await load();
    }
  });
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
  if ("analyze" in d) return run(button, async () => { 
    const body = new FormData();
    for (const img of card.querySelectorAll(".thumbs img")) {
      const photo = await fetch(img.src).then(r => r.ok ? r.blob() : null).catch(() => null);
      const small = photo && await shrinkImage(photo, 1024);
      if (small?.type === "image/jpeg" && small.size < 2097152) body.append("photos", small, "photo.jpg");
    }
    await api("POST", `/api/admin/business-applications/${card.dataset.id}/analyze`, body);
    await load();
  });
  if ("add" in d) return placeForm();
  if ("edit" in d) return placeForm(place);
  if ("suspend" in d) return run(button, async () => { await api("PUT", `/api/admin/places/${place.id}`, { suspended: !place.suspended }); await load(); });
  if ("delete" in d) return openForm({ title: `تحذف ${place.name}؟`, text: "هيتحذف معاه الرومات والحجوزات والرسايل والتقييمات، ومش هترجع. لو عايز تخفيه بس، استخدم «إيقاف».", submit: "حذف نهائي", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/admin/places/${place.id}`); await load(); } });
  if ("done" in d) return run(button, async () => { await api("PUT", `/api/admin/requests/${card.dataset.id}`, { done: Boolean(d.done) }); await load(); });
  if ("dropRequest" in d) return openForm({ title: "تحذف الطلب؟", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/admin/requests/${card.dataset.id}`); await load(); } });
  if ("addSponsor" in d) return sponsorEditor();
  const sponsor = card && sponsors.find(s => s.id === Number(card.dataset.id));
  if ("editSponsor" in d) return sponsorEditor(sponsor);
  if ("dropSponsor" in d) return openForm({ title: `تحذف ${sponsor.name}؟`, submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/admin/sponsors/${sponsor.id}`); await load(); } });
  if (d.review) return openForm({ title: "تحذف التقييم؟", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/admin/reviews/${d.review}`); await load(); } });
};
signedOut = () => { if (!$("#panel").hidden) show(false); };
let stopLive;
function show(signedIn) { stopLive?.(); stopLive = signedIn ? stayLive("admin", load) : null; $("#login").hidden = signedIn; $("#panel").hidden = $("#logout").hidden = !signedIn; if (signedIn) run(null, load); }
$("#login").onsubmit = event => { event.preventDefault(); run($("#login .btn"), async () => { await api("POST", "/api/admin/login", Object.fromEntries(new FormData(event.target))); event.target.reset(); show(true); }); };
$("#logout").onclick = () => run($("#logout"), async () => { await api("POST", "/api/admin/logout"); show(false); });
api("GET", "/api/session").then(({ admin }) => show(admin)).catch(error => { show(false); toast(error.message, true); });
