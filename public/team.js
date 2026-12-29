/* Staff accounts and the shift's cash drawer. dashboard.js opens these tabs. */
function teamPages(page, accounts) {
  const signed = value => value === 0 ? "مظبوطة" : value < 0 ? `عجز ${money(-value)}` : `زيادة ${money(value)}`;
  const look = value => value === 0 ? "confirmed" : value < 0 ? "rejected" : "pending";
  const row = (label, value) => value ? sumLine(label, value) : "";
  const drawerLines = s => `<div class="lines">${sumLine("أول الوردية", s.opening)}${sumLine(`كاش الجلسات (${s.sessions})`, s.sessions_cash)}${row("كاش البيع من غير جلسة", s.sales_cash)}${row("كاش اتسدد من الشكك", s.debts_cash)}${row("إيرادات اتحطت في الدرج", s.income)}${row("مصروفات من الدرج", -s.expenses)}${row("مشتريات من الدرج", -s.purchases)}${row("سحب وإضافة", s.moved)}${sumLine("المفروض في الدرج", s.expected, true)}</div>
    ${s.transfer || s.debt || s.discounts ? `<p class="muted small">بره الدرج: ${[s.transfer && `تحويلات ${money(s.transfer)}`, s.debt && `على الحساب ${money(s.debt)}`, s.discounts && `${s.discounts > 0 ? "خصومات" : "زيادة على الحساب"} ${money(Math.abs(s.discounts))}`].filter(Boolean).join("، ")}.</p>` : ""}`;
  const movesHtml = moves => moves.length ? `<p class="muted small">${moves.map(m => `${m.amount < 0 ? "سحب" : "إضافة"} ${money(Math.abs(m.amount))} ${clock(m.at)}${m.note ? ` (${esc(m.note)})` : ""}`).join("، ")}</p>` : "";

  let shift = null;
  async function drawShift() {
    const debts = page.staff ? await api("GET", "/api/owner/debts") : null;
    shift = await api("GET", "/api/owner/shift");
    if (page.current() !== "shift") return;
    const s = shift.open;
    page.paint(`<section class="panel stack">${s ? `<div class="row between"><h2>وردية ${esc(s.name)}</h2><span class="muted small">من ${dayAndTime(s.opened_at)}</span></div>
        ${s.summary ? drawerLines(s.summary) : `<p>بدأت بـ <strong class="num">${money(s.opening)}</strong> في الدرج.</p>`}${movesHtml(s.moves)}
        <div class="row">${s.mine ? `<button class="btn" data-close-shift>قفّل الوردية</button>` : `<p class="muted">${esc(s.name)} أو صاحب المكان اللي يقفلها.</p>`}${page.staff ? `<button class="btn ghost" data-drawer-expense>مصروف من الدرج</button>` : `<button class="btn ghost" data-drawer-move>سحب أو إضافة</button>`}</div>`
      : `<h2>مفيش وردية مفتوحة</h2><p class="muted">عدّ الفلوس اللي في الدرج وافتح الوردية. لما تقفلها هتعدّه تاني، وPausa يقولك فيه عجز ولا زيادة.</p><div><button class="btn" data-open-shift>افتح وردية</button></div>`}</section>
      ${debts ? accounts.debtsHtml(debts) : ""}
      <section class="panel stack"><h2>${page.staff ? "وردياتك السابقة" : "الورديات السابقة"}</h2><div class="lines">${shift.closed.map(c => `<details data-id="${c.id}"><summary><strong>${esc(c.name)}</strong>، ${dayAndTime(c.opened_at)} لحد ${clock(c.closed_at)}: <span class="badge ${look(c.difference)}">${signed(c.difference)}</span></summary>
        <div class="stack" style="gap:8px;padding-block:8px">${c.summary ? drawerLines(c.summary) : ""}${sumLine("اللي اتعدّ في الدرج", c.counted, true)}${movesHtml(c.moves || [])}${c.note ? `<p>ملاحظة: ${esc(c.note)}</p>` : ""}${c.closed_by !== c.name ? `<p class="muted small">قفلها ${esc(c.closed_by)}.</p>` : ""}</div></details>`).join("") || `<p class="muted">لسه مفيش ورديات مقفولة.</p>`}</div></section>`);
  }
  async function drawStaff() {
    const list = await api("GET", "/api/owner/staff");
    if (page.current() !== "staff") return;
    drawStaff.list = list;
    page.paint(`<section class="panel stack"><div class="row between"><h2>الموظفين</h2><button class="btn slim" data-add-staff>+ موظف</button></div>
      <p class="muted">كل موظف بيدخل من «أصحاب الأماكن» باسم المستخدم وكلمة المرور بتوعه. بيشغّل الجلسات والطلبات والحجوزات والرسايل والوردية، ومش بيشوف الإيراد ولا الأرباح ولا بيغيّر الأسعار.</p>
      <div class="lines">${list.map(s => `<div class="row between" data-id="${s.id}"><div><strong>${esc(s.name)}</strong><p class="muted small ltr">${esc(s.username)}</p></div><div class="row"><button class="btn ghost slim" data-edit-staff="${s.id}">تعديل</button><button class="btn ghost slim" data-delete-staff="${s.id}">حذف</button></div></div>`).join("") || `<p class="muted">ضيف أول موظف.</p>`}</div></section>`);
  }

  const again = message => async () => { await page.reload(); await page.redraw(); toast(message); };
  function editStaff(staff) {
    openForm({
      title: staff ? `تعديل ${staff.name}` : "موظف جديد", draft: false,
      fields: [{ name: "name", label: "الاسم", value: staff?.name, attrs: { minlength: 2, maxlength: 40 } }, { name: "username", label: "اسم المستخدم (إنجليزي)", value: staff?.username, attrs: { minlength: 3, maxlength: 30, pattern: "[A-Za-z0-9._\\-]+", autocomplete: "off", dir: "ltr" } },
        { name: "password", label: staff ? "كلمة مرور جديدة (سيبها فاضية لو مش هتتغير)" : "كلمة المرور (8 أحرف على الأقل)", type: "password", wide: true, required: !staff, attrs: { minlength: 8, autocomplete: "new-password", dir: "ltr" } }],
      onSubmit: async values => { await api(staff ? "PUT" : "POST", staff ? `/api/owner/staff/${staff.id}` : "/api/owner/staff", values); await drawStaff(); toast(staff ? "اتحفظ." : `${values.name} يقدر يدخل دلوقتي باسم المستخدم ${values.username}.`); }
    });
  }

  /** Returns true when the click belonged to one of these tabs. */
  function click(button) {
    const d = button.dataset, staff = drawStaff.list?.find(s => s.id === Number(d.editStaff || d.deleteStaff));
    const cash = (name, label) => ({ name, label, type: "number", wide: true, attrs: { min: 0, step: "any", inputmode: "decimal" } });
    if ("openShift" in d) run(button, async () => {
      const { last } = await api("GET", "/api/owner/shift");
      openForm({ title: "افتح وردية", submit: "افتح الوردية", draft: false, text: `عدّ الفلوس اللي في الدرج دلوقتي.${last === null ? "" : ` آخر وردية اتقفلت على ${money(last)}.`}`, fields: [cash("opening", "الموجود في الدرج (جنيه)")],
        onSubmit: async values => { await api("POST", "/api/owner/shift/open", values); await again("الوردية اتفتحت.")(); } });
    });
    else if ("closeShift" in d) openForm({
      title: "قفّل الوردية", submit: "قفّل الوردية", draft: false, text: "عدّ الفلوس اللي في الدرج كلها، واكتب الرقم زي ما هو.", fields: [cash("counted", "الموجود في الدرج (جنيه)"), { name: "note", label: "ملاحظة (اختياري)", wide: true, required: false, attrs: { maxlength: 200 } }],
      onSubmit: async values => {
        const r = await api("POST", "/api/owner/shift/close", values);
        await page.reload(); await page.redraw();
        openForm({ title: r.difference === 0 ? "الدرج مظبوط" : signed(r.difference), submit: "تمام", html: `<div class="lines">${sumLine("المفروض في الدرج", r.expected)}${sumLine("اللي اتعدّ", r.counted)}</div>`, onSubmit: async () => {} });
      }
    });
    else if ("drawerMove" in d) openForm({
      title: "سحب أو إضافة للدرج", submit: "سجّل", text: "زي فلوس أخدتها معاك أو فكة حطيتها. مش بتدخل في المصروفات ولا الإيراد.",
      fields: [{ name: "way", label: "العملية", options: [["out", "سحبت من الدرج"], ["in", "حطيت في الدرج"]] }, { name: "amount", label: "المبلغ (جنيه)", type: "number", attrs: { min: 0.01, step: "any" } }, { name: "note", label: "ملاحظة (اختياري)", wide: true, required: false, attrs: { maxlength: 120 } }],
      onSubmit: async values => { await api("POST", "/api/owner/shift/move", values); await drawShift(); toast("اتسجل."); }
    });
    else if ("drawerExpense" in d) openForm({
      title: "مصروف من الدرج", submit: "سجّل المصروف",
      fields: [{ name: "category", label: "النوع", options: shift.categories.map(c => [c, c]) }, { name: "amount", label: "المبلغ (جنيه)", type: "number", attrs: { min: 0.01, step: "any" } }, { name: "note", label: "اتصرف في إيه؟", wide: true, required: false, attrs: { maxlength: 120 } }],
      onSubmit: async values => { await api("POST", "/api/owner/entries", { ...values, kind: "expense" }); await drawShift(); toast("المصروف اتسجل."); }
    });
    else if ("addStaff" in d) editStaff();
    else if (d.editStaff) editStaff(staff);
    else if (d.deleteStaff) openForm({ title: `تحذف حساب ${staff.name}؟`, text: "مش هيقدر يدخل تاني من دلوقتي. وردياته القديمة هتفضل موجودة.", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/staff/${staff.id}`); await drawStaff(); } });
    else return false;
    return true;
  }
  return { drawShift, drawStaff, click };
}
