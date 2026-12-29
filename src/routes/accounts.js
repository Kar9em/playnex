// Expenses, other income, sales without a session, and the reports.
const router = require("express").Router();
const db = require("../db");
const { sell, takeBack } = require("../stock");
const { addDebt, removeMove } = require("../debts");
const { report } = require("../reports");
const { sendCsv } = require("../csv");
const { readDate } = require("./stock");
const { addDays } = require("../time");
const { clean, fail, wrap, readNumber, owner } = require("../util");

const CATEGORIES = {
  expense: ["إيجار", "كهرباء", "مياه وغاز", "إنترنت", "مرتبات", "صيانة", "ألعاب واشتراكات", "أجهزة ودراعات", "نظافة", "إعلانات", "ضرايب ورسوم", "أخرى"],
  income: ["اشتراكات بطولات", "كروت وعضويات", "بيع أجهزة وألعاب", "أخرى"]
};
router.get("/owner/entries", owner, (req, res) => {
  const list = kind => db.prepare("SELECT id,category,amount,note,on_date FROM cash_entries WHERE place_id=? AND kind=? ORDER BY on_date DESC,id DESC LIMIT 50").all(req.session.placeId, kind);
  res.json({ categories: CATEGORIES, income: list("income"), expense: list("expense") });
});
router.post("/owner/entries", owner, wrap((req, res) => {
  const { kind, category } = req.body;
  if (!Object.hasOwn(CATEGORIES, String(kind)) || !CATEGORIES[kind].includes(category)) fail(400, "اختار النوع من القائمة.");
  const amount = readNumber(req.body.amount, "اكتب مبلغ صحيح.", { min: 0.01, max: 10000000 });
  db.prepare("INSERT INTO cash_entries(place_id,kind,category,amount,note,on_date) VALUES(?,?,?,?,?,?)").run(req.session.placeId, kind, category, amount, clean(req.body.note).slice(0, 120), readDate(req.body.date));
  res.status(201).json({ success: true });
}));
router.delete("/owner/entries/:id", owner, (req, res) => {
  db.prepare("DELETE FROM cash_entries WHERE id=? AND place_id=?").run(req.params.id, req.session.placeId);
  res.json({ success: true });
});

router.get("/owner/sales", owner, (req, res) => res.json(db.prepare("SELECT id,name,price,qty,sold_at FROM counter_sales WHERE place_id=? ORDER BY id DESC LIMIT 50").all(req.session.placeId)));
router.post("/owner/sales", owner, wrap((req, res) => {
  db.transaction(() => {
    const line = sell(req.session.placeId, req.body);
    const { lastInsertRowid: saleId } = db.prepare("INSERT INTO counter_sales(place_id,item_id,name,price,qty,unit_cost,stocked,sold_at) VALUES(@place,@item_id,@name,@price,@qty,@unit_cost,@stocked,@now)").run({ place: req.session.placeId, now: Date.now(), ...line });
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

const SHEETS = {
  summary: r => [["البند", "المبلغ"], ["إيراد اللعب", r.total.play], ["مبيعات البوفيه", r.total.buffet], ["إيرادات أخرى", r.total.other], ["خصومات وفروق", -r.total.discounts], ["إجمالي الإيراد", r.total.revenue],
    ["تكلفة البوفيه", r.total.buffet_cost], ["خامات مستخدمة", r.total.materials], ["هالك", r.total.waste], ["عجز الجرد", r.total.shortage], ["المصروفات", r.total.expenses], ["صافي الربح", r.total.profit], ["المشتريات", r.total.purchases], ["بيع على الحساب (شكك)", r.total.debt_added], ["اتسدد من الشكك", r.total.debt_paid], ["صافي الفلوس", r.total.cash],
    [], ["اليوم", "اللعب", "البوفيه", "إيرادات أخرى", "خصومات وفروق", "الإيراد", "المصروفات", "المشتريات"], ...r.days.map(d => [d.date, d.play, d.buffet, d.other, -d.discounts, d.revenue, d.expenses, d.purchases])],
  play: r => [["الروم", "الجلسات", "الساعات", "الإيراد"], ...r.rooms.map(x => [x.name, x.count, x.hours, x.amount])],
  sales: r => [["الصنف", "الكمية", "المبيعات", "التكلفة", "الربح"], ...r.items.map(x => [x.name, x.qty, x.amount, x.cost, x.profit])],
  costs: r => [["المصروف", "العدد", "المبلغ"], ...r.expenses.map(x => [x.name, x.count, x.amount]), [], ["المشتريات", "الكمية", "المبلغ"], ...r.purchases.map(x => [x.name, x.qty, x.amount]),
    [], ["التاريخ", "العملية", "البند", "الكمية", "المبلغ", "ملاحظة أو مورّد"], ...r.ledger.map(x => [x.date, x.type, x.name, x.qty, x.amount, x.note])],
  stock: r => [["الصنف", "الموجود", "الوحدة", "تكلفة الواحدة", "القيمة"], ...r.stock.map(x => [x.name, x.stock, x.unit, x.cost, x.value])]
};
router.get("/owner/reports.csv", owner, wrap((req, res) => {
  const type = String(req.query.type);
  if (!Object.hasOwn(SHEETS, type)) fail(400, "تقرير غير معروف.");
  const r = readReport(req);
  sendCsv(res, `pausa-${type}-${r.from}-${r.to}.csv`, SHEETS[type](r));
}));

module.exports = router;
