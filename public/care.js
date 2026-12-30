/* Faults and maintenance of the devices, customers' complaints and ratings. dashboard.js opens these. */
const COMPLAINT = { new: ["جديدة", "pending"], working: ["بتتراجع", "confirmed"], solved: ["اتحلت", ""] };
const ABOUT = ["المعاملة", "الأجهزة والدراعات", "النضافة", "الحساب والسعر", "الحجز", "حاجة تانية"];
const complaintForm = (place, customer, done) => openForm({
  title: `شكوى على ${place.name}`, submit: "ابعت الشكوى", text: "بتوصل لصاحب المكان بس، ومش بتظهر لحد. هتلاقي رده في «حجوزاتي».",
  fields: [{ name: "about", label: "عن إيه؟", wide: true, options: ABOUT.map(a => [a, a]) }, { name: "body", label: "إيه اللي حصل؟", type: "textarea", wide: true, attrs: { minlength: 5, maxlength: 1000 } }, { name: "name", label: "اسمك", value: customer.name, attrs: { minlength: 2, maxlength: 60 } }, { name: "phone", label: "تليفونك لو عايزه يكلمك (اختياري)", type: "tel", required: false, attrs: { dir: "ltr" } }],
  onSubmit: async values => { await api("POST", "/api/complaints", { placeId: place.id, ...values }); toast("شكوتك وصلت لصاحب المكان."); done?.(); }
});

