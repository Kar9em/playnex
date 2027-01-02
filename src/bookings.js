const crypto = require("crypto");
const db = require("./db");
const { MINUTE, addDays, cairoDate, cairoToEpoch, isDate, openWindow, isOpenFor, currentBusinessDate } = require("./time");
const { rulesOf, charge } = require("./pricing");
const { isOut } = require("./care");
const coupons = require("./coupons");
const { localPhone } = require("./loyalty");
const { fail } = require("./util");

const STEP = 30;
const DAYS_AHEAD = 14;
const MAX_UPCOMING = 3, MAX_ROOMS = 6;

/** A pending request stops holding the room once its start time passes unanswered. */
const HOLDING = "(status='confirmed' OR (status='pending' AND start_at>@now))";

function busyRanges(roomId, from, to, now = Date.now()) {
  const ranges = db.prepare(`SELECT start_at AS start,end_at AS end FROM bookings WHERE room_id=@roomId AND start_at<@to AND end_at>@from AND ${HOLDING}`).all({ roomId, from, to, now });
  const live = db.prepare("SELECT started_at,planned_minutes FROM play_sessions WHERE room_id=? AND ended_at IS NULL").get(roomId);
  // A session with no set length, or one running over, holds the room for the coming hour.
  if (live) ranges.push({ start: live.started_at, end: Math.max(live.planned_minutes ? live.started_at + live.planned_minutes * MINUTE : 0, now + 60 * MINUTE) });
  if (isOut(roomId)) ranges.push({ start: 0, end: Infinity });
  return ranges;
}

function bookableDays(place, now = Date.now()) {
  const first = currentBusinessDate(place, now) || cairoDate(now);
  return Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(first, i)).map(date => ({ date, open: openWindow(place, date) !== null }));
}

/** Bookings still ahead that the place's hours no longer cover, as when a holiday is added after them. The place answers them itself. */
function outsideHours(place, now = Date.now()) {
  if (place.open_minute === null || place.close_minute === null) return [];
  return db.prepare(`SELECT id,customer_name,room_name,start_at,end_at FROM bookings WHERE place_id=@id AND start_at>@now AND ${HOLDING} ORDER BY start_at`).all({ id: place.id, now })
    .filter(b => !isOpenFor(place, b.start_at, b.end_at)).map(({ end_at: _end, ...b }) => b);
}

function slots(place, room, date, hours, now = Date.now()) {
  const window = openWindow(place, date);
  if (!window) return [];
  const busy = busyRanges(room.id, window.start, window.end, now);
  const list = [], rules = rulesOf(place.id), price = (base, start, end) => Math.round(charge(rules, base, start, end) * 100) / 100;
  for (let minute = window.from; minute + hours * 60 <= window.to; minute += STEP) {
    const start = cairoToEpoch(date, minute), end = start + hours * 60 * MINUTE;
    if (start <= now) continue;
    list.push({ start, free: !busy.some(b => b.start < end && b.end > start), price: price(room.hourly_price, start, end), ...(room.multi_price == null ? {} : { multi: price(room.multi_price, start, end) }) });
  }
  return list;
}

const validHours = hours => Number.isInteger(hours * 2) && hours >= 1 && hours <= 8;

function readRequest(place, input) {
  const hours = Number(input.hours || 1);
  if (!validHours(hours)) fail(400, "مدة الحجز من ساعة لـ 8 ساعات.");
  const room = db.prepare("SELECT * FROM rooms WHERE id=? AND place_id=?").get(Number(input.room), place.id);
  if (!room) fail(404, "الروم غير موجودة.");
  if (!isDate(String(input.date)) || !bookableDays(place).some(d => d.date === input.date)) fail(400, "اختار يوم خلال أسبوعين من النهارده.");
  return { hours, room, date: input.date, mode: input.mode === "multi" && room.multi_price !== null ? "multi" : "single" };
}

