// Discount codes of one place. A code is used by a booking or by a session; a booking's session is the same use.
const db = require("./db");
const { businessDate } = require("./time");
const { clean, fail } = require("./util");

const tidy = value => clean(value).toUpperCase().replace(/\s+/g, "");
const USES = `(SELECT COUNT(*) FROM play_sessions s WHERE s.coupon_id=c.id AND s.ended_at IS NOT NULL)
  +(SELECT COUNT(*) FROM bookings b WHERE b.coupon_id=c.id AND b.status IN ('pending','confirmed','completed') AND NOT EXISTS(SELECT 1 FROM play_sessions s WHERE s.booking_id=b.id AND s.coupon_id=c.id AND s.ended_at IS NOT NULL))`;
const listOf = placeId => db.prepare(`SELECT c.id,c.code,c.kind,c.value,c.until,c.max_uses,c.once,${USES} AS uses,(SELECT COALESCE(SUM(coupon_off),0) FROM play_sessions WHERE coupon_id=c.id) AS given FROM coupons c WHERE c.place_id=? ORDER BY c.id DESC`).all(placeId);

/** The coupon behind a code, or an answer that says why it can't be used. bookingId: a booking that already holds it. */
function find(placeId, code, phone, bookingId = 0) {
  const c = db.prepare(`SELECT c.*,${USES} AS uses FROM coupons c WHERE c.place_id=? AND c.code=?`).get(placeId, tidy(code)) || fail(404, "كود الخصم ده مش موجود.");
  if (bookingId && db.prepare("SELECT 1 FROM bookings WHERE id=? AND coupon_id=?").get(bookingId, c.id)) return c; // promised when it was booked
  if (c.until && c.until < businessDate()) fail(409, "كود الخصم ده خلص.");
  if (c.max_uses !== null && c.uses >= c.max_uses) fail(409, "كود الخصم ده اتستخدم كله.");
  if (c.once) {
    if (!phone) fail(400, "الكود ده مرة لكل عميل. اكتب رقم التليفون.");
    if (db.prepare(`SELECT 1 FROM play_sessions WHERE coupon_id=@id AND guest_phone=@phone AND ended_at IS NOT NULL UNION ALL SELECT 1 FROM bookings WHERE coupon_id=@id AND coupon_phone=@phone AND id<>@bookingId AND status IN ('pending','confirmed','completed')`).get({ id: c.id, phone, bookingId })) fail(409, "الرقم ده استخدم الكود قبل كده.");
  }
  return c;
}
const off = (coupon, amount) => Math.min(amount, coupon.kind === "percent" ? Math.round(amount * coupon.value / 100) : coupon.value);

module.exports = { tidy, listOf, find, off };
