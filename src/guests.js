// A place's customers, put together by phone number from its sessions, bookings, packages, loyalty hours and ledger.
// Nothing is stored here: a customer is on the list once a session ended with the number, or a booking was kept or missed.
const db = require("./db");
const { DAY, businessDayStart } = require("./time");
const { localPhone } = require("./loyalty");
const { BALANCE, round } = require("./debts");

const MAX = 2000;
/** Coming twice in one business day is one visit. */
function listOf(placeId, now = Date.now()) {
  const guests = new Map(), today = businessDayStart(now), all = sql => db.prepare(sql).all(placeId);
  const guest = value => {
    const phone = localPhone(value);
    if (!guests.has(phone)) guests.set(phone, { phone, name: "", days: new Set(), first_at: null, last_at: null, spent: 0, no_shows: 0, debt: 0 });
    return guests.get(phone);
  };
  const came = (g, at) => { g.days.add(Math.floor((at - today) / DAY)); g.first_at = Math.min(g.first_at ?? at, at); g.last_at = Math.max(g.last_at ?? at, at); };
  for (const s of all("SELECT s.started_at,s.total,COALESCE(NULLIF(s.guest_phone,''),b.customer_phone) AS phone FROM play_sessions s LEFT JOIN bookings b ON b.id=s.booking_id WHERE s.place_id=? AND s.ended_at IS NOT NULL AND COALESCE(NULLIF(s.guest_phone,''),b.customer_phone,'')<>''")) {
    const g = guest(s.phone);
    came(g, s.started_at); g.spent += s.total;
  }
  // Bookings with a session were counted above, maybe on the number typed when it ended.
  for (const b of all("SELECT customer_phone AS phone,customer_name AS name,start_at,status,EXISTS(SELECT 1 FROM play_sessions WHERE booking_id=bookings.id) AS played FROM bookings WHERE place_id=? AND status IN ('completed','no_show') ORDER BY start_at")) {
    if (b.played) { const g = guests.get(localPhone(b.phone)); if (g) g.name = b.name; continue; }
    const g = guest(b.phone);
    g.name = b.name;
    if (b.status === "no_show") g.no_shows++; else came(g, b.start_at);
  }
  const known = (rows, add) => { for (const row of rows) { const g = row.phone && guests.get(localPhone(row.phone)); if (g) { g.name ||= row.name; add?.(g, row); } } };
  known(all("SELECT phone,name FROM loyalty_members WHERE place_id=?"));
  known(all("SELECT phone,guest_name AS name,price FROM package_sales WHERE place_id=? ORDER BY id DESC"), (g, p) => { g.spent += p.price; });
  known(all(`SELECT p.phone,p.name,${BALANCE} AS debt FROM debt_people p JOIN debt_moves m ON m.person_id=p.id WHERE p.place_id=? AND p.phone<>'' GROUP BY p.id`), (g, p) => { g.debt += p.debt; });
  return [...guests.values()].map(({ days, ...g }) => ({ ...g, visits: days.size, spent: round(g.spent), debt: round(g.debt) })).sort((a, b) => (b.last_at || 0) - (a.last_at || 0)).slice(0, MAX);
}

module.exports = { listOf };
