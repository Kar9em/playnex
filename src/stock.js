// What the buffet holds and what it cost. Every change to an item's stock goes through move(), inside the caller's transaction.
const db = require("./db");
const { clean, fail, readPrice } = require("./util");

const round = n => Math.round(n * 1000) / 1000;
const itemOf = (placeId, id) => db.prepare("SELECT * FROM menu_items WHERE id=? AND place_id=?").get(Number(id), placeId);
const ownItem = (placeId, id) => itemOf(placeId, id) || fail(404, "الصنف غير موجود.");

/** qty is signed: in is positive, out is negative. */
function move(item, kind, qty, note = "", unitCost = item.cost) {
  db.prepare("UPDATE menu_items SET stock=? WHERE id=?").run(round((item.stock ?? 0) + qty), item.id);
  db.prepare("INSERT INTO stock_moves(place_id,item_id,item_name,kind,qty,unit_cost,note,at) VALUES(?,?,?,?,?,?,?,?)").run(item.place_id, item.id, item.name, kind, qty, unitCost, note, Date.now());
}

/** Reads an order line and takes it off the stock. Selling past zero is allowed: the shelf is right, and the next count fixes the number. */
function sell(placeId, input) {
  const typed = clean(input.name).slice(0, 60), qty = Number(input.qty || 1);
  const item = input.item_id ? ownItem(placeId, input.item_id) : db.prepare("SELECT * FROM menu_items WHERE place_id=? AND name=? AND for_sale=1").get(placeId, typed);
  const name = item?.name || typed;
  if (!name || (item && !item.for_sale) || !Number.isInteger(qty) || qty < 1 || qty > 100) fail(400, "اكتب اسم الطلب وسعره وعدده.");
  const price = item && input.price === undefined ? item.price : readPrice(input.price), stocked = item && item.stock !== null ? 1 : 0;
  if (stocked) move(item, "sale", -qty);
  return { item_id: item?.id ?? null, name, price, qty, unit_cost: item?.cost ?? null, stocked };
}

/** Undoes sell() for a line that was removed. */
function takeBack(placeId, line) {
  const item = line.stocked && line.item_id && itemOf(placeId, line.item_id);
  if (item) move(item, "return", line.qty, "", line.unit_cost);
}

/** A purchase moves the item's cost to the average of what is on the shelf. */
function receive(item, qty, total) {
  const held = Math.max(0, item.stock ?? 0), known = item.cost !== null && held > 0;
  const cost = known ? (held * item.cost + total) / (held + qty) : total / qty;
  move(item, "purchase", qty, "", total / qty);
  db.prepare("UPDATE menu_items SET cost=? WHERE id=?").run(round(cost), item.id);
}
function undoReceive(item, qty, total) {
  const left = (item.stock ?? 0) - qty, cost = left > 0 && item.cost !== null ? (item.stock * item.cost - total) / left : item.cost;
  move(item, "purchase", -qty, "إلغاء شراء", total / qty);
  if (cost !== null && cost >= 0) db.prepare("UPDATE menu_items SET cost=? WHERE id=?").run(round(cost), item.id);
}

const LOW = "stock IS NOT NULL AND stock<=min_stock";
const lowStock = placeId => db.prepare(`SELECT COUNT(*) AS n FROM menu_items WHERE place_id=? AND ${LOW}`).get(placeId).n;
const itemsOf = placeId => db.prepare(`SELECT id,name,price,cost,stock,min_stock,unit,for_sale,(${LOW}) AS low FROM menu_items WHERE place_id=? ORDER BY for_sale DESC,name`).all(placeId);

module.exports = { round, ownItem, itemOf, itemsOf, move, sell, takeBack, receive, undoReceive, lowStock };
