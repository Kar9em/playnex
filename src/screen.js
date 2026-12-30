// The place's own TV: free rooms, prices and offers. Which rooms are free is the owner's business, so the link carries a secret
// short enough to type with a remote. It never names a customer.
const crypto = require("crypto");
const db = require("./db");
const { MINUTE, DAY, businessDate } = require("./time");
const { isOut } = require("./care");
const { rulesOf, rates } = require("./pricing");
const { listOf: packagesOf } = require("./packages");

const SOON = 30 * MINUTE, LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"; // none that look alike
const newToken = () => Array.from({ length: 8 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join("");
const placeOf = token => db.prepare("SELECT id,name,logo,offer,offer_until,loyalty_hours,screen_note FROM places WHERE screen_token=? AND suspended=0").get(String(token || "-"));
const when = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
const hours = n => n === 1 ? "ساعة" : n === 2 ? "ساعتين" : n > 2 && n < 11 && Number.isInteger(n) ? `${n} ساعات` : `${n} ساعة`;

function stateOf(room, now) {
  const live = db.prepare("SELECT started_at,planned_minutes FROM play_sessions WHERE room_id=? AND ended_at IS NULL").get(room.id);
  if (live) {
    const until = live.planned_minutes ? live.started_at + live.planned_minutes * MINUTE : null;
    return { state: "busy", until: until > now ? until : null };
  }
  if (isOut(room.id)) return { state: "care", until: null };
  if (room.status !== "available") return { state: "busy", until: null };
  const next = db.prepare("SELECT start_at FROM bookings WHERE room_id=? AND status='confirmed' AND start_at<=? AND end_at>? ORDER BY start_at").get(room.id, now + SOON, now);
  return next ? { state: "booked", until: next.start_at } : { state: "free", until: null };
}

function screen(place, now = Date.now()) {
  const rules = rulesOf(place.id), price = base => rates(rules, base, now, now + 1)[0];
  const events = db.prepare("SELECT title,game,starts_at,fee,prize FROM tournaments WHERE place_id=? AND starts_at>? AND starts_at<? ORDER BY starts_at LIMIT 3").all(place.id, now, now + 30 * DAY), packages = packagesOf(place.id).slice(0, 5);
  const slides = [
    place.screen_note && { title: place.screen_note, lines: [] },
    place.offer && !(place.offer_until && place.offer_until < businessDate(now)) && { title: "عرض", lines: [place.offer] },
    packages.length && { title: "باقات واشتراكات", lines: packages.map(p => `${p.name}: ${p.price} جنيه`) },
    place.loyalty_hours && { title: "العب واكسب", lines: [`كل ${hours(place.loyalty_hours)} لعب، ساعة هدية.`, "قول رقم تليفونك وانت بتحاسب."] },
    ...events.map(t => ({ title: t.title, lines: [`بطولة ${t.game}`, when.format(t.starts_at), t.fee ? `الاشتراك ${t.fee} جنيه` : "الاشتراك مجاني", t.prize && `الجايزة: ${t.prize}`].filter(Boolean) }))
  ].filter(Boolean);
  return {
    now, place: { name: place.name, logo: place.logo }, slides,
    rooms: db.prepare("SELECT id,name,console_type,hourly_price,multi_price,status FROM rooms WHERE place_id=? ORDER BY id").all(place.id).map(r => {
      const rate = price(r.hourly_price);
      return { name: r.name, device: r.console_type === "Other" ? "" : r.console_type, price: rate.price, multi: r.multi_price === null ? null : price(r.multi_price).price, rate: rate.name, ...stateOf(r, now) };
    })
  };
}

module.exports = { stateOf, newToken, placeOf, screen };
