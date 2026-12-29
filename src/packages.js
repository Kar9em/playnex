// Hours paid for in advance: a bundle, or a subscription that ends on a date. Sold to a phone number and used up when its sessions end.
// The price is income on the day it is sold (an entry under "كروت وعضويات"), so the sessions it covers add none.
const db = require("./db");
const { DAY } = require("./time");
const { localPhone } = require("./loyalty");

const listOf = placeId => db.prepare("SELECT id,name,price,hours,days FROM packages WHERE place_id=? ORDER BY price").all(placeId);
const USED = "(SELECT COALESCE(SUM(package_minutes),0) FROM play_sessions WHERE package_sale_id=s.id)";
const withLeft = ({ minutes, used, ...sale }) => ({ ...sale, left: minutes === null ? null : Math.max(0, minutes - used) });
/** left: minutes still to play, or null for as many as they like. */
const soldAt = placeId => db.prepare(`SELECT s.id,s.name,s.phone,s.guest_name,s.price,s.sold_at,s.expires_at,s.by_name,s.minutes,${USED} AS used FROM package_sales s WHERE s.place_id=? ORDER BY s.id DESC LIMIT 200`).all(placeId).map(withLeft);
const active = (placeId, phone, now = Date.now()) => db.prepare(`SELECT s.id,s.name,s.guest_name,s.expires_at,s.minutes,${USED} AS used FROM package_sales s WHERE s.place_id=? AND s.phone=? AND (s.expires_at IS NULL OR s.expires_at>?) ORDER BY s.expires_at IS NULL,s.expires_at,s.id`).all(placeId, phone, now).map(withLeft).filter(p => p.left === null || p.left > 0);

/** An account sees packages only for a number it has already played with at that place. */
function ofCustomer(customerId) {
  const met = db.prepare("SELECT DISTINCT b.place_id,b.customer_phone AS phone,p.name AS place_name FROM bookings b JOIN play_sessions s ON s.booking_id=b.id JOIN places p ON p.id=b.place_id WHERE b.customer_id=?").all(customerId);
  const seen = new Map(met.map(m => [`${m.place_id}|${localPhone(m.phone)}`, m]));
  return [...seen.values()].flatMap(m => active(m.place_id, localPhone(m.phone)).map(({ id, name, expires_at, left }) => ({ id, name, expires_at, left, place_id: m.place_id, place_name: m.place_name })));
}
const expiry = (days, now = Date.now()) => days ? now + days * DAY : null;

module.exports = { listOf, soldAt, active, ofCustomer, expiry };
