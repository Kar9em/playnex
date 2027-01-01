// Play hours that earn a free hour. A member is a phone number at one place; the balance is the sum of the member's moves, in minutes.
const db = require("./db");
const { clean, fail, normalizePhone, validPhone } = require("./util");

/** One number written in different ways is one member. */
const localPhone = value => normalizePhone(value).replace(/^(\+|00)20(?=1)/, "0");
const readPhone = value => { const phone = localPhone(value); return !phone ? "" : validPhone(phone) ? phone : fail(400, "رقم التليفون غير صحيح."); };
const hoursOf = placeId => db.prepare("SELECT loyalty_hours AS n FROM places WHERE id=?").get(placeId).n;
const BALANCE = "(SELECT COALESCE(SUM(minutes),0) FROM loyalty_moves WHERE member_id=m.id)";

const standing = (minutes, hours) => ({ minutes, hours, gifts: hours ? Math.max(0, Math.floor(minutes / (hours * 60))) : 0 });
function lookup(placeId, phone) {
  const m = db.prepare(`SELECT m.id,m.name,${BALANCE} AS minutes FROM loyalty_members m WHERE m.place_id=? AND m.phone=?`).get(placeId, phone);
  return { name: m?.name || "", ...standing(m?.minutes || 0, hoursOf(placeId)) };
}
function member(placeId, phone, name = "") {
  return db.prepare("INSERT INTO loyalty_members(place_id,phone,name) VALUES(?,?,?) ON CONFLICT(place_id,phone) DO UPDATE SET name=CASE WHEN excluded.name='' THEN name ELSE excluded.name END RETURNING id,customer_id").get(placeId, phone, clean(name).slice(0, 60));
}
const add = (memberId, kind, minutes, sessionId = null) => db.prepare("INSERT INTO loyalty_moves(member_id,session_id,kind,minutes,at) VALUES(?,?,?,?,?)").run(memberId, sessionId, kind, minutes, Date.now());

/** Counts a finished session, inside its transaction. A free hour is paid for with its hours and earns none itself. */
function record(session, { phone, name, minutes, gift }) {
  const hours = hoursOf(session.place_id);
  if (!hours || !phone) return gift ? fail(400, "اكتب تليفون العميل عشان تحسبله الساعة الهدية.") : undefined;
  if (gift && !lookup(session.place_id, phone).gifts) fail(409, "العميل ده لسه ملوش ساعة هدية.");
  const { id, customer_id } = member(session.place_id, phone, name);
  // The account sees its hours here only after the place met that number's owner on a booking.
  const booking = session.booking_id && !customer_id && db.prepare("SELECT customer_id,customer_phone FROM bookings WHERE id=? AND by_place=0").get(session.booking_id);
  if (booking && localPhone(booking.customer_phone) === phone) db.prepare("UPDATE loyalty_members SET customer_id=? WHERE id=?").run(booking.customer_id, id);
  if (gift) add(id, "gift", -hours * 60, session.id);
  const earned = Math.max(0, minutes - (gift ? 60 : 0));
  if (earned) add(id, "play", earned, session.id);
}
const membersOf = placeId => db.prepare(`SELECT m.id,m.name,m.phone,${BALANCE} AS minutes FROM loyalty_members m WHERE m.place_id=? ORDER BY minutes DESC LIMIT 200`).all(placeId).map(m => ({ ...m, ...standing(m.minutes, hoursOf(placeId)) }));
const ofCustomer = customerId => db.prepare(`SELECT p.id AS place_id,p.name AS place_name,p.loyalty_hours AS hours,${BALANCE} AS minutes FROM loyalty_members m JOIN places p ON p.id=m.place_id AND p.loyalty_hours>0 WHERE m.customer_id=?`).all(customerId).map(m => ({ ...m, ...standing(m.minutes, m.hours) }));

module.exports = { readPhone, localPhone, lookup, member, add, record, membersOf, ofCustomer };
