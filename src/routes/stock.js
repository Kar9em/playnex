// The menu and its stock: buying, writing off and counting.
const router = require("express").Router();
const db = require("../db");
const { listedPlace } = require("../places");
const { round, ownItem, itemOf, itemsOf, move, receive, undoReceive } = require("../stock");
const { drawerShift } = require("../shifts");
const { businessDate, isDate } = require("../time");
const { clean, fail, wrap, readNumber, readPrice, owner, team } = require("../util");

const MAX_ITEMS = 300;
const readQty = value => round(readNumber(value, "اكتب كمية صحيحة.", { min: 0.001, max: 100000 }));
const optional = (value, read) => clean(value) === "" ? null : read(value);
const readDate = value => { const date = clean(value) || businessDate(); return isDate(date) && date >= "2000-01-01" && date <= businessDate() ? date : fail(400, "التاريخ لازم يكون النهارده أو قبله."); };

router.get("/places/:id/menu", wrap((req, res) => {
  const place = listedPlace(req.params.id) || fail(404, "المكان غير موجود.");
  res.json(db.prepare("SELECT id,name,price FROM menu_items WHERE place_id=? AND for_sale=1 ORDER BY name").all(place.id));
}));

function readItem(b, id = 0, placeId) {
  const forSale = b.for_sale === undefined || b.for_sale ? 1 : 0;
  const item = { name: clean(b.name).slice(0, 60) || fail(400, "اكتب اسم الصنف."), price: forSale ? readPrice(b.price) : 0, cost: optional(b.cost, readPrice),
    min_stock: optional(b.min_stock, v => readNumber(v, "اكتب حد التنبيه صح.")) ?? 0, unit: clean(b.unit).slice(0, 20), for_sale: forSale };
  if (db.prepare("SELECT 1 FROM menu_items WHERE place_id=? AND name=? AND id<>?").get(placeId, item.name, id)) fail(409, "فيه صنف بنفس الاسم.");
  return item;
}
router.get("/owner/menu", team, (req, res) => {
  const items = itemsOf(req.session.placeId);
  res.json(req.session.staffId ? items.map(({ cost: _cost, ...item }) => item) : items); // costs would give away the profit
});
router.post("/owner/menu", owner, wrap((req, res) => {
  const place = req.session.placeId, item = readItem(req.body, 0, place), stock = optional(req.body.stock, v => readNumber(v, "اكتب كمية صحيحة."));
  if (itemsOf(place).length >= MAX_ITEMS) fail(400, `أقصى عدد ${MAX_ITEMS} صنف.`);
  const id = db.prepare("INSERT INTO menu_items(place_id,name,price,cost,min_stock,unit,for_sale,stock) VALUES(@place,@name,@price,@cost,@min_stock,@unit,@for_sale,@stock)").run({ place, stock, ...item }).lastInsertRowid;
  res.status(201).json({ id: Number(id) });
}));
router.put("/owner/menu/:id", owner, wrap((req, res) => {
  const { id } = ownItem(req.session.placeId, req.params.id);
  db.prepare("UPDATE menu_items SET name=@name,price=@price,cost=@cost,min_stock=@min_stock,unit=@unit,for_sale=@for_sale WHERE id=@id").run({ id, ...readItem(req.body, id, req.session.placeId) });
  res.json({ success: true });
}));
router.delete("/owner/menu/:id", owner, (req, res) => {
  db.prepare("DELETE FROM menu_items WHERE id=? AND place_id=?").run(req.params.id, req.session.placeId);
  res.json({ success: true });
});
router.get("/owner/menu/:id/moves", owner, wrap((req, res) => res.json(db.prepare("SELECT kind,qty,note,at FROM stock_moves WHERE item_id=? ORDER BY id DESC LIMIT 50").all(ownItem(req.session.placeId, req.params.id).id))));

