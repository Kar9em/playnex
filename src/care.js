// Faults and planned maintenance of each room's devices. A room taken out of service can't be booked or started until the fault is fixed.
const db = require("./db");
const { businessDate } = require("./time");

/** The rooms out of service, with what is wrong: Map(room id, title). */
const outOf = placeId => new Map(db.prepare("SELECT room_id,title FROM faults WHERE place_id=? AND out=1 AND fixed_at IS NULL ORDER BY id DESC").all(placeId).map(f => [f.room_id, f.title]));
const isOut = roomId => Boolean(db.prepare("SELECT 1 FROM faults WHERE room_id=? AND out=1 AND fixed_at IS NULL").get(roomId));
/** Open faults and maintenance whose day has come. */
const waiting = placeId => db.prepare("SELECT (SELECT COUNT(*) FROM faults WHERE place_id=@id AND fixed_at IS NULL)+(SELECT COUNT(*) FROM upkeep WHERE place_id=@id AND next_on<=@today) AS n").get({ id: placeId, today: businessDate() }).n;

module.exports = { outOf, isOut, waiting };
