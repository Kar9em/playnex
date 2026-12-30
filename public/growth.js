/* Pausa's sponsors on the home page, and the page for job applications. */
const sponsorCards = list => `<div class="sponsors">${list.map(s => { const tag = s.url ? "a" : "div"; return `<${tag} class="panel sponsor ${s.main ? "main" : ""}" ${s.url ? `href="${esc(s.url)}" target="_blank" rel="sponsored noopener"` : ""}><span class="plate"><img src="${esc(s.logo)}" alt="" loading="lazy"></span><span class="stack" style="gap:2px">${s.main ? `<span class="small official">الراعي الرسمي</span>` : ""}<strong>${esc(s.name)}</strong>${s.about ? `<span class="muted small">${esc(s.about)}</span>` : ""}</span></${tag}>`; }).join("")}</div>`;
const sponsorsHtml = list => `<div class="row between"><h2>رعاة Pausa</h2><button class="btn ghost slim" data-sponsor-us>كن راعي</button></div>${sponsorCards(list)}`;
/** Opened by the round button on the home page. */
async function sponsorsPage(view) {
  document.title = "الرعاة | Pausa"; // same as seo.js
  view.innerHTML = `<div class="stack"><section class="lead stack" style="gap:6px;margin:0"><h1>رعاة Pausa</h1><p class="muted">الناس اللي بتدعم Pausa.</p></section><div></div>
    <section class="panel row between"><div><h2>عايز ترعى Pausa؟</h2><p class="muted">خلّي اسمك قدام اللاعبين وهما بيختاروا هيلعبوا فين.</p></div><button class="btn" data-sponsor-us>كن راعي Pausa</button></section></div>`;
  const page = view.firstChild, box = page.children[1];
  const refresh = async () => { const list = await api("GET", "/api/sponsors"); morph(box, list.length ? sponsorCards(list) : `<div class="empty">المكان ده مستني أول راعي.</div>`); };
  page.onclick = event => { if (event.target.closest("[data-sponsor-us]")) sponsorForm(); };
  await refresh();
  if (page.isConnected) cleanup = stayLive("public", refresh);
}
const sponsorForm = () => openForm({
  title: "كن راعي Pausa", text: "اكتب بياناتك وهنكلمك نتفق على التفاصيل.", submit: "ابعت الطلب",
  fields: [{ name: "name", label: "الاسم أو الشركة", attrs: { minlength: 2, maxlength: 80 } }, { name: "phone", label: "رقم التليفون", type: "tel", attrs: { autocomplete: "tel", dir: "ltr" } },
    { name: "email", label: "البريد (اختياري)", type: "email", required: false, attrs: { autocomplete: "email", dir: "ltr", maxlength: 120 } }, { name: "link", label: "صفحتك أو موقعك (اختياري)", type: "url", required: false, attrs: { dir: "ltr", maxlength: 300, placeholder: "https://" } },
    { name: "body", label: "حابب ترعى إيه، وإزاي؟", type: "textarea", wide: true, attrs: { minlength: 5, maxlength: 1500 } }],
  onSubmit: async values => { await api("POST", "/api/requests", { kind: "sponsor", ...values }); toast("طلبك وصل. هنكلمك على رقمك."); }
});

function jobsPage(view) {
  document.title = "اشتغل معانا | Pausa"; // same as seo.js
  const fields = [{ name: "name", label: "الاسم", attrs: { autocomplete: "name", minlength: 2, maxlength: 80 } }, { name: "phone", label: "رقم التليفون", type: "tel", attrs: { autocomplete: "tel", dir: "ltr" } },
    { name: "subject", label: "الوظيفة اللي عايزها", attrs: { minlength: 2, maxlength: 80 } }, { name: "area", label: "المحافظة", options: [["", "اختار"], ...meta.governorates.map(g => [g, g])] },
    { name: "email", label: "البريد (اختياري)", type: "email", required: false, attrs: { autocomplete: "email", dir: "ltr", maxlength: 120 } }, { name: "link", label: "لينك الـ CV أو شغلك (اختياري)", type: "url", required: false, attrs: { dir: "ltr", maxlength: 300, placeholder: "https://" } },
    { name: "body", label: "خبرتك، وليه حابب تشتغل معانا؟", type: "textarea", wide: true, attrs: { minlength: 5, maxlength: 1500 } }];
  view.innerHTML = `<div class="stack narrow"><section class="stack" style="gap:6px"><h1>اشتغل مع Pausa</h1><p class="muted">سيب بياناتك، ولو فيه شغل مناسب ليك هنكلمك.</p></section>
    <form class="panel stack"><div class="fields">${fields.map(fieldHtml).join("")}</div><p class="muted small">بياناتك بتوصل لإدارة Pausa بس.</p><p class="error" role="alert"></p><div><button class="btn">ابعت الطلب</button></div></form></div>`;
  const form = $("form", view), sent = keepDraft(form, "jobs");
  form.onsubmit = async event => {
    event.preventDefault();
    const button = $(".btn", form);
    button.disabled = true; $(".error", form).textContent = "";
    try {
      await api("POST", "/api/requests", { kind: "job", ...Object.fromEntries(new FormData(form)) });
      sent();
      if (form.isConnected) form.outerHTML = `<div class="panel stack" role="status"><h2>طلبك وصل</h2><p>شكراً لاهتمامك. لو فيه شغل مناسب ليك هنكلمك على رقمك.</p><div><a class="btn" href="/" data-go>الصفحة الرئيسية</a></div></div>`;
    } catch (error) { $(".error", form).textContent = error.message; } finally { button.disabled = false; }
  };
}