/** One room for one guest. Runs inside create. */
function reserve(place, customerId, input, { name, phone, note, coupon, group }) {
  const { hours, room, date, mode } = readRequest(place, input);
  const now = Date.now(), start = Number(input.start);
  const slot = slots(place, room, date, hours, now).find(s => s.start === start);
  if (!slot) fail(400, "الميعاد ده خارج مواعيد المكان أو عدى خلاص.");
  if (!slot.free) fail(409, group ? `${room.name} اتحجزت في الميعاد ده. شيلها أو اختار ميعاد تاني.` : "الميعاد ده اتحجز. اختار ميعاد تاني.");
  const full = mode === "multi" ? slot.multi : slot.price, used = coupon ? coupons.find(place.id, coupon, localPhone(phone)) : null;
  const code = crypto.randomBytes(4).toString("hex").toUpperCase();
  const id = db.prepare(`INSERT INTO bookings(code,place_id,room_id,room_name,customer_id,customer_name,customer_phone,start_at,end_at,price,mode,note,created_at,coupon_id,coupon_phone,group_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(code, place.id, room.id, room.name, customerId, name, phone, start, start + hours * 60 * MINUTE, used ? full - coupons.off(used, full) : full, mode, note, now, used?.id ?? null, used ? localPhone(phone) : "", group).lastInsertRowid;
  return db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
}
/** Books one room, or with input.also more rooms at the same time: all of them or none. A coupon counts for the first room. */
const create = db.transaction((place, customerId, input, { code: coupon, ...guest }) => {
  const now = Date.now(), rooms = [...new Set([input.room, ...(Array.isArray(input.also) ? input.also : [])].map(Number))];
  if (rooms.length > MAX_ROOMS) fail(400, `أقصى عدد ${MAX_ROOMS} رومات في الحجز.`);
  const upcoming = db.prepare(`SELECT COUNT(DISTINCT COALESCE(group_id,id)) AS n FROM bookings WHERE customer_id=@customerId AND end_at>@now AND ${HOLDING}`).get({ customerId, now }).n;
  if (upcoming >= MAX_UPCOMING) fail(409, `عندك ${MAX_UPCOMING} حجوزات جاية. الغي واحد منهم أو استنى لما يخلص.`);
  const group = rooms.length > 1 ? crypto.randomBytes(6).toString("hex") : null;
  return rooms.map((room, i) => reserve(place, customerId, { ...input, room }, { ...guest, coupon: i ? "" : coupon, group }));
});
// Every booking row needs an account. Those the place writes down share this one, which nobody can sign in to: it is not an email.
const DESK = "phone-bookings";
const deskAccount = () => {
  db.prepare("INSERT OR IGNORE INTO customers(contact,contact_type) VALUES(?,'phone')").run(DESK);
  return db.prepare("SELECT id FROM customers WHERE contact=?").get(DESK).id;
};
/** A booking the place takes itself, by phone or at the door. It is confirmed at once, and nobody is notified. */
const take = db.transaction((place, input, guest) => {
  const { id } = reserve(place, deskAccount(), input, { ...guest, coupon: "", group: null });
  return db.prepare("UPDATE bookings SET status='confirmed',by_place=1,reminded=1 WHERE id=? RETURNING *").get(id);
});
/** The other rooms at a chosen time, for a group. */
function together(place, input) {
  const { room, date, hours } = readRequest(place, input), start = Number(input.start);
  return db.prepare("SELECT * FROM rooms WHERE place_id=? AND id<>? ORDER BY id").all(place.id, room.id)
    .map(r => ({ id: r.id, name: r.name, slot: slots(place, r, date, hours).find(s => s.start === start) })).filter(r => r.slot?.free).map(({ slot, ...r }) => ({ ...r, price: slot.price, multi: slot.multi ?? null }));
}

module.exports = { busyRanges, HOLDING, DAYS_AHEAD, bookableDays, outsideHours, slots, readRequest, create, take, together, DESK };
