/* Buffet stock, money in and out, and reports. dashboard.js opens these tabs. */
const amount = value => Number(value).toLocaleString(LOCALE, { maximumFractionDigits: 3 });
const isoDay = ms => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(ms);
const plainDay = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const showDay = date => plainDay.format(Date.parse(date));
const shiftDay = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const MOVES = { purchase: "شراء", sale: "بيع", return: "رجوع", count: "جرد", waste: "هالك", used: "استخدام" };
const REPORTS = [["summary", "ملخص"], ["play", "اللعب"], ["sales", "المبيعات"], ["costs", "المصروفات والمشتريات"], ["stock", "المخزون"], ["team", "أداء الموظفين"]];
let reportView = visit.get("report") || "summary", reportRange = visit.get("range") || "today";

/** Columns: [label, row => html, numeric]. */
const tableHtml = (rows, columns, empty) => rows.length ? `<div class="scroll"><table><thead><tr>${columns.map(([label, , numeric]) => `<th${numeric ? ' class="end"' : ""}>${label}</th>`).join("")}</tr></thead>
  <tbody>${rows.map(row => `<tr>${columns.map(([, cell, numeric]) => `<td${numeric ? ' class="end num"' : ""}>${cell(row)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p class="muted">${empty}</p>`;
const sumLine = (label, value, strong) => `<div class="row between">${strong ? `<strong>${label}</strong><strong class="num">${money(value)}</strong>` : `<span>${label}</span><span class="num">${money(value)}</span>`}</div>`;

const paidField = { name: "paid_by", label: "الدفع", wide: true, options: [["cash", "كاش"], ["transfer", "تحويل (محفظة أو إنستاباي أو فيزا)"]] };
const DEBT_MOVES = { session: "جلسة", sale: "بيع", manual: "اتكتب بإيدك", payment: "دفع" };

/** page: { paint(html), now(), staff, current(), shift(), menu(), refreshMenu(), reload(), redraw() } */
function accountPages(page) {
  const today = () => isoDay(page.now() - 6 * 3600000);
  const dateField = () => ({ name: "date", label: "التاريخ", type: "date", value: today(), attrs: { max: today() } });
  // Money that went through the open shift's drawer changes what should be in it at closing.
  const drawerField = label => page.shift() ? [{ name: "drawer", label, type: "checkbox", value: true }] : [];
  const left = item => item.stock === null ? "من غير رصيد" : `${amount(item.stock)}${item.unit ? " " + esc(item.unit) : ""}`;

  /** Paying later: a checkbox that opens who owes it. partly: some of the amount may be paid now. */
  const debtFields = partly => [{ name: "on_debt", label: "هيدفع بعدين (شكك)", type: "checkbox" }, ...(partly ? [{ name: "debt", label: "الباقي عليه (جنيه)", type: "number", wide: true, attrs: { min: 0.01, step: "any" } }] : []),
    { name: "debt_name", label: "الاسم", attrs: { maxlength: 60, list: "debtors", autocomplete: "off" } }, { name: "debt_phone", label: "التليفون (اختياري)", type: "tel", required: false, attrs: { dir: "ltr" } }];
  function debtSetup(dialog) {
    const field = name => $(`[name=${name}]`, dialog), box = field("on_debt");
    const show = () => {
      for (const name of ["debt", "debt_name", "debt_phone"]) { const input = field(name); if (input) { input.disabled = !box.checked; input.closest("label").hidden = !box.checked; } }
      if (box.checked && field("debt") && !field("debt").value) field("debt").value = field("total").value;
    };
    box.addEventListener("change", show);
    show();
    knownNames(dialog);
  }
  /** Suggests the names already in the ledger, so one person doesn't become two. */
  function knownNames(dialog) {
    api("GET", "/api/owner/debts").then(({ people }) => $("form", dialog)?.insertAdjacentHTML("beforeend", `<datalist id="debtors">${people.map(p => `<option value="${esc(p.name)}"></option>`).join("")}</datalist>`)).catch(() => {});
  }

  /** Sells from the menu, or anything typed by hand. Used for a room's order and for a sale without a session. */
  function orderForm({ title, submit, url, debt = false }) {
    const menu = page.menu().filter(m => m.for_sale);
    let picked = null;
    openForm({
      title, submit,
      html: menu.length ? `<div class="chips">${menu.map(m => `<button type="button" class="chip" data-pick="${m.id}">${esc(m.name)}${m.stock !== null && m.stock <= 0 ? " (خلص)" : ""}</button>`).join("")}</div>` : "",
      after: dialog => {
        const chips = dialog.querySelectorAll("[data-pick]");
        const mark = () => chips.forEach(c => c.setAttribute("aria-pressed", String(Number(c.dataset.pick) === picked?.id)));
        chips.forEach(chip => chip.onclick = () => {
          picked = menu.find(m => m.id === Number(chip.dataset.pick));
          $("[name=name]", dialog).value = picked.name;
          $("[name=price]", dialog).value = picked.price;
          mark();
        });
        $("[name=name]", dialog).oninput = () => { picked = null; mark(); };
        if (debt) debtSetup(dialog);
      },
      fields: [{ name: "name", label: "الطلب", wide: true, attrs: { maxlength: 60, placeholder: "شاي" } }, { name: "price", label: "سعر الواحد", type: "number", attrs: { min: 0, step: "any" } }, { name: "qty", label: "العدد", type: "number", value: 1, attrs: { min: 1, max: 100 } }, ...(debt ? [paidField, ...debtFields()] : [])],
      onSubmit: async values => { await api("POST", url, picked ? { ...values, item_id: picked.id } : values); await page.refreshMenu(); await page.reload(); if (page.current() === "money") await drawMoney(); toast("اتسجل."); }
    });
  }

  /* Stock */
  async function drawStock() {
    const [counts] = await Promise.all([api("GET", "/api/owner/counts"), page.refreshMenu()]);
    if (page.current() !== "stock") return;
    const items = page.menu(), tracked = items.filter(i => i.stock !== null), low = items.filter(i => i.low);
    const line = i => `<div class="row between" data-stock="${i.id}"><div><strong>${esc(i.name)}</strong>${i.for_sale ? "" : ` <span class="badge">خامة</span>`}${i.low ? ` <span class="badge pending">قرب يخلص</span>` : ""}
        <p class="muted small">الموجود: ${left(i)}${i.for_sale ? `، بيتباع بـ ${money(i.price)}` : ""}، ${i.cost === null ? "التكلفة مش مسجلة" : `التكلفة ${money(i.cost)}`}</p></div>
      <div class="row"><button class="btn slim" data-buy>شراء</button>${i.stock !== null ? `<button class="btn ghost slim" data-take>هالك أو استخدام</button><button class="btn ghost slim" data-moves>الحركة</button>` : ""}<button class="btn ghost slim" data-edit-item>تعديل</button><button class="btn ghost slim" data-delete-item>حذف</button></div></div>`;
    page.paint(`<div class="totals"><div><p class="muted small">قيمة المخزون</p><p class="price num">${money(tracked.reduce((n, i) => n + Math.max(0, i.stock) * (i.cost || 0), 0))}</p></div><div><p class="muted small">أصناف ليها رصيد</p><p class="price num">${tracked.length}</p></div><div><p class="muted small">قربت تخلص</p><p class="price num">${low.length}</p></div></div>
      <section class="panel stack"><div class="row between"><h2>المنيو والمخزون</h2><div class="row"><button class="btn slim" data-add-item>+ صنف</button>${items.length ? `<button class="btn ghost slim" data-count>جرد</button>` : ""}</div></div>
        <p class="muted small">سجّل شراء أو جرد للصنف عشان يبقى ليه رصيد. بعدها كل طلب بيخصم منه لوحده.</p>
        <div class="lines">${items.map(line).join("") || `<p class="muted">ضيف المشاريب والأكل والخامات.</p>`}</div></section>
      <section class="panel stack"><h2>الجرد السابق</h2><div class="lines">${counts.map(c => {
        const off = c.lines.filter(l => l.expected !== null && l.expected !== l.counted), value = off.reduce((n, l) => n + (l.counted - l.expected) * (l.unit_cost || 0), 0);
        return `<details><summary>${dayAndTime(c.at)}، ${off.length ? `${off.length} صنف فيه فرق، ${value < 0 ? "عجز" : "زيادة"} ${money(Math.abs(value))}` : "من غير فروق"}${c.note ? `، ${esc(c.note)}` : ""}</summary>${tableHtml(c.lines, [["الصنف", l => esc(l.item_name)], ["المتوقع", l => l.expected === null ? "أول جرد" : amount(l.expected), true], ["الفعلي", l => amount(l.counted), true], ["الفرق", l => l.expected === null ? "" : amount(l.counted - l.expected), true]], "")}</details>`;
      }).join("") || `<p class="muted">لسه مفيش جرد.</p>`}</div></section>`);
  }
  const saved = message => async () => { await drawStock(); await page.reload(); toast(message); };
  function editItem(item) {
    openForm({
      title: item ? `تعديل ${item.name}` : "صنف جديد",
      fields: [{ name: "name", label: "الصنف", value: item?.name, attrs: { maxlength: 60 } }, { name: "price", label: "سعر البيع (جنيه)", type: "number", required: false, value: item?.for_sale === 0 ? "" : item?.price, attrs: { min: 0, step: "any" } },
        { name: "cost", label: "تكلفة الواحدة (اختياري)", type: "number", required: false, value: item?.cost, attrs: { min: 0, step: "any" } }, { name: "unit", label: "الوحدة (اختياري)", required: false, value: item?.unit, attrs: { maxlength: 20, placeholder: "علبة، كيلو" } },
        ...(item ? [] : [{ name: "stock", label: "الموجود دلوقتي (اختياري)", type: "number", required: false, attrs: { min: 0, step: "any" } }]),
        { name: "min_stock", label: "نبّهني لما يوصل لـ", type: "number", required: false, value: item?.min_stock || "", attrs: { min: 0, step: "any" } },
        { name: "for_sale", label: "بيتباع للعملاء. شيل العلامة لو خامة زي البن والسكر", type: "checkbox", value: item ? item.for_sale : true }],
      text: "التكلفة بتتحسب لوحدها من المشتريات. اكتبها بإيدك للي بتعمله عندك زي الشاي، أو سيبها فاضية لو بتسجل خاماته.",
      onSubmit: async values => { await api(item ? "PUT" : "POST", item ? `/api/owner/menu/${item.id}` : "/api/owner/menu", values); await saved("الصنف اتحفظ.")(); }
    });
  }
  function buyForm(item) {
    const items = page.menu();
    if (!items.length) return toast("ضيف الصنف الأول من «البوفيه والمخزون».", true);
    openForm({
      title: "تسجيل شراء", submit: "سجّل الشراء",
      fields: [{ name: "item_id", label: "الصنف", wide: true, value: item?.id, options: items.map(i => [i.id, i.unit ? `${i.name} (${i.unit})` : i.name]) }, { name: "qty", label: "الكمية", type: "number", attrs: { min: 0.001, step: "any" } }, { name: "total", label: "المبلغ كله (جنيه)", type: "number", attrs: { min: 0, step: "any" } },
        { name: "supplier", label: "المورّد (اختياري)", required: false, attrs: { maxlength: 60 } }, dateField(), ...drawerField("اتدفع من درج الوردية")],
      onSubmit: async values => { await api("POST", "/api/owner/purchases", values); await page.refreshMenu(); await page.reload(); await (page.current() === "money" ? drawMoney() : drawStock()); toast("الشراء اتسجل والرصيد زاد."); }
    });
  }

  /* Money */
  function debtsHtml(debts) {
    const owing = debts.people.filter(p => p.balance > 0), settled = debts.people.filter(p => p.balance <= 0);
    const debtor = p => `<div class="row between" data-debt="${p.id}"><div><strong>${esc(p.name)}</strong>${p.phone ? ` <a class="ltr small" href="tel:${esc(p.phone)}">${esc(p.phone)}</a>` : ""}<p class="muted small">آخر حركة ${dayAndTime(p.last_at)}</p></div>
      <div class="row"><strong class="num">${money(p.balance)}</strong>${p.balance > 0 ? `<button class="btn slim" data-pay="${p.id}" data-balance="${p.balance}" data-title="${esc(p.name)}">دفع</button>` : ""}${page.staff ? "" : `<button class="btn ghost slim" data-debt-moves="${p.id}" data-title="${esc(p.name)}">التفاصيل</button>`}</div></div>`;
    return `<section class="panel stack"><div class="row between"><h2>الشكك${owing.length ? `: <span class="num">${money(debts.total)}</span>` : ""}</h2>${page.staff ? "" : `<button class="btn slim" data-add-debt>+ حساب قديم</button>`}</div>
      <p class="muted small">علّم «هيدفع بعدين» وانت بتنهي الجلسة أو بتسجل بيع، والحساب بيتكتب هنا لوحده.</p>
      <div class="lines">${owing.map(debtor).join("") || `<p class="muted">محدش عليه فلوس.</p>`}</div>${settled.length && !page.staff ? `<details><summary>خلصوا اللي عليهم (${settled.length})</summary><div class="lines">${settled.map(debtor).join("")}</div></details>` : ""}</section>`;
  }
  async function drawMoney() {
    const [entries, purchases, sales, debts] = await Promise.all([api("GET", "/api/owner/entries"), api("GET", "/api/owner/purchases"), api("GET", "/api/owner/sales"), api("GET", "/api/owner/debts")]);
    if (page.current() !== "money") return;
    const row = (title, detail, value, kind, id) => `<div class="row between"><div><strong>${title}</strong><p class="muted small">${detail}</p></div><span class="num">${money(value)} <button class="link" data-undo="${kind}" data-id="${id}" data-title="${title}">حذف</button></span></div>`;
    const entry = e => row(esc(e.category), `${showDay(e.on_date)}${e.note ? `، ${esc(e.note)}` : ""}`, e.amount, "entries", e.id);
    const panel = (title, button, rows, empty) => `<section class="panel stack"><div class="row between"><h2>${title}</h2>${button}</div><div class="lines">${rows.join("") || `<p class="muted">${empty}</p>`}</div></section>`;
    page.paint(`${debtsHtml(debts)}
      <p class="muted small">حساب الجلسات بيدخل في الإيراد لوحده، فمتسجلوش هنا تاني. القوايم دي فيها آخر 50 عملية. الكل بيتحسب في «التقارير»، وتفاصيله بتنزل في ملف Excel.</p><div class="halves">
      ${panel("المصروفات", `<button class="btn slim" data-add-entry="expense">+ مصروف</button>`, entries.expense.map(entry), "سجّل الإيجار والكهرباء والمرتبات.")}
      ${panel("المشتريات", `<button class="btn slim" data-buy>+ شراء</button>`, purchases.map(p => row(esc(p.item_name), `${amount(p.qty)}، ${showDay(p.on_date)}${p.supplier ? `، ${esc(p.supplier)}` : ""}`, p.total, "purchases", p.id)), "مشتريات البوفيه بتزوّد المخزون لوحدها.")}
      ${panel("إيرادات أخرى", `<button class="btn slim" data-add-entry="income">+ إيراد</button>`, entries.income.map(entry), "زي اشتراكات البطولات والكروت.")}
      ${panel("بيع من غير جلسة", `<button class="btn slim" data-counter>+ بيع</button>`, sales.map(s => row(esc(s.name), `${s.qty} × ${money(s.price)}، ${dayAndTime(s.sold_at)}${s.by_name ? `، ${esc(s.by_name)}` : ""}`, s.price * s.qty, "sales", s.id)), "لحد اشترى من البوفيه من غير ما يلعب.")}</div>`);
    drawMoney.categories = entries.categories;
  }

  /* Reports */
  const RANGES = [["today", "النهارده"], ["yesterday", "امبارح"], ["week", "آخر 7 أيام"], ["month", "الشهر ده"], ["last", "الشهر اللي فات"]];
  function rangeDates() {
    const day = today(), first = day.slice(0, 8) + "01", before = shiftDay(first, -1);
    return { today: [day, day], yesterday: [shiftDay(day, -1), shiftDay(day, -1)], week: [shiftDay(day, -6), day], month: [first, day], last: [before.slice(0, 8) + "01", before] }[reportRange] || reportRange;
  }
  const hourLabel = h => clock(Date.UTC(2026, 0, 1, Number(h) - 2));
  const played = label => [[label, x => esc(x.name || "روم محذوفة")], ["الجلسات", x => amount(x.count), true], ["الساعات", x => amount(x.hours), true], ["الإيراد", x => money(x.amount), true]];
  const section = (title, body) => `<section class="panel stack"><h2>${title}</h2>${body}</section>`;
  const busiest = (rows, key) => rows.reduce((top, x) => x[key] > top[key] ? x : top);
  const VIEWS = {
    summary: r => `${r.uncosted ? `<p class="muted">فيه ${r.uncosted} صنف اتباع من غير تكلفة مسجلة، فالربح ممكن يكون أقل من الظاهر. سجّل تكلفته من «البوفيه والمخزون»، إلا لو بتسجل خاماته.</p>` : ""}
      <div class="halves">${section("الربح", `<div class="lines">${sumLine("إيراد اللعب", r.total.play)}${sumLine("مبيعات البوفيه", r.total.buffet)}${sumLine("إيرادات أخرى", r.total.other)}${r.total.discounts ? sumLine("خصومات وفروق في الحساب", -r.total.discounts) : ""}${r.total.prepaid ? sumLine("وقت مدفوع بباقة أو هدية", -r.total.prepaid) : ""}${sumLine("إجمالي الإيراد", r.total.revenue, true)}
        ${sumLine("تكلفة البوفيه المباع", -r.total.buffet_cost)}${r.total.materials ? sumLine("خامات مستخدمة", -r.total.materials) : ""}${r.total.waste ? sumLine("هالك", -r.total.waste) : ""}${r.total.shortage ? sumLine(r.total.shortage > 0 ? "عجز الجرد" : "زيادة الجرد", -r.total.shortage) : ""}${sumLine("المصروفات", -r.total.expenses)}${sumLine("صافي الربح", r.total.profit, true)}</div>`)}
      ${section("حركة الفلوس", `<div class="lines">${sumLine("دخل", r.total.revenue)}${r.total.debt_added ? sumLine("منه على الحساب (شكك)", -r.total.debt_added) : ""}${r.total.debt_paid ? sumLine("اتسدد من الشكك", r.total.debt_paid) : ""}${sumLine("مصروفات", -r.total.expenses)}${sumLine("مشتريات", -r.total.purchases)}${sumLine("الباقي", r.total.cash, true)}</div><p class="muted small">الربح بيحسب تكلفة اللي اتباع بس. حركة الفلوس بتحسب كل اللي اشتريته، حتى اللي لسه في المخزن.</p>`)}</div>
      ${r.days.length > 1 ? section("يوم بيوم", tableHtml(r.days.filter(d => d.revenue || d.expenses || d.purchases).reverse(), [["اليوم", d => showDay(d.date)], ["اللعب", d => money(d.play), true], ["البوفيه", d => money(d.buffet), true], ["الإيراد", d => money(d.revenue), true], ["المصروفات", d => money(d.expenses), true], ["المشتريات", d => money(d.purchases), true]], "مفيش حركة في الفترة دي.")) : ""}`,
    play: r => `<div class="totals"><div><p class="muted small">الجلسات</p><p class="price num">${r.sessions}</p></div><div><p class="muted small">إيراد اللعب</p><p class="price num">${money(r.total.play)}</p></div></div>
      <div class="halves">${section("حسب الروم", tableHtml(r.rooms, played("الروم"), "مفيش جلسات في الفترة دي."))}${section("حسب الجهاز", tableHtml(r.consoles, [["الجهاز", x => x.name ? consoleHtml(x.name) : "روم محذوفة"], ...played("").slice(1)], "مفيش جلسات في الفترة دي."))}</div>
      ${r.sessions ? section("أكتر الأيام زحمة", `<p>أكتر يوم: <strong>${WEEKDAYS[busiest(r.weekdays, "hours").day]}</strong>، وأكتر ساعة بيبدأوا فيها: <strong>${hourLabel(busiest(r.hours, "count").name)}</strong>.</p>${tableHtml(r.weekdays, [["اليوم", x => `<span class="gauge">${WEEKDAYS[x.day]}<i style="width:${Math.round(100 * x.hours / Math.max(1, busiest(r.weekdays, "hours").hours))}%"></i></span>`], ...played("").slice(1), ["متوسط اليوم", x => money(x.average), true]], "")}`) : ""}
      ${section("حسب ساعة البداية", tableHtml(r.hours, [["الساعة", x => hourLabel(x.name)], ...played("").slice(1)], "مفيش جلسات في الفترة دي."))}`,
    sales: r => section("مبيعات البوفيه", tableHtml(r.items, [["الصنف", x => esc(x.name)], ["الكمية", x => amount(x.qty), true], ["المبيعات", x => money(x.amount), true], ["التكلفة", x => x.uncosted ? "مش مسجلة كلها" : money(x.cost), true], ["الربح", x => x.uncosted ? "" : money(x.profit), true]], "مفيش مبيعات في الفترة دي."))
      + section("إيرادات أخرى", tableHtml(r.income, [["النوع", x => esc(x.name)], ["العدد", x => amount(x.count), true], ["المبلغ", x => money(x.amount), true]], "مفيش إيرادات أخرى.")),
    costs: r => `<div class="halves">${section("المصروفات", tableHtml(r.expenses, [["النوع", x => esc(x.name)], ["العدد", x => amount(x.count), true], ["المبلغ", x => money(x.amount), true]], "مفيش مصروفات في الفترة دي."))}
      ${section("المشتريات", tableHtml(r.purchases, [["الصنف", x => esc(x.name)], ["الكمية", x => amount(x.qty), true], ["المبلغ", x => money(x.amount), true]], "مفيش مشتريات في الفترة دي."))}</div>
      ${section("حسب المورّد", tableHtml(r.suppliers, [["المورّد", x => esc(x.name || "من غير اسم")], ["الفواتير", x => amount(x.count), true], ["المبلغ", x => money(x.amount), true]], "مفيش مشتريات في الفترة دي."))}`,
    team: r => section("أداء كل واحد", tableHtml(r.team, [["الاسم", x => esc(x.name || "صاحب المكان")], ["جلسات حاسبها", x => amount(x.sessions), true], ["حساب الجلسات", x => money(x.collected), true], ["متوسط الجلسة", x => x.sessions ? money(Math.round(x.collected / x.sessions)) : "", true], ["بيع بوفيه وباقات", x => money(x.sales), true], ["خصومات", x => money(x.discounts), true], ["على الحساب", x => money(x.debt), true]], "مفيش شغل في الفترة دي."))
      + section("الورديات", tableHtml(r.team.filter(x => x.shifts), [["الاسم", x => esc(x.name || "صاحب المكان")], ["ورديات", x => amount(x.shifts), true], ["الساعات", x => amount(Math.round(x.hours * 10) / 10), true], ["الدرج", x => x.difference ? `<span class="badge ${x.difference < 0 ? "rejected" : "pending"}">${x.difference < 0 ? "عجز" : "زيادة"} ${money(Math.abs(x.difference))}</span>` : "مظبوط", true]], "مفيش ورديات اتقفلت في الفترة دي."))
      + `<p class="muted small">الخصومات هي اللي اتكتبت بالإيد وقت الحساب، من غير الكوبونات والباقات والساعات الهدية.</p>`,
    stock: r => section("المخزون دلوقتي", `<p>القيمة: <strong class="num">${money(r.stock_value)}</strong></p>${tableHtml(r.stock, [["الصنف", x => `${esc(x.name)}${x.low ? ` <span class="badge pending">قرب يخلص</span>` : ""}`], ["الموجود", left, true], ["تكلفة الواحدة", x => x.cost === null ? "مش مسجلة" : money(x.cost), true], ["القيمة", x => money(x.value), true]], "لسه مفيش أصناف ليها رصيد.")}`)
      + section("هالك واستخدام وجرد في الفترة", `<div class="lines">${sumLine("هالك", r.total.waste)}${sumLine("خامات مستخدمة", r.total.materials)}${sumLine(r.total.shortage < 0 ? "زيادة الجرد" : "عجز الجرد", Math.abs(r.total.shortage))}</div>`)
  };
  async function drawReports() {
    const [from, to] = rangeDates(), query = `from=${from}&to=${to}`, view = reportView, r = await api("GET", `/api/owner/reports?${query}`);
    if (page.current() !== "reports" || view !== reportView || rangeDates().join() !== [from, to].join()) return;
    const chips = (list, chosen, name) => list.map(([key, label]) => `<button class="chip" data-${name}="${key}" aria-pressed="${key === chosen}">${label}</button>`).join("");
    page.paint(`<div class="chips">${chips(REPORTS, reportView, "report")}</div><div class="chips">${chips(RANGES, reportRange, "range")}</div>
      <form class="row" id="range"><label class="field">من<input type="date" name="from" value="${from}" max="${today()}" required></label><label class="field">لحد<input type="date" name="to" value="${to}" max="${today()}" required></label><button class="btn ghost slim">اعرض</button><a class="btn ghost slim" href="/api/owner/reports.csv?type=${reportView}&${query}" download>تنزيل لـ Excel</a></form>
      ${VIEWS[reportView](r)}<p class="muted small">يوم الحساب من 6 الصبح لـ 6 الصبح. الجلسة بتتحسب لما تنتهي.</p>`);
    $("#range").onsubmit = event => {
      event.preventDefault();
      const { from: a, to: b } = Object.fromEntries(new FormData(event.target)), kept = reportRange;
      reportRange = [a, b];
      run($("#range button"), () => drawReports().catch(error => { reportRange = kept; throw error; }));
    };
  }

  /** Returns true when the click belonged to one of these tabs. */
  function click(button) {
    const d = button.dataset, item = page.menu().find(i => i.id === Number(button.closest("[data-stock]")?.dataset.stock));
    if ("counter" in d) orderForm({ title: "بيع من غير جلسة", submit: "سجّل البيع", url: "/api/owner/sales", debt: true });
    else if ("addDebt" in d) openForm({
      title: "حساب قديم على حد", text: "لحاجة مش متسجلة على الموقع، زي اللي في الدفتر. مش بيدخل في الإيراد.", submit: "اكتبه عليه", after: knownNames,
      fields: [{ name: "name", label: "الاسم", attrs: { maxlength: 60, list: "debtors", autocomplete: "off" } }, { name: "amount", label: "المبلغ (جنيه)", type: "number", attrs: { min: 0.01, step: "any" } }, { name: "phone", label: "التليفون (اختياري)", type: "tel", required: false, attrs: { dir: "ltr" } }, { name: "note", label: "ملاحظة (اختياري)", required: false, attrs: { maxlength: 120 } }],
      onSubmit: async values => { await api("POST", "/api/owner/debts", values); await drawMoney(); toast("اتكتب في الشكك."); }
    });
    else if (d.pay) openForm({
      title: `${d.title} بيدفع`, text: `عليه ${money(d.balance)}. لو دفع جزء، عدّل المبلغ.`, submit: "سجّل الدفع", draft: false,
      fields: [{ name: "amount", label: "دفع كام؟ (جنيه)", type: "number", wide: true, value: d.balance, attrs: { min: 0.01, max: d.balance, step: "any" } }, paidField],
      onSubmit: async values => { const { left } = await api("POST", `/api/owner/debts/${d.pay}/pay`, values); await page.redraw(); toast(left ? `اتسجل. باقي عليه ${money(left)}.` : "اتسجل، وخلّص اللي عليه."); }
    });
    else if (d.debtMoves) run(button, async () => {
      const moves = await api("GET", `/api/owner/debts/${d.debtMoves}`);
      const dialog = openForm({
        title: `حساب ${d.title}`, submit: "تمام", onSubmit: async () => {},
        html: tableHtml(moves, [["الوقت", m => dayAndTime(m.at)], ["العملية", m => DEBT_MOVES[m.kind] + (m.note ? `، ${esc(m.note)}` : "")], ["المبلغ", m => money(m.kind === "payment" ? -m.amount : m.amount), true], ["", m => `<button type="button" class="link" data-drop="${m.id}">حذف</button>`]], "مفيش حركة.")
      });
      dialog.addEventListener("click", ({ target }) => {
        const drop = target.closest("[data-drop]");
        if (drop) openForm({ title: "تحذف العملية دي من الشكك؟", text: "لو اتسجلت بالغلط. لو العميل دفع، سجّلها من زرار «دفع».", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/debts/moves/${drop.dataset.drop}`); dialog.close(); await drawMoney(); } });
      });
    });
    else if ("addItem" in d) editItem();
    else if ("editItem" in d) editItem(item);
    else if ("deleteItem" in d) openForm({ title: `تحذف ${item.name}؟`, text: "المبيعات والمشتريات القديمة هتفضل في التقارير.", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/menu/${item.id}`); await saved("الصنف اتحذف.")(); } });
    else if ("buy" in d) buyForm(item);
    else if ("take" in d) openForm({
      title: `خصم من ${item.name}`, text: `الموجود: ${item.stock}${item.unit ? " " + item.unit : ""}`, submit: "خصم من المخزون",
      fields: [{ name: "kind", label: "السبب", value: item.for_sale ? "waste" : "used", options: [["used", "اتستخدم في البوفيه"], ["waste", "هالك أو تالف"]] }, { name: "qty", label: "الكمية", type: "number", attrs: { min: 0.001, step: "any" } }, { name: "note", label: "ملاحظة (اختياري)", wide: true, required: false, attrs: { maxlength: 120 } }],
      onSubmit: async values => { await api("POST", `/api/owner/menu/${item.id}/take`, values); await saved("اتخصم من المخزون.")(); }
    });
    else if ("moves" in d) run(button, async () => {
      const moves = await api("GET", `/api/owner/menu/${item.id}/moves`);
      openForm({ title: `حركة ${item.name}`, submit: "تمام", html: tableHtml(moves, [["الوقت", m => dayAndTime(m.at)], ["الحركة", m => MOVES[m.kind] + (m.note && m.note !== MOVES[m.kind] ? `، ${esc(m.note)}` : "")], ["الكمية", m => amount(m.qty), true]], "لسه مفيش حركة."), onSubmit: async () => {} });
    });
    else if ("count" in d) openForm({
      title: "جرد المخزون", text: "اكتب العدد الموجود فعلاً. اللي تسيبه فاضي مش هيتغير.", submit: "حفظ الجرد",
      fields: [...page.menu().map(i => ({ name: `c${i.id}`, label: `${i.name} (${i.stock === null ? "أول جرد" : `المسجل ${i.stock}`})`, type: "number", required: false, attrs: { min: 0, step: "any" } })), { name: "note", label: "ملاحظة (اختياري)", wide: true, required: false, attrs: { maxlength: 120 } }],
      onSubmit: async ({ note, ...values }) => { await api("POST", "/api/owner/counts", { note, lines: Object.entries(values).map(([key, counted]) => ({ id: Number(key.slice(1)), counted })) }); await saved("الجرد اتحفظ.")(); }
    });
    else if (d.addEntry) openForm({
      title: d.addEntry === "expense" ? "مصروف جديد" : "إيراد جديد",
      fields: [{ name: "category", label: "النوع", options: drawMoney.categories[d.addEntry].map(c => [c, c]) }, { name: "amount", label: "المبلغ (جنيه)", type: "number", attrs: { min: 0.01, step: "any" } }, dateField(), { name: "note", label: "ملاحظة (اختياري)", required: false, attrs: { maxlength: 120 } }, ...drawerField(d.addEntry === "expense" ? "اتدفع من درج الوردية" : "اتحط في درج الوردية")],
      onSubmit: async values => { await api("POST", "/api/owner/entries", { ...values, kind: d.addEntry }); await drawMoney(); toast("اتسجل."); }
    });
    else if (d.undo) openForm({
      title: `تحذف ${d.title}؟`, text: { entries: "", purchases: "الكمية هتتشال من المخزون.", sales: "الكمية هترجع للمخزون." }[d.undo], submit: "حذف", tone: "bad",
      onSubmit: async () => { await api("DELETE", `/api/owner/${d.undo}/${d.id}`); await page.refreshMenu(); await page.reload(); await drawMoney(); }
    });
    else if (d.report) { visit.set("report", reportView = d.report); run(button, drawReports); }
    else if (d.range) { visit.set("range", reportRange = d.range); run(button, drawReports); }
    else return false;
    return true;
  }
  return { drawerField, drawStock, drawMoney, drawReports, debtsHtml, orderForm, debtFields, debtSetup, click };
}
