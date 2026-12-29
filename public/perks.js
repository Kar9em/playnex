/* Prices that follow the clock, loyalty hours and the WhatsApp bill. dashboard.js opens these. */
function perkPages(page) {
  let perks = null;
  async function drawPerks() {
    perks = await api("GET", "/api/owner/perks");
    if (page.current() !== "perks") return;
    const { rules, loyalty_hours: hours, members } = perks;
    page.paint(`<section class="panel stack"><div class="row between"><h2>السعر حسب الوقت</h2><button class="btn slim" data-add-rule>+ سعر</button></div>
        <p class="muted">سعر الرومات اللي كاتبه هو الأساس. هنا تخليه أرخص أو أعلى في أيام وساعات معينة، والعدّاد والحجز بيحسبوه لوحدهم. الجلسة الشغالة بتكمّل بالأسعار اللي بدأت بيها.</p>
        <div class="lines">${rules.map(r => `<div class="row between" data-id="${r.id}"><div><strong>${esc(r.name)}</strong><p class="muted small">${ruleText(r)}</p></div><button class="btn ghost slim" data-delete-rule="${r.id}" data-title="${esc(r.name)}">حذف</button></div>`).join("") || `<p class="muted">السعر ثابت طول الوقت.</p>`}</div></section>
      <section class="panel stack"><div class="row between"><h2>نقط الولاء</h2><button class="btn slim" data-loyalty>${hours ? "تعديل" : "شغّلها"}</button></div>
        <p class="muted">${hours ? `${loyaltyRule(hours)}. اكتب تليفون العميل وانت بتنهي الجلسة، وساعاته بتتجمع لوحدها.` : "كل عدد ساعات لعب بساعة هدية، والحساب برقم تليفون العميل. مقفولة دلوقتي."}</p>
        ${hours ? `<div><button class="btn ghost slim" data-adjust>زوّد أو نقّص رصيد عميل</button></div>${tableHtml(members, [["العميل", m => `${esc(m.name || "من غير اسم")} <span class="ltr muted small">${esc(m.phone)}</span>`], ["الرصيد", m => hoursLabel(m.minutes), true], ["هدايا جاهزة", m => m.gifts ? hoursLabel(m.gifts * 60) : "لسه", true]], "لسه مفيش عملاء متسجلين.")}` : ""}</section>`);
  }

  /* The customer's phone at the end of a session: for the bill and the loyalty hours. */
  const guestFields = (session, bill) => [{ name: "guest_phone", label: `تليفون العميل (اختياري، ${bill.gift_value ? "لنقط الولاء و" : ""}لفاتورة واتساب)`, type: "tel", wide: true, required: false, value: session.customer_phone, attrs: { dir: "ltr", inputmode: "tel" } }];
  function guestSetup(dialog, bill) {
    const phone = $("[name=guest_phone]", dialog), total = $("[name=total]", dialog);
    if (!bill.gift_value) return;
    const box = document.createElement("div");
    box.className = "wide stack"; box.style.gap = "4px";
    phone.closest("label").after(box);
    let asked = "", taken = 0; // taken: what the gift took off the total
    const untake = () => { if (taken) { total.value = Number(total.value) + taken; taken = 0; } };
    async function look() {
      const number = phone.value.replace(/[\s()-]/g, "");
      if (number === asked) return;
      asked = number; untake(); box.innerHTML = "";
      if (!/^\+?\d{11,15}$/.test(number)) return;
      const m = await api("GET", `/api/owner/loyalty/lookup?phone=${encodeURIComponent(number)}`).catch(() => null);
      if (!m || asked !== number) return;
      box.innerHTML = `<p class="muted small">${m.name ? esc(m.name) + "، " : ""}رصيده ${hoursLabel(m.minutes)} من ${hoursLabel(m.hours * 60)}.</p>${m.gifts ? fieldHtml({ name: "gift", label: `استخدم ساعة هدية (خصم ${money(bill.gift_value)})`, type: "checkbox" }) : ""}`;
      const gift = $("[name=gift]", box);
      if (gift) gift.onchange = () => { if (gift.checked) { taken = Math.min(bill.gift_value, Number(total.value)); total.value = Number(total.value) - taken; } else untake(); };
    }
    phone.addEventListener("input", look);
    look();
  }
  /** Shows the finished session's bill, ready to send. */
  async function receipt(id, placeName) {
    const r = await api("GET", `/api/sessions/${id}/receipt`), off = r.time_amount + r.items.reduce((n, i) => n + i.price * i.qty, 0) - r.gift - r.total;
    const lines = [["وقت اللعب، " + r.room_name, r.time_amount], ...r.items.map(i => [`${i.name}${i.qty > 1 ? ` × ${i.qty}` : ""}`, i.price * i.qty]), ...(r.gift ? [["ساعة هدية", -r.gift]] : []), ...(off ? [[off > 0 ? "خصم" : "إضافة", -off]] : [])];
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
    else return false;
    return true;
  }
  return { drawPerks, guestFields, guestSetup, receipt, click };
}
