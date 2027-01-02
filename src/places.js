const db = require("./db");
const { outsideHours } = require("./bookings");
const { rulesOf } = require("./pricing");
const { listOf: packagesOf } = require("./packages");
const { currentBusinessDate, businessDate, specialDays } = require("./time");

const GOVERNORATES = ["القاهرة", "الجيزة", "القليوبية", "الإسكندرية", "البحيرة", "مطروح", "كفر الشيخ", "الدقهلية", "الغربية", "المنوفية", "الشرقية", "دمياط", "بورسعيد", "الإسماعيلية", "السويس", "شمال سيناء", "جنوب سيناء", "الفيوم", "بني سويف", "المنيا", "أسيوط", "سوهاج", "قنا", "الأقصر", "أسوان", "البحر الأحمر", "الوادي الجديد"];
const CONSOLES = ["PS5", "PS4", "PS3", "Xbox", "PC", "Other"];
const ROOM_FIELDS = "id,name,console_type,controllers,hourly_price,multi_price,status";
const PUBLIC_FIELDS = "p.id,p.name,p.type,p.logo,p.phone,p.secondary_phone,p.governorate,p.area,p.address,p.description,p.opening_hours,p.open_minute,p.close_minute,p.closed_days,p.special_days,p.booking_enabled,p.maps_url,p.social_url,p.offer,p.offer_until,p.loyalty_hours,p.lat,p.lng";

// Which rooms are free right now is the owner's business, so visitors never get the status.
const withoutStatus = ({ status: _status, ...room }) => room;
const rateOf = (room, mode) => mode === "multi" && room.multi_price !== null ? room.multi_price : room.hourly_price;
const roomsOf = placeId => db.prepare(`SELECT ${ROOM_FIELDS} FROM rooms WHERE place_id=? ORDER BY id`).all(placeId);
const photosOf = placeId => db.prepare("SELECT id,url FROM place_photos WHERE place_id=? ORDER BY id").all(placeId);

// Links saved by earlier versions were not checked, so a javascript: link could still be stored.
const safeLink = url => /^https:\/\//i.test(url || "") ? url : "";
const present = place => ({
  ...place, maps_url: safeLink(place.maps_url), social_url: safeLink(place.social_url), special_days: specialDays(place).filter(d => d.to >= businessDate()),
  open_now: place.open_minute === null || place.close_minute === null ? null : currentBusinessDate(place) !== null
});

/** Where a full Google Maps link points. Short links (maps.app.goo.gl) don't say. */
function pointIn(link) {
  const n = "(-?\\d{1,2}\\.\\d+)", found = [`!3d${n}!4d${n}`, `@${n},${n}`, `[?&](?:q|query|ll|destination)=${n}(?:,|%2C)${n}`].map(p => new RegExp(p, "i").exec(link || "")).find(Boolean);
  return found ? { lat: Number(found[1]), lng: Number(found[2]) } : null;
}
const located = place => place.lat === null ? { ...place, ...pointIn(place.maps_url) } : place;

/** Visitors never get an offer that has ended. */
const presentToVisitors = place => {
  const over = place.offer_until && place.offer_until < businessDate();
  return { ...present(located(place)), offer: over ? "" : place.offer, offer_until: over ? "" : place.offer_until };
};

const LISTED = "FROM places p JOIN business_applications b ON b.place_id=p.id AND b.status='approved' WHERE p.suspended=0";
const RATING = "(SELECT ROUND(AVG(rating),1) FROM reviews WHERE place_id=p.id) AS rating,(SELECT COUNT(*) FROM reviews WHERE place_id=p.id) AS review_count";

function listPlaces() {
  const rooms = new Map();
  for (const { place_id, ...room } of db.prepare(`SELECT place_id,${ROOM_FIELDS} FROM rooms ORDER BY id`).all()) {
    if (!rooms.has(place_id)) rooms.set(place_id, []);
    rooms.get(place_id).push(withoutStatus(room));
  }
  return db.prepare(`SELECT ${PUBLIC_FIELDS},${RATING} ${LISTED} ORDER BY p.id DESC`).all()
    .map(place => ({ ...presentToVisitors(place), rooms: rooms.get(place.id) || [] }));
}

// Anyone signed in may rate a place, so a rating says whether its author has finished a booking there.
const VISITED = "EXISTS(SELECT 1 FROM bookings v WHERE v.place_id=r.place_id AND v.customer_id=r.customer_id AND v.status='completed') AS visited";

const listedPlace = id => db.prepare(`SELECT ${PUBLIC_FIELDS},${RATING} ${LISTED} AND p.id=?`).get(Number(id));

function placeDetails(id) {
  const place = listedPlace(id);
  if (!place) return null;
  return {
    ...presentToVisitors(place), rooms: roomsOf(place.id).map(withoutStatus), price_rules: rulesOf(place.id), packages: packagesOf(place.id), coupons: Boolean(db.prepare("SELECT 1 FROM coupons WHERE place_id=?").get(place.id)), photos: photosOf(place.id),
    reviews: db.prepare(`SELECT r.author,r.rating,r.comment,r.created_at,r.reply,${VISITED} FROM reviews r WHERE r.place_id=? ORDER BY r.id DESC LIMIT 50`).all(place.id)
  };
}

function ownerPlace(id) {
  const place = db.prepare(`SELECT p.*,b.status AS verification FROM places p LEFT JOIN business_applications b ON b.place_id=p.id WHERE p.id=?`).get(id);
  if (!place) return null;
  delete place.password_hash;
  return { ...present(place), outside: outsideHours(place), located: located(place).lat !== null, rooms: roomsOf(id), photos: photosOf(id) };
}

module.exports = { pointIn, GOVERNORATES, CONSOLES, ROOM_FIELDS, VISITED, rateOf, roomsOf, listPlaces, listedPlace, placeDetails, ownerPlace };
