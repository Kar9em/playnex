// Maintenance, customers' complaints, and the owner's answers to ratings.
const router = require("express").Router();
const db = require("../db");
const { DAY, addDays, businessDate, isDate } = require("../time");
const { listedPlace, VISITED } = require("../places");
const { nameOf, openShift, drawerShift } = require("../shifts");
const { tellOwner, tellCustomer } = require("../notify");
const { clean, fail, wrap, limit, readNumber, normalizePhone, validPhone, owner, team, customer } = require("../util");

const roomOf = (placeId, id) => db.prepare("SELECT id,name FROM rooms WHERE id=? AND place_id=?").get(Number(id), placeId) || fail(404, "الروم غير موجودة");
const faultOf = req => db.prepare("SELECT * FROM faults WHERE id=? AND place_id=? AND fixed_at IS NULL").get(req.params.id, req.session.placeId) || fail(404, "العطل ده مش موجود أو اتصلّح.");
/** Confirmed bookings of a room now out of service, for someone to call about. */
const booked = roomId => db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE room_id=? AND status='confirmed' AND end_at>?").get(roomId, Date.now()).n;

router.get("/owner/care", team, (req, res) => {
  const { placeId, staffId } = req.session, place = [placeId];
  res.json({
    today: businessDate(), rooms: db.prepare("SELECT id,name FROM rooms WHERE place_id=? ORDER BY id").all(...place),
    open: db.prepare("SELECT id,room_id,room_name,title,out,by_name,opened_at FROM faults WHERE place_id=? AND fixed_at IS NULL ORDER BY out DESC,id DESC").all(...place),
    done: db.prepare(`SELECT id,room_name,title,fix_note,${staffId ? "" : "cost,"}fixed_by,opened_at,fixed_at FROM faults WHERE place_id=? AND fixed_at IS NOT NULL ORDER BY fixed_at DESC LIMIT 60`).all(...place),
    upkeep: db.prepare("SELECT u.id,u.room_id,r.name AS room_name,u.name,u.every_days,u.next_on FROM upkeep u JOIN rooms r ON r.id=u.room_id WHERE u.place_id=? ORDER BY u.next_on").all(...place)
  });
});
router.post("/owner/faults", team, wrap((req, res) => {
  const { placeId } = req.session, room = roomOf(placeId, req.body.room), title = clean(req.body.title).slice(0, 120) || fail(400, "اكتب المشكلة إيه.");
  db.prepare("INSERT INTO faults(place_id,room_id,room_name,title,out,by_name,opened_at) VALUES(?,?,?,?,?,?,?)").run(placeId, room.id, room.name, title, req.body.out ? 1 : 0, nameOf(req), Date.now());
  res.status(201).json({ bookings: req.body.out ? booked(room.id) : 0 });
}));
router.post("/owner/faults/:id/out", team, wrap((req, res) => {
  const fault = faultOf(req), out = req.body.out ? 1 : 0;
  db.prepare("UPDATE faults SET out=? WHERE id=?").run(out, fault.id);
  res.json({ bookings: out && fault.room_id ? booked(fault.room_id) : 0 });
}));
router.post("/owner/faults/:id/fix", team, wrap((req, res) => {
  const { placeId, staffId } = req.session, fault = faultOf(req), cost = clean(req.body.cost) === "" ? 0 : readNumber(req.body.cost, "اكتب التكلفة صح.", { min: 0, max: 1000000 });
  // Like any expense, staff pay only from the open drawer.
  const shift = cost ? staffId ? (openShift(placeId) || fail(403, "افتح الوردية الأول عشان تسجّل تكلفة.")).id : drawerShift(req) : null;
  db.transaction(() => {
    if (cost) db.prepare("INSERT INTO cash_entries(place_id,kind,category,amount,note,on_date,shift_id) VALUES(?,'expense','صيانة',?,?,?,?)").run(placeId, cost, `${fault.room_name}، ${fault.title}`.slice(0, 120), businessDate(), shift);
    db.prepare("UPDATE faults SET fixed_at=?,fixed_by=?,fix_note=?,cost=? WHERE id=?").run(Date.now(), nameOf(req), clean(req.body.note).slice(0, 200), cost, fault.id);
  })();
  res.json({ success: true });
}));
router.delete("/owner/faults/:id", owner, wrap((req, res) => {
  db.prepare("DELETE FROM faults WHERE id=?").run(faultOf(req).id);
  res.json({ success: true });
}));

const EVERY = [0, 7, 14, 30, 60, 90, 180, 365];
router.post("/owner/upkeep", owner, wrap((req, res) => {
  const { placeId } = req.session, b = req.body, name = clean(b.name).slice(0, 80) || fail(400, "اكتب الصيانة إيه."), every = Number(b.every_days || 0);
  if (!isDate(String(b.next_on)) || b.next_on < businessDate() || b.next_on > addDays(businessDate(), 800)) fail(400, "اختار ميعاد من النهارده.");
  if (!EVERY.includes(every)) fail(400, "اختار التكرار من القائمة.");
  const rooms = b.room === "all" ? db.prepare("SELECT id FROM rooms WHERE place_id=?").all(placeId) : [roomOf(placeId, b.room)];
  if (db.prepare("SELECT COUNT(*) AS n FROM upkeep WHERE place_id=?").get(placeId).n + rooms.length > 300) fail(400, "مواعيد الصيانة كتير. احذف القديم الأول.");
  for (const room of rooms) db.prepare("INSERT INTO upkeep(place_id,room_id,name,every_days,next_on) VALUES(?,?,?,?,?)").run(placeId, room.id, name, every, b.next_on);
  res.status(201).json({ success: true });
}));
router.post("/owner/upkeep/:id/done", team, wrap((req, res) => {
  const { placeId } = req.session, now = Date.now();
  db.transaction(() => {
    const u = db.prepare("SELECT u.*,r.name AS room_name FROM upkeep u JOIN rooms r ON r.id=u.room_id WHERE u.id=? AND u.place_id=?").get(req.params.id, placeId) || fail(404, "الميعاد غير موجود.");
    db.prepare("INSERT INTO faults(place_id,room_id,room_name,title,by_name,opened_at,fixed_at,fixed_by) VALUES(?,?,?,?,'',?,?,?)").run(placeId, u.room_id, u.room_name, u.name, now, now, nameOf(req));
    if (u.every_days) db.prepare("UPDATE upkeep SET next_on=? WHERE id=?").run(addDays(businessDate(now), u.every_days), u.id);
    else db.prepare("DELETE FROM upkeep WHERE id=?").run(u.id);
  })();
  res.json({ success: true });
}));
router.delete("/owner/upkeep/:id", owner, (req, res) => {
  db.prepare("DELETE FROM upkeep WHERE id=? AND place_id=?").run(req.params.id, req.session.placeId);
  res.json({ success: true });
});

