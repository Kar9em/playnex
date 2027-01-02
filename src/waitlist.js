// Customers waiting for a taken time to open up, and the reminder before a booking. watch() runs every minute.
const db = require("./db");
const { MINUTE, isOpenFor } = require("./time");
const { listedPlace } = require("./places");
const { busyRanges, readRequest, slots } = require("./bookings");
const { push } = require("./push");
const { tellCustomer } = require("./notify");
const { fail } = require("./util");

const MAX_WAITING = 5, REMIND = 60 * MINUTE;
const clock = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long" });

function join(place, customerId, input) {
  const { room, date, hours } = readRequest(place, input), slot = slots(place, room, date, hours).find(s => s.start === Number(input.start)) || fail(400, "الميعاد ده خارج مواعيد المكان أو عدى خلاص.");
  if (slot.free) fail(409, "الميعاد ده فاضي دلوقتي. احجزه على طول.");
  if (db.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE customer_id=? AND start_at>? AND notified_at IS NULL").get(customerId, Date.now()).n >= MAX_WAITING) fail(409, `أقصى عدد ${MAX_WAITING} مواعيد في الانتظار.`);
  db.prepare("INSERT INTO waitlist(customer_id,place_id,room_id,start_at,end_at,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(customer_id,room_id,start_at) DO UPDATE SET end_at=excluded.end_at,notified_at=NULL").run(customerId, place.id, room.id, slot.start, slot.start + hours * 60 * MINUTE, Date.now());
}
const waitingOf = customerId => db.prepare("SELECT w.id,w.place_id,p.name AS place_name,r.name AS room_name,w.start_at,w.end_at,w.notified_at FROM waitlist w JOIN places p ON p.id=w.place_id JOIN rooms r ON r.id=w.room_id WHERE w.customer_id=? AND w.start_at>? ORDER BY w.start_at").all(customerId, Date.now());

function watch(now = Date.now()) {
  db.prepare("DELETE FROM waitlist WHERE start_at<=?").run(now);
  for (const w of db.prepare("SELECT w.*,r.name AS room_name FROM waitlist w JOIN rooms r ON r.id=w.room_id WHERE w.notified_at IS NULL").all()) {
    const place = listedPlace(w.place_id);
    if (!place?.booking_enabled || !isOpenFor(place, w.start_at, w.end_at) || busyRanges(w.room_id, w.start_at, w.end_at, now).some(b => b.start < w.end_at && b.end > w.start_at)) continue;
    db.prepare("UPDATE waitlist SET notified_at=? WHERE id=?").run(now, w.id);
    const text = `${w.room_name} في ${place.name} فضيت ${day.format(w.start_at)} الساعة ${clock.format(w.start_at)}. احجزها قبل غيرك.`;
    if (!push(w.customer_id, "الميعاد اللي مستنيه فضي", text, `/place/${place.id}`)) tellCustomer(w.customer_id, "الميعاد اللي مستنيه على Pausa فضي", text);
  }
  const reminded = new Set(); // one reminder for a group
  for (const b of db.prepare("UPDATE bookings SET reminded=1 WHERE status='confirmed' AND reminded=0 AND start_at>? AND start_at<=? RETURNING customer_id,group_id,room_name,start_at,(SELECT name FROM places WHERE id=place_id) AS place_name").all(now, now + REMIND)) {
    if (b.group_id && reminded.size === reminded.add(b.group_id).size) continue;
    push(b.customer_id, `حجزك الساعة ${clock.format(b.start_at)}`, `${b.group_id ? "الرومات اللي حجزتها" : b.room_name} في ${b.place_name}. لو مش هتقدر تيجي، الغي الحجز من «حجوزاتي».`);
  }
}

module.exports = { join, waitingOf, watch, REMIND };