function carePages(page, accounts) {
  const EVERY = [[0, "مرة واحدة"], [7, "كل أسبوع"], [14, "كل أسبوعين"], [30, "كل شهر"], [60, "كل شهرين"], [90, "كل 3 شهور"], [180, "كل 6 شهور"], [365, "كل سنة"]];
  const day = date => cairo({ weekday: "short", day: "numeric", month: "short" }).format(Date.parse(date + "T12:00:00Z"));
  let care = null, complaints = [], reviews = [];
  async function drawCare() {
    care = await api("GET", "/api/owner/care");
    if (page.current() !== "care") return;
    const { open, done, upkeep, today } = care, by = name => name ? `، ${esc(name)}` : "";
    page.paint(`<section class="panel stack"><div class="row between"><h2>الأعطال</h2>${care.rooms.length ? `<button class="btn slim" data-add-fault>+ عطل</button>` : ""}</div>
        <div class="lines">${open.map(f => `<div class="row between" data-id="${f.id}"><div><p><strong>${esc(f.room_name)}</strong>، ${esc(f.title)}</p><p class="muted small">${dayAndTime(f.opened_at)}${by(f.by_name)}${f.out ? ` <span class="badge rejected">خارج الخدمة</span>` : ""}</p></div>
          <div class="row"><button class="btn good slim" data-fix="${f.id}" data-title="${esc(f.room_name)}">اتصلّح</button><button class="btn ghost slim" data-out="${f.id}" data-to="${f.out ? "" : 1}">${f.out ? "رجّعها للخدمة" : "وقّفها عن الخدمة"}</button>${page.staff ? "" : `<button class="btn ghost slim" data-drop-fault="${f.id}">حذف</button>`}</div></div>`).join("") || `<p class="muted">مفيش أعطال مفتوحة. لما دراع أو جهاز يعطل، سجّله هنا عشان ميتنسيش.</p>`}</div></section>
      <section class="panel stack"><div class="row between"><h2>مواعيد الصيانة</h2>${page.staff || !care.rooms.length ? "" : `<button class="btn slim" data-add-upkeep>+ ميعاد</button>`}</div>
        <div class="lines">${upkeep.map(u => `<div class="row between" data-id="${u.id}"><div><p><strong>${esc(u.room_name)}</strong>، ${esc(u.name)}</p><p class="muted small">${day(u.next_on)}${u.every_days ? `، ${EVERY.find(e => e[0] === u.every_days)[1]}` : ""}${u.next_on <= today ? ` <span class="badge pending">${u.next_on < today ? "متأخرة" : "النهارده"}</span>` : ""}</p></div>
          <div class="row"><button class="btn ${u.next_on <= today ? "good" : "ghost"} slim" data-upkeep-done="${u.id}">اتعملت</button>${page.staff ? "" : `<button class="btn ghost slim" data-drop-upkeep="${u.id}">حذف</button>`}</div></div>`).join("") || `<p class="muted">زي تنضيف الأجهزة من التراب كل 3 شهور. هنفكّرك في ميعادها.</p>`}</div></section>
      <section class="panel stack"><h2>سجل الصيانة</h2>${tableHtml(done, [["الجهاز", f => esc(f.room_name)], ["الشغل", f => `${esc(f.title)}${f.fix_note ? `<br><span class="muted small">${esc(f.fix_note)}</span>` : ""}`], ["اتعمل", f => `${dayAndTime(f.fixed_at)}${by(f.fixed_by)}`], ...(page.staff ? [] : [["التكلفة", f => f.cost ? money(f.cost) : "", true]])], "لسه مفيش حاجة متسجلة.")}</section>`);
  }
  async function drawComplaints() {
    complaints = await api("GET", "/api/owner/complaints");
    if (page.current() !== "complaints") return;
    page.paint(`<section class="panel stack"><h2>شكاوى العملاء</h2><p class="muted">بتوصلك انت بس، والموظفين مش بيشوفوها. ردك بيوصل للعميل إيميل وإشعار.</p><div class="lines">${complaints.map(c => `<div class="stack" style="gap:4px" data-id="${c.id}"><div class="row between"><p><strong>${esc(c.name)}</strong>${c.phone ? ` <a class="ltr" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : ""}، ${esc(c.about)}</p><span class="badge ${COMPLAINT[c.status][1]}">${COMPLAINT[c.status][0]}</span></div>
      <p>${esc(c.body)}</p><p class="muted small">${dayAndTime(c.created_at)}</p>${c.reply ? `<p class="small">ردك: ${esc(c.reply)}</p>` : ""}<div><button class="btn ${c.status === "solved" ? "ghost" : ""} slim" data-answer="${c.id}">${c.reply ? "عدّل الرد" : "رد"}</button></div></div>`).join("") || `<p class="muted">مفيش شكاوى. العميل بيبعتها من صفحة مكانك.</p>`}</div></section>`);
  }
  async function drawReviews() {
    const { count, rating, reviews: list } = await api("GET", "/api/owner/reviews");
    if (page.current() !== "reviews") return;
    reviews = list;
    page.paint(`<section class="panel stack"><div class="row between"><h2>تقييمات العملاء</h2>${count ? `<span class="num"><strong>★ ${rating}</strong> <span class="muted small">(${count})</span></span>` : ""}</div><p class="muted">ردك بيظهر تحت التقييم في صفحة مكانك، وكل اللي بيفتحها بيشوفه.</p><div class="lines">${reviews.map(r => `<div class="stack" style="gap:6px" data-id="${r.id}"><p><strong>${esc(r.author)}</strong> <span class="num">★ ${r.rating}</span> ${r.visited ? `<span class="verified">✓ زيارة مؤكدة</span> ` : ""}<span class="muted small">${dayAndTime(r.created_at)}</span></p>
      ${r.comment ? `<p>${esc(r.comment)}</p>` : `<p class="muted small">من غير تعليق.</p>`}${r.reply ? replyHtml("ردك", r.reply) : ""}${r.changed ? `<p class="small"><span class="badge pending">العميل عدّل تقييمه بعد ردك. راجع الرد لو لسه مناسب.</span></p>` : ""}
      <div class="row"><button class="btn ${r.reply ? "ghost" : ""} slim" data-review-reply="${r.id}">${r.reply ? "عدّل الرد" : "رد"}</button>${r.reply ? `<button class="btn ghost slim" data-review-clear="${r.id}">شيل الرد</button>` : ""}</div></div>`).join("") || `<p class="muted">لسه مفيش تقييمات. العميل بيقيّم من صفحة مكانك أو من «حجوزاتي».</p>`}</div></section>`);
  }
  const again = message => async () => { await page.reload(); if (page.current() === "care") await drawCare(); if (message) toast(message); };
  const warn = ({ bookings }) => { if (bookings) toast(`فيه ${bookings === 1 ? "حجز مؤكد" : `${bookings} حجوزات مؤكدة`} على الروم دي. كلّم ${bookings === 1 ? "صاحبه" : "أصحابهم"} من «الحجوزات».`, true); };
  function click(button) {
    const d = button.dataset;
    if ("addFault" in d) openForm({
      title: "عطل جديد", submit: "سجّل", fields: [{ name: "room", label: "الروم أو الجهاز", wide: true, options: care.rooms.map(r => [r.id, r.name]) }, { name: "title", label: "المشكلة", wide: true, attrs: { maxlength: 120, placeholder: "الدراع التاني مش بيشحن" } }, { name: "out", label: "وقّف الروم عن الخدمة لحد ما تتصلّح (متتحجزش ولا تشتغل)", type: "checkbox" }],
      onSubmit: async values => { const answer = await api("POST", "/api/owner/faults", values); await again("اتسجل.")(); warn(answer); }
    });
    else if (d.fix) openForm({
      title: `${d.title} اتصلّحت`, submit: "تمام", draft: false, fields: [{ name: "note", label: "اتعمل إيه؟ (اختياري)", wide: true, required: false, attrs: { maxlength: 200 } }, ...(page.staff && !page.shift() ? [] : [{ name: "cost", label: page.staff ? "التكلفة من الدرج (اختياري)" : "التكلفة (اختياري، بتتسجل مصروف صيانة)", type: "number", wide: true, required: false, attrs: { min: 0, step: "any" } }]), ...(page.staff ? [] : accounts.drawerField("اتدفعت من درج الوردية"))],
      onSubmit: async values => { await api("POST", `/api/owner/faults/${d.fix}/fix`, values); await again("اتسجل في سجل الصيانة.")(); }
    });
    else if (d.out) run(button, async () => { const answer = await api("POST", `/api/owner/faults/${d.out}/out`, { out: Boolean(d.to) }); await again()(); warn(answer); });
    else if (d.dropFault) openForm({ title: "تحذف العطل ده؟", text: "لو اتسجل بالغلط. لو اتصلّح، دوس «اتصلّح» عشان يفضل في السجل.", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/faults/${d.dropFault}`); await again()(); } });
    else if ("addUpkeep" in d) openForm({
      title: "ميعاد صيانة", submit: "حفظ", fields: [{ name: "name", label: "الصيانة", wide: true, attrs: { maxlength: 80, placeholder: "تنضيف من التراب" } }, { name: "room", label: "الروم أو الجهاز", options: [["all", "كل الرومات"], ...care.rooms.map(r => [r.id, r.name])] }, { name: "next_on", label: "أول ميعاد", type: "date", value: care.today, attrs: { min: care.today } }, { name: "every_days", label: "التكرار", options: EVERY, value: 90 }],
      onSubmit: async values => { await api("POST", "/api/owner/upkeep", values); await again("الميعاد اتحفظ.")(); }
    });
    else if (d.upkeepDone) run(button, async () => { await api("POST", `/api/owner/upkeep/${d.upkeepDone}/done`); await again("اتسجلت في سجل الصيانة.")(); });
    else if (d.dropUpkeep) run(button, async () => { await api("DELETE", `/api/owner/upkeep/${d.dropUpkeep}`); await again()(); });
    else if (d.answer) {
      const c = complaints.find(x => x.id === Number(d.answer));
      openForm({
        title: `رد على ${c.name}`, submit: "ابعت الرد", text: c.body, fields: [{ name: "reply", label: "ردك", type: "textarea", wide: true, required: false, value: c.reply, attrs: { maxlength: 600 } }, { name: "status", label: "الحالة", wide: true, value: c.status, options: [["working", "بتتراجع، ولسه هتابعها"], ["solved", "اتحلت"]] }],
        onSubmit: async values => { await api("POST", `/api/owner/complaints/${c.id}`, values); await page.reload(); await drawComplaints(); toast("الرد وصل للعميل."); }
      });
    } else if (d.reviewReply) {
      const r = reviews.find(x => x.id === Number(d.reviewReply));
      openForm({
        title: `رد على ${r.author}`, submit: "انشر الرد", text: `★ ${r.rating}${r.comment ? `، ${r.comment}` : ""}`, fields: [{ name: "reply", label: "ردك (بيظهر لكل الناس)", type: "textarea", wide: true, value: r.reply, attrs: { maxlength: 600, placeholder: "شكراً ليك، مستنيينك تاني" } }],
        onSubmit: async values => { await api("POST", `/api/owner/reviews/${r.id}`, values); await drawReviews(); toast("ردك ظهر على صفحة مكانك."); }
      });
    } else if (d.reviewClear) openForm({ title: "تشيل ردك؟", text: "التقييم نفسه هيفضل زي ما هو.", submit: "شيل الرد", tone: "bad", onSubmit: async () => { await api("POST", `/api/owner/reviews/${d.reviewClear}`, { reply: "" }); await drawReviews(); toast("الرد اتشال."); } });
    else return false;
    return true;
  }
  return { drawCare, drawComplaints, drawReviews, click };
}