/* Complaints reach the owner alone: they may be about the staff. */
const ABOUT = ["المعاملة", "الأجهزة والدراعات", "النضافة", "الحساب والسعر", "الحجز", "حاجة تانية"], MAX_OPEN = 3;
router.post("/complaints", customer, limit("complaint", 10, 3600000), wrap((req, res) => {
  const { customerId } = req.session, b = req.body, place = listedPlace(b.placeId) || fail(404, "المكان غير موجود."), body = clean(b.body).slice(0, 1000), name = clean(b.name).slice(0, 60), phone = clean(b.phone) ? normalizePhone(b.phone) : "";
  if (!ABOUT.includes(b.about)) fail(400, "اختار الشكوى عن إيه.");
  if (body.length < 5) fail(400, "اكتب اللي حصل.");
  if (name.length < 2) fail(400, "اكتب اسمك.");
  if (phone && !validPhone(phone)) fail(400, "رقم التليفون مش صحيح.");
  if (db.prepare("SELECT COUNT(*) AS n FROM complaints WHERE place_id=? AND customer_id=? AND status<>'solved'").get(place.id, customerId).n >= MAX_OPEN) fail(409, "ليك شكاوى لسه بتتراجع عند المكان ده.");
  db.prepare("INSERT INTO complaints(place_id,customer_id,name,phone,about,body,created_at) VALUES(?,?,?,?,?,?,?)").run(place.id, customerId, name, phone, b.about, body, Date.now());
  tellOwner(place.id, "شكوى جديدة على Pausa", `وصلت شكوى من ${name} عن «${b.about}» في ${place.name}. افتح لوحة التحكم عشان ترد.`);
  res.status(201).json({ success: true });
}));
router.get("/complaints", customer, (req, res) => res.json(db.prepare("SELECT c.id,c.place_id,p.name AS place_name,c.about,c.body,c.status,c.reply,c.created_at FROM complaints c JOIN places p ON p.id=c.place_id WHERE c.customer_id=? AND (c.status<>'solved' OR c.answered_at>?) ORDER BY c.id DESC LIMIT 30").all(req.session.customerId, Date.now() - 60 * DAY)));
router.get("/owner/complaints", owner, (req, res) => res.json(db.prepare("SELECT id,name,phone,about,body,status,reply,created_at,answered_at FROM complaints WHERE place_id=? ORDER BY status='solved',id DESC LIMIT 100").all(req.session.placeId)));
router.post("/owner/complaints/:id", owner, wrap((req, res) => {
  const { status } = req.body, reply = clean(req.body.reply).slice(0, 600);
  if (!["working", "solved"].includes(status)) fail(400, "اختار الحالة.");
  const c = db.prepare("SELECT c.*,p.name AS place_name FROM complaints c JOIN places p ON p.id=c.place_id WHERE c.id=? AND c.place_id=?").get(req.params.id, req.session.placeId) || fail(404, "الشكوى غير موجودة.");
  if (status === "solved" && !reply && !c.reply) fail(400, "اكتب للعميل عملت إيه.");
  db.prepare("UPDATE complaints SET status=?,reply=?,answered_at=? WHERE id=?").run(status, reply || c.reply, Date.now(), c.id);
  if (reply !== c.reply || status !== c.status) tellCustomer(c.customer_id, "رد على شكوتك على Pausa", `${c.place_name}: ${reply || c.reply || "شكوتك بتتراجع دلوقتي."}`);
  res.json({ success: true });
}));

/* Ratings and the owner's answers are public. */
router.get("/owner/reviews", owner, (req, res) => res.json({
  ...db.prepare("SELECT COUNT(*) AS count,ROUND(AVG(rating),1) AS rating FROM reviews WHERE place_id=?").get(req.session.placeId),
  reviews: db.prepare(`SELECT r.id,r.author,r.rating,r.comment,r.created_at,r.reply,(r.reply<>'' AND r.created_at>r.replied_at) AS changed,${VISITED} FROM reviews r WHERE r.place_id=? ORDER BY r.created_at DESC LIMIT 200`).all(req.session.placeId)
}));
/** An empty reply takes the answer off the page. */
router.post("/owner/reviews/:id", owner, wrap((req, res) => {
  const reply = clean(req.body.reply).slice(0, 600);
  if (!db.prepare("UPDATE reviews SET reply=?,replied_at=? WHERE id=? AND place_id=?").run(reply, reply ? Date.now() : null, req.params.id, req.session.placeId).changes) fail(404, "التقييم ده مش موجود.");
  res.json({ success: true });
}));

module.exports = Object.assign(router, { ABOUT });
