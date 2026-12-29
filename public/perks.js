/* Prices that follow the clock, loyalty hours and the WhatsApp bill. dashboard.js opens these. */
function perkPages(page) {
  let perks = null;
  const dayName = date => cairo({ day: "numeric", month: "long" }).format(Date.parse(date + "T12:00:00Z"));
  async function drawPerks() {
    perks = await api("GET", "/api/owner/perks");
    if (page.current() !== "perks") return;
    const { rules, loyalty_hours: hours, members, packages, sold, coupons } = perks;
    page.paint(`<section class="panel stack"><div class="row between"><h2>السعر حسب الوقت</h2><button class="btn slim" data-add-rule>+ سعر</button></div>
        <p class="muted">سعر الرومات اللي كاتبه هو الأساس. هنا تخليه أرخص أو أعلى في أيام وساعات معينة، والعدّاد والحجز بيحسبوه لوحدهم. الجلسة الشغالة بتكمّل بالأسعار اللي بدأت بيها.</p>
        <div class="lines">${rules.map(r => `<div class="row between" data-id="${r.id}"><div><strong>${esc(r.name)}</strong><p class="muted small">${ruleText(r)}</p></div><button class="btn ghost slim" data-delete-rule="${r.id}" data-title="${esc(r.name)}">حذف</button></div>`).join("") || `<p class="muted">السعر ثابت طول الوقت.</p>`}</div></section>
      <section class="panel stack"><div class="row between"><h2>نقط الولاء</h2><button class="btn slim" data-loyalty>${hours ? "تعديل" : "شغّلها"}</button></div>
        <p class="muted">${hours ? `${loyaltyRule(hours)}. اكتب تليفون العميل وانت بتنهي الجلسة، وساعاته بتتجمع لوحدها.` : "كل عدد ساعات لعب بساعة هدية، والحساب برقم تليفون العميل. مقفولة دلوقتي."}</p>
        ${hours ? `<div><button class="btn ghost slim" data-adjust>زوّد أو نقّص رصيد عميل</button></div>${tableHtml(members, [["العميل", m => `${esc(m.name || "من غير اسم")} <span class="ltr muted small">${esc(m.phone)}</span>`], ["الرصيد", m => hoursLabel(m.minutes), true], ["هدايا جاهزة", m => m.gifts ? hoursLabel(m.gifts * 60) : "لسه", true]], "لسه مفيش عملاء متسجلين.")}` : ""}</section>
      <section class="panel stack"><div class="row between"><h2>الباقات والاشتراكات</h2><button class="btn slim" data-add-package>+ باقة</button></div>
        <p class="muted">ساعات بيدفعها العميل مقدّم، أو اشتراك بمدة. بتتباع برقم التليفون، وتمنها بيتحسب إيراد يوم البيع، والجلسات بتتخصم منها.</p>
        <div class="lines">${packages.map(p => `<div class="row between" data-id="${p.id}"><div><strong>${esc(p.name)}</strong><p class="muted small">${packageText(p)}</p></div><div class="row"><strong class="num">${money(p.price)}</strong><button class="btn ghost slim" data-delete-package="${p.id}" data-title="${esc(p.name)}">حذف</button></div></div>`).join("") || `<p class="muted">اعمل أول باقة، وهتظهر للعملاء على صفحتك.</p>`}</div>
        ${packages.length ? `<div><button class="btn ghost slim" data-sell-package>بيع باقة لعميل</button></div>` : ""}
        ${sold.length ? tableHtml(sold, [["العميل", s => `${esc(s.guest_name || "من غير اسم")} <span class="ltr muted small">${esc(s.phone)}</span>`], ["الباقة", s => esc(s.name)], ["الرصيد", s => s.expires_at && s.expires_at < page.now() ? "انتهت" : leftText(s)], ["المدفوع", s => money(s.price), true], ["", s => `<button class="link" data-undo-package="${s.id}" data-title="${esc(s.name)}">حذف</button>`]], "") : ""}</section>
      <section class="panel stack"><div class="row between"><h2>كوبونات الخصم</h2><button class="btn slim" data-add-coupon>+ كوبون</button></div>
        <p class="muted">كود تبعته لعملاءك، يكتبوه وهما بيحجزوا أو يقولوه وهما بيحاسبوا.</p>
        <div class="lines">${coupons.map(c => `<div class="row between" data-id="${c.id}"><div><strong class="ltr">${esc(c.code)}</strong><p class="muted small">خصم ${c.kind === "percent" ? `${c.value}%` : money(c.value)}${c.until ? `، لحد ${dayName(c.until)}` : ""}${c.once ? "، مرة لكل عميل" : ""}</p><p class="muted small">اتستخدم ${c.uses}${c.max_uses === null ? "" : ` من ${c.max_uses}`}${c.given ? `، ووفّر للعملاء ${money(c.given)}` : ""}</p></div><button class="btn ghost slim" data-delete-coupon="${c.id}" data-title="${esc(c.code)}">حذف</button></div>`).join("") || `<p class="muted">لسه مفيش كوبونات.</p>`}</div></section>`);
  }

  /* What a session's end asks about its customer: the phone for the bill, the loyalty hours and a package, and a coupon. */
  const guestFields = session => [{ name: "guest_phone", label: "تليفون العميل (اختياري، للفاتورة والولاء والباقات)", type: "tel", required: false, value: session.customer_phone, attrs: { dir: "ltr", inputmode: "tel" } }, { name: "coupon", label: "كود خصم (اختياري)", required: false, value: session.coupon, attrs: { dir: "ltr", maxlength: 20, autocapitalize: "characters", autocomplete: "off" } }];
  /** The form's one choice, a free hour or a package, as the server takes it. */
  const guestValues = ({ use, ...values }) => ({ ...values, gift: use === "gift", package: use && use !== "gift" ? Number(use) : "" });
  function guestSetup(dialog, session, bill) {
    const phone = $("[name=guest_phone]", dialog), coupon = $("[name=coupon]", dialog), total = $("[name=total]", dialog);
    const box = document.createElement("div");
    box.className = "wide stack"; box.style.gap = "6px";
    coupon.closest("label").after(box);
    let asked = "", due = bill.total, offers = "", timer, request = 0;
    const typed = () => { const number = phone.value.replace(/[\s()-]/g, ""); return /^\+?\d{11,15}$/.test(number) ? number : ""; };
    async function look() {
      const use = $("[name=use]", box)?.value || "", body = { guest_phone: typed(), coupon: coupon.value, use }, key = JSON.stringify(body);
      if (key === asked) return;
      asked = key;
      const mine = ++request;
      let q, problem = "";
      try { q = await api("POST", `/api/sessions/${session.id}/quote`, guestValues(body)); }
      catch (error) { problem = error.message; q = await api("POST", `/api/sessions/${session.id}/quote`, { guest_phone: body.guest_phone }).catch(() => null); }
      if (mine !== request || !q) return;
      const m = q.offers.loyalty?.hours ? q.offers.loyalty : null, options = [...(m?.gifts ? [["gift", `ساعة هدية (خصم ${money(q.offers.gift_value)})`]] : []), ...q.offers.packages.map(p => [p.id, `${p.name}، ${leftText(p)} (خصم ${money(p.value)})`])];
      const drawn = JSON.stringify([m, options]);
      if (drawn !== offers) box.innerHTML = `${m ? `<p class="muted small">${m.name ? esc(m.name) + "، " : ""}رصيده ${hoursLabel(m.minutes)} من ${hoursLabel(m.hours * 60)}.</p>` : ""}${options.length ? fieldHtml({ name: "use", label: "العميل عنده رصيد. تخصم منه؟", required: false, options: [["", "لا، هيدفع عادي"], ...options] }) : ""}<p class="small" data-note role="status"></p>`;
      offers = drawn;
      const note = $("[data-note]", box);
      note.className = `small ${problem ? "error" : "available"}`;
      note.textContent = problem || (q.coupon_off ? `الكود خصم ${money(q.coupon_off)}.` : "");
      // A total typed by hand stays until something here changes what is due.
      if (q.total !== due) { due = q.total; total.value = due; }
      if ((($("[name=use]", box)?.value) || "") !== use) look();
    }
    const soon = () => { clearTimeout(timer); timer = setTimeout(look, 350); };
    phone.addEventListener("input", soon); coupon.addEventListener("input", soon); box.addEventListener("change", look);
    look();
  }
  /** Shows the finished session's bill, ready to send. */
  async function receipt(id, placeName) {
    const r = await api("GET", `/api/sessions/${id}/receipt`), off = r.time_amount + r.items.reduce((n, i) => n + i.price * i.qty, 0) - r.gift - r.package_value - r.coupon_off - r.total;
    const lines = [["وقت اللعب، " + r.room_name, r.time_amount], ...r.items.map(i => [`${i.name}${i.qty > 1 ? ` × ${i.qty}` : ""}`, i.price * i.qty]), ...(r.gift ? [["ساعة هدية", -r.gift]] : []), ...(r.package_value ? [[`مخصوم من «${r.package || "باقة"}»`, -r.package_value]] : []), ...(r.coupon_off ? [[`كود خصم ${r.coupon || ""}`.trim(), -r.coupon_off]] : []), ...(off ? [[off > 0 ? "خصم" : "إضافة", -off]] : [])];
    const text = [`فاتورتك من ${placeName}`, `${dayAndTime(r.started_at)} لحد ${clock(r.ended_at)}`, "", ...lines.map(([label, value]) => `${label}: ${money(value)}`), `الإجمالي: ${money(r.total)}`, ...(r.debt ? [`منه على الحساب: ${money(r.debt)}`] : []),
      ...(r.loyalty?.hours ? ["", `رصيدك ${hoursLabel(r.loyalty.minutes)} لعب${r.loyalty.gifts ? `، وليك ${hoursLabel(r.loyalty.gifts * 60)} هدية` : `، و${loyaltyRule(r.loyalty.hours)}`}.`] : []), "", "نورتنا!"].join("\n");
    openForm({
      title: "فاتورة الجلسة", submit: "ابعت على واتساب", draft: false, html: `<div class="lines">${lines.map(([label, value]) => sumLine(esc(label), value)).join("")}${sumLine("الإجمالي", r.total, true)}</div>`,
      fields: [{ name: "phone", label: "تليفون العميل (سيبه فاضي وتختاره من واتساب)", type: "tel", wide: true, required: false, value: r.phone, attrs: { dir: "ltr" } }],
      onSubmit: async ({ phone }) => { window.open(whatsappLink(phone.replace(/[\s()-]/g, ""), text), "_blank", "noopener"); }
    });
  }

  function click(button) {
    const d = button.dataset;
    if ("addRule" in d) {
      openForm({
        title: "سعر حسب الوقت", submit: "حفظ", draft: false,
        fields: [{ name: "name", label: "الاسم اللي هيظهر للعملاء", wide: true, attrs: { maxlength: 40, placeholder: "سعر الصبح" } }, { name: "way", label: "السعر", options: [["less", "أرخص بنسبة"], ["more", "أعلى بنسبة"]] }, { name: "percent", label: "النسبة %", type: "number", value: 20, attrs: { min: 1, max: 200 } },
          { name: "from", label: "من الساعة", type: "time", value: "10:00" }, { name: "to", label: "لحد الساعة", type: "time", value: "16:00" }],
        after: dialog => $(".fields", dialog).insertAdjacentHTML("beforeend", `<div class="wide stack" style="gap:6px"><span class="muted small">الأيام. لو الوقت بيعدّي نص الليل، بيتحسب على اليوم اللي بدأ فيه.</span><div class="row">${WEEKDAYS.map((day, i) => `<label class="check"><input type="checkbox" data-day="${i}" checked>${day}</label>`).join("")}</div></div>`),
        onSubmit: async values => {
          const days = [...document.querySelectorAll("dialog [data-day]:checked")].map(x => Number(x.dataset.day));
          await api("POST", "/api/owner/price-rules", { ...values, days }); await page.reload(); await drawPerks(); toast("السعر اتحفظ، وظاهر للعملاء على صفحتك.");
        }
      });
    } else if (d.deleteRule) openForm({ title: `تحذف «${d.title}»؟`, text: "الجلسات الشغالة والحجوزات القديمة مش هيتغير حسابها.", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/price-rules/${d.deleteRule}`); await page.reload(); await drawPerks(); } });
    else if ("loyalty" in d) openForm({
      title: "نقط الولاء", submit: "حفظ", draft: false, text: "بتظهر للعملاء على صفحة مكانك. اكتب 0 لو عايز تقفلها، والأرصدة بتفضل محفوظة.",
      fields: [{ name: "hours", label: "كام ساعة لعب بساعة هدية؟", type: "number", wide: true, value: perks.loyalty_hours || 10, attrs: { min: 0, max: 100 } }],
      onSubmit: async values => { await api("PUT", "/api/owner/loyalty", values); await drawPerks(); toast("اتحفظ."); }
    });
    else if ("adjust" in d) openForm({
      title: "رصيد عميل", submit: "حفظ", text: "لو عنده ساعات من كارت قديم، أو عشان تصلّح غلطة.",
      fields: [{ name: "phone", label: "التليفون", type: "tel", attrs: { dir: "ltr" } }, { name: "name", label: "الاسم (اختياري)", required: false, attrs: { maxlength: 60 } }, { name: "way", label: "العملية", options: [["more", "زوّد"], ["less", "نقّص"]] }, { name: "hours", label: "عدد الساعات", type: "number", attrs: { min: 0.5, step: 0.5 } }],
      onSubmit: async values => { await api("POST", "/api/owner/loyalty/adjust", values); await drawPerks(); toast("الرصيد اتعدّل."); }
    });
    else if ("addPackage" in d) openForm({
      title: "باقة جديدة", submit: "حفظ", text: "اكتب عدد الساعات أو المدة أو الاتنين. من غير ساعات يبقى اشتراك بلعب مفتوح.",
      fields: [{ name: "name", label: "اسم الباقة", attrs: { maxlength: 40, placeholder: "باقة 5 ساعات" } }, { name: "price", label: "السعر (جنيه)", type: "number", attrs: { min: 0, step: "any" } }, { name: "hours", label: "عدد الساعات (اختياري)", type: "number", required: false, attrs: { min: 0.5, step: 0.5 } }, { name: "days", label: "صالحة كام يوم؟ (اختياري)", type: "number", required: false, attrs: { min: 1, max: 400 } }],
      onSubmit: async values => { await api("POST", "/api/owner/packages", values); await page.reload(); await drawPerks(); toast("الباقة اتحفظت، وظاهرة للعملاء على صفحتك."); }
    });
    else if ("sellPackage" in d) openForm({
      title: "بيع باقة", submit: "تم الدفع", text: "الباقة بتتسجل على رقم التليفون. اكتبه تاني وانت بتنهي الجلسة عشان تخصم منها.",
      fields: [{ name: "package_id", label: "الباقة", wide: true, options: page.packages().map(p => [p.id, `${p.name}، ${money(p.price)}`]) }, { name: "phone", label: "تليفون العميل", type: "tel", attrs: { dir: "ltr", inputmode: "tel" } }, { name: "name", label: "الاسم (اختياري)", required: false, attrs: { maxlength: 60 } }, paidField],
      onSubmit: async values => { await api("POST", "/api/owner/package-sales", values); await page.reload(); if (page.current() === "perks") await drawPerks(); toast("الباقة اتسجلت للعميل."); }
    });
    else if (d.deletePackage) openForm({ title: `تحذف «${d.title}»؟`, text: "مش هتتباع تاني. اللي اشتراها قبل كده رصيده زي ما هو.", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/packages/${d.deletePackage}`); await page.reload(); await drawPerks(); } });
    else if (d.undoPackage) openForm({ title: `تلغي بيع «${d.title}»؟`, text: "لو اتسجلت غلط أو رجّعت الفلوس. تمنها هيتشال من الإيرادات.", submit: "إلغاء البيع", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/package-sales/${d.undoPackage}`); await page.reload(); await drawPerks(); } });
    else if ("addCoupon" in d) openForm({
      title: "كوبون خصم", submit: "حفظ",
      fields: [{ name: "code", label: "الكود", wide: true, attrs: { minlength: 3, maxlength: 20, placeholder: "EID25", dir: "ltr", autocomplete: "off" } }, { name: "kind", label: "نوع الخصم", options: [["percent", "نسبة %"], ["amount", "مبلغ بالجنيه"]] }, { name: "value", label: "القيمة", type: "number", attrs: { min: 1, step: "any" } },
        { name: "until", label: "آخر يوم (اختياري)", type: "date", required: false, attrs: { min: isoDay(page.now() - 6 * 3600000) } }, { name: "max_uses", label: "أقصى عدد مرات (اختياري)", type: "number", required: false, attrs: { min: 1 } }, { name: "once", label: "مرة واحدة لكل عميل", type: "checkbox", value: true }],
      onSubmit: async values => { await api("POST", "/api/owner/coupons", values); await drawPerks(); toast("الكوبون شغال."); }
    });
    else if (d.deleteCoupon) openForm({ title: `تحذف كود ${d.title}؟`, text: "مش هيتقبل تاني. الحجوزات اللي اتعملت بيه سعرها زي ما هو.", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/coupons/${d.deleteCoupon}`); await drawPerks(); } });
    else return false;
    return true;
  }
  return { drawPerks, guestValues, guestFields, guestSetup, receipt, click };
}