router.post("/owner/menu/:id/take", owner, wrap((req, res) => {
  const item = ownItem(req.session.placeId, req.params.id), qty = readQty(req.body.qty), { kind } = req.body;
  if (!["waste", "used"].includes(kind)) fail(400, "اختار السبب.");
  if (item.stock === null) fail(409, "الصنف ده لسه ملوش رصيد. سجّل شراء أو جرد الأول.");
  if (qty > item.stock) fail(409, `الموجود ${item.stock} بس.`);
  db.transaction(() => move(item, kind, -qty, clean(req.body.note).slice(0, 120)))();
  res.json({ success: true });
}));

router.get("/owner/purchases", owner, (req, res) => res.json(db.prepare("SELECT id,item_name,supplier,qty,total,on_date FROM purchases WHERE place_id=? ORDER BY on_date DESC,id DESC LIMIT 50").all(req.session.placeId)));
router.post("/owner/purchases", owner, wrap((req, res) => {
  const b = req.body, item = ownItem(req.session.placeId, b.item_id), qty = readQty(b.qty), total = readNumber(b.total, "اكتب المبلغ المدفوع."), date = readDate(b.date);
  const shift = drawerShift(req);
  db.transaction(() => {
    receive(item, qty, total);
    db.prepare("INSERT INTO purchases(place_id,item_id,item_name,supplier,qty,total,on_date,shift_id) VALUES(?,?,?,?,?,?,?,?)").run(item.place_id, item.id, item.name, clean(b.supplier).slice(0, 60), qty, total, date, shift);
  })();
  res.status(201).json({ success: true });
}));
router.delete("/owner/purchases/:id", owner, wrap((req, res) => {
  db.transaction(() => {
    const row = db.prepare("DELETE FROM purchases WHERE id=? AND place_id=? RETURNING *").get(req.params.id, req.session.placeId) || fail(404, "الفاتورة غير موجودة.");
    const item = row.item_id && itemOf(req.session.placeId, row.item_id);
    if (item) undoReceive(item, row.qty, row.total);
  })();
  res.json({ success: true });
}));

router.get("/owner/counts", owner, (req, res) => res.json(db.prepare("SELECT id,note,at FROM stock_counts WHERE place_id=? ORDER BY id DESC LIMIT 20").all(req.session.placeId)
  .map(c => ({ ...c, lines: db.prepare("SELECT item_name,expected,counted,unit_cost FROM stock_count_lines WHERE count_id=? ORDER BY id").all(c.id) }))));
router.post("/owner/counts", owner, wrap((req, res) => {
  const place = req.session.placeId, lines = (Array.isArray(req.body.lines) ? req.body.lines : []).filter(l => clean(l?.counted) !== "");
  if (!lines.length) fail(400, "اكتب العدد الفعلي لصنف واحد على الأقل.");
  if (lines.length > MAX_ITEMS || new Set(lines.map(l => Number(l.id))).size !== lines.length) fail(400, "بيانات الجرد غير صحيحة.");
  db.transaction(() => {
    const id = db.prepare("INSERT INTO stock_counts(place_id,note,at) VALUES(?,?,?)").run(place, clean(req.body.note).slice(0, 120), Date.now()).lastInsertRowid;
    for (const line of lines) {
      const item = ownItem(place, line.id), counted = round(readNumber(line.counted, `اكتب عدد صحيح لـ ${item.name}.`));
      db.prepare("INSERT INTO stock_count_lines(count_id,item_name,expected,counted,unit_cost) VALUES(?,?,?,?,?)").run(id, item.name, item.stock, counted, item.cost);
      // The first count only sets the opening stock. For raw materials, what is missing is what was used.
      if (item.stock === null) db.prepare("UPDATE menu_items SET stock=? WHERE id=?").run(counted, item.id);
      else if (counted !== item.stock) move(item, item.for_sale ? "count" : "used", round(counted - item.stock), "جرد");
    }
  })();
  res.status(201).json({ success: true });
}));

module.exports = Object.assign(router, { readDate });
