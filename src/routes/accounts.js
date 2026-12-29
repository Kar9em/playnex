// Expenses, other income, sales without a session, and the reports.
const router = require("express").Router();
const db = require("../db");
const { sell, takeBack } = require("../stock");
const { addDebt, removeMove } = require("../debts");
const { report } = require("../reports");
const { sendCsv } = require("../csv");
const { backup } = require("../owner-export");
const { nameOf, readPaid, drawerShift, openShift } = require("../shifts");
const { readDate } = require("./stock");
const { addDays, businessDate } = require("../time");
const { clean, fail, wrap, limit, readNumber, owner, team } = require("../util");

const CATEGORIES = {
  expense: ["إيجار", "كهرباء", "مياه وغاز", "إنترنت", "مرتبات", "صيانة", "ألعاب واشتراكات", "أجهزة ودراعات", "نظافة", "إعلانات", "ضرايب ورسوم", "أخرى"],
  income: ["اشتراكات بطولات", "كروت وعضويات", "بيع أجهزة وألعاب", "أخرى"]
};
router.get("/owner/entries", owner, (req, res) => {
  const list = kind => db.prepare("SELECT id,category,amount,note,on_date FROM cash_entries WHERE place_id=? AND kind=? ORDER BY on_date DESC,id DESC LIMIT 50").all(req.session.placeId, kind);
  res.json({ categories: CATEGORIES, income: list("income"), expense: list("expense") });
});
router.post("/owner/entries", team, wrap((req, res) => {
  // Staff write only what they paid out of the open drawer, today.
  const { staffId, placeId } = req.session;
  if (staffId && (req.body.kind !== "expense" || !openShift(placeId))) fail(403, "افتح الوردية الأول، وبعدها سجّل المصروف اللي طلع من الدرج.");
  const { kind, category } = req.body;
  if (!Object.hasOwn(CATEGORIES, String(kind)) || !CATEGORIES[kind].includes(category)) fail(400, "اختار النوع من القائمة.");
  const amount = readNumber(req.body.amount, "اكتب مبلغ صحيح.", { min: 0.01, max: 10000000 });
  db.prepare("INSERT INTO cash_entries(place_id,kind,category,amount,note,on_date,shift_id) VALUES(?,?,?,?,?,?,?)").run(placeId, kind, category, amount, clean(req.body.note).slice(0, 120), readDate(staffId ? "" : req.body.date), staffId ? openShift(placeId).id : drawerShift(req));
  res.status(201).json({ success: true });
}));
router.delete("/owner/entries/:id", owner, wrap((req, res) => {
  if (db.prepare("SELECT 1 FROM package_sales WHERE entry_id=? AND place_id=?").get(req.params.id, req.session.placeId)) fail(409, "ده تمن باقة. احذف الباقة نفسها من «الأسعار والولاء».");
  db.prepare("DELETE FROM cash_entries WHERE id=? AND place_id=?").run(req.params.id, req.session.placeId);
  res.json({ success: true });
}));

router.get("/owner/sales", owner, (req, res) => res.json(db.prepare("SELECT id,name,price,qty,sold_at,by_name FROM counter_sales WHERE place_id=? ORDER BY id DESC LIMIT 50").all(req.session.placeId)));
router.post("/owner/sales", team, wrap((req, res) => {
  db.transaction(() => {
    const line = sell(req.session.placeId, req.body);
    const { lastInsertRowid: saleId } = db.prepare("INSERT INTO counter_sales(place_id,item_id,name,price,qty,unit_cost,stocked,sold_at,debt,paid_by,by_name) VALUES(@place,@item_id,@name,@price,@qty,@unit_cost,@stocked,@now,@debt,@paid,@by)").run({ place: req.session.placeId, now: Date.now(), ...line, debt: req.body.on_debt ? line.price * line.qty : 0, paid: readPaid(req.body), by: nameOf(req) });
    if (req.body.on_debt) addDebt(req.session.placeId, { name: req.body.debt_name, phone: req.body.debt_phone, amount: line.price * line.qty, kind: "sale", note: line.name, saleId });
  })();
  res.status(201).json({ success: true });
}));
router.delete("/owner/sales/:id", owner, wrap((req, res) => {
  db.transaction(() => {
    const debt = db.prepare("SELECT * FROM debt_moves WHERE sale_id=? AND place_id=?").get(req.params.id, req.session.placeId);
    if (debt) removeMove(debt);
    takeBack(req.session.placeId, db.prepare("DELETE FROM counter_sales WHERE id=? AND place_id=? RETURNING *").get(req.params.id, req.session.placeId) || fail(404, "البيعة غير موجودة."));
  })();
  res.json({ success: true });
}));

