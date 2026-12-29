// What customers owe a place (الشكك). Sales count as income when they happen, so paying later never adds income again.
const db = require("./db");
const { clean, fail, normalizePhone, validPhone } = require("./util");

const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
const BALANCE = "COALESCE(SUM(CASE WHEN m.kind='payment' THEN -m.amount ELSE m.amount END),0)";
const balanceOf = personId => round(db.prepare(`SELECT ${BALANCE} AS n FROM debt_moves m WHERE m.person_id=?`).get(personId).n);
const ownPerson = (placeId, id) => db.prepare("SELECT * FROM debt_people WHERE id=? AND place_id=?").get(id, placeId) || fail(404, "الاسم ده مش موجود في الشكك.");

/** Puts an amount on someone's name; the same name in a place is the same person. Call it inside a transaction. */
function addDebt(placeId, { name, phone, amount, kind, note = "", saleId = null }) {
  const who = clean(name).replace(/\s+/g, " ").slice(0, 60) || fail(400, "اكتب اسم اللي عليه الحساب."), number = normalizePhone(phone);
  if (number && !validPhone(number)) fail(400, "رقم التليفون غير صحيح.");
  if (!(round(amount) > 0)) fail(400, "اكتب مبلغ صحيح.");
  const { id } = db.prepare("INSERT INTO debt_people(place_id,name,phone) VALUES(?,?,?) ON CONFLICT(place_id,name) DO UPDATE SET phone=CASE WHEN excluded.phone='' THEN phone ELSE excluded.phone END RETURNING id").get(placeId, who, number);
  db.prepare("INSERT INTO debt_moves(place_id,person_id,kind,amount,note,sale_id,at) VALUES(?,?,?,?,?,?,?)").run(placeId, id, kind, round(amount), clean(note).slice(0, 120), saleId, Date.now());
}

/** Takes one line back. Call it inside a transaction. */
function removeMove(move) {
  db.prepare("DELETE FROM debt_moves WHERE id=?").run(move.id);
  if (balanceOf(move.person_id) < 0) fail(409, "اتسدد من الحساب ده. احذف الدفعة الأول من «الشكك».");
  db.prepare("DELETE FROM debt_people WHERE id=@id AND NOT EXISTS(SELECT 1 FROM debt_moves WHERE person_id=@id)").run({ id: move.person_id });
}

module.exports = { BALANCE, round, balanceOf, ownPerson, addDebt, removeMove };