function readReport(req) {
  const from = readDate(req.query.from), to = readDate(req.query.to);
  if (from > to) fail(400, "بداية الفترة بعد نهايتها.");
  if (addDays(from, 366) < to) fail(400, "أقصى فترة سنة.");
  return report(req.session.placeId, from, to);
}
router.get("/owner/reports", owner, wrap((req, res) => res.json(readReport(req))));

const WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const SHEETS = {
  summary: r => [["البند", "المبلغ"], ["إيراد اللعب", r.total.play], ["مبيعات البوفيه", r.total.buffet], ["إيرادات أخرى", r.total.other], ["خصومات وفروق", -r.total.discounts], ["وقت مدفوع بباقة أو هدية", -r.total.prepaid], ["إجمالي الإيراد", r.total.revenue],
    ["تكلفة البوفيه", r.total.buffet_cost], ["خامات مستخدمة", r.total.materials], ["هالك", r.total.waste], ["عجز الجرد", r.total.shortage], ["المصروفات", r.total.expenses], ["صافي الربح", r.total.profit], ["المشتريات", r.total.purchases], ["بيع على الحساب (شكك)", r.total.debt_added], ["اتسدد من الشكك", r.total.debt_paid], ["صافي الفلوس", r.total.cash],
    [], ["اليوم", "اللعب", "البوفيه", "إيرادات أخرى", "خصومات وفروق", "الإيراد", "المصروفات", "المشتريات"], ...r.days.map(d => [d.date, d.play, d.buffet, d.other, -d.discounts, d.revenue, d.expenses, d.purchases])],
  play: r => [["الروم", "الجلسات", "الساعات", "الإيراد"], ...r.rooms.map(x => [x.name, x.count, x.hours, x.amount]), [], ["اليوم", "الجلسات", "الساعات", "الإيراد", "متوسط اليوم"], ...r.weekdays.map(x => [WEEKDAYS[x.day], x.count, x.hours, x.amount, x.average])],
  sales: r => [["الصنف", "الكمية", "المبيعات", "التكلفة", "الربح"], ...r.items.map(x => [x.name, x.qty, x.amount, x.cost, x.profit])],
  costs: r => [["المصروف", "العدد", "المبلغ"], ...r.expenses.map(x => [x.name, x.count, x.amount]), [], ["المشتريات", "الكمية", "المبلغ"], ...r.purchases.map(x => [x.name, x.qty, x.amount]),
    [], ["التاريخ", "العملية", "البند", "الكمية", "المبلغ", "ملاحظة أو مورّد"], ...r.ledger.map(x => [x.date, x.type, x.name, x.qty, x.amount, x.note])],
  team: r => [["الموظف", "الجلسات", "حساب الجلسات", "بيع بوفيه وباقات", "خصومات", "على الحساب", "الورديات", "ساعات الورديات", "فرق الدرج"], ...r.team.map(x => [x.name || "صاحب المكان", x.sessions, x.collected, x.sales, x.discounts, x.debt, x.shifts, x.hours, x.difference])],
  stock: r => [["الصنف", "الموجود", "الوحدة", "تكلفة الواحدة", "القيمة"], ...r.stock.map(x => [x.name, x.stock, x.unit, x.cost, x.value])]
};
router.get("/owner/reports.csv", owner, wrap((req, res) => {
  const type = String(req.query.type);
  if (!Object.hasOwn(SHEETS, type)) fail(400, "تقرير غير معروف.");
  const r = readReport(req);
  sendCsv(res, `pausa-${type}-${r.from}-${r.to}.csv`, SHEETS[type](r));
}));

router.get("/owner/backup.xlsx", owner, limit("backup", 10, 3600000), (req, res) => res.set({ "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="pausa-backup-${businessDate()}.xlsx"`, "Cache-Control": "no-store" }).send(backup(req.session.placeId)));

module.exports = Object.assign(router, { CATEGORIES });
