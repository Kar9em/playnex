const router = require("express").Router();
const db = require("../db");
const { notify } = require("../mail");
const { tellCustomer } = require("../notify");
const { clean, fail, wrap, limit } = require("../util");

function open(req) {
  const id = Number(req.params.id);
  const row = req.session.customerId ? db.prepare("SELECT * FROM conversations WHERE id=? AND customer_id=?").get(id, req.session.customerId)
    : req.session.placeId ? db.prepare("SELECT * FROM conversations WHERE id=? AND place_id=?").get(id, req.session.placeId) : null;
  return row || fail(403, "ليس لديك صلاحية لهذه المحادثة.");
}

router.get("/:id/messages", wrap((req, res) => {
  const conversation = open(req);
  const other = req.session.customerId ? "owner" : "customer";
  db.prepare("UPDATE messages SET read_at=CURRENT_TIMESTAMP WHERE conversation_id=? AND sender_type=? AND read_at IS NULL").run(conversation.id, other);
  res.json(db.prepare("SELECT id,sender_type,body,created_at,read_at FROM messages WHERE conversation_id=? ORDER BY id DESC LIMIT 200").all(conversation.id).reverse());
}));
router.post("/:id/messages", limit("chat", 40, 60000), wrap((req, res) => {
  const conversation = open(req);
  res.locals.placeId = conversation.place_id;
  const body = clean(req.body.body);
  if (!body || body.length > 2000) fail(400, "اكتب رسالة من 1 إلى 2000 حرف.");
  const sender = req.session.customerId ? "customer" : "owner";
  // One email per unread batch, not one per message.
  const alreadyWaiting = db.prepare("SELECT 1 FROM messages WHERE conversation_id=? AND sender_type=? AND read_at IS NULL").get(conversation.id, sender);
  const id = db.prepare("INSERT INTO messages(conversation_id,sender_type,sender_id,body) VALUES(?,?,?,?)").run(conversation.id, sender, req.session.customerId || req.session.placeId, body).lastInsertRowid;
  if (!alreadyWaiting) {
    const to = db.prepare("SELECT name,email FROM places WHERE id=?").get(conversation.place_id);
    if (sender === "customer") notify(to.email, "رسالة جديدة على قعدة دراعات", `لديك رسالة جديدة من عميل بخصوص ${to.name}. سجّل الدخول لقراءتها.`);
    else tellCustomer(conversation.customer_id, "رسالة جديدة على قعدة دراعات", `لديك رد جديد من ${to.name}. سجّل الدخول لقراءته.`);
  }
  res.status(201).json(db.prepare("SELECT id,sender_type,body,created_at FROM messages WHERE id=?").get(id));
}));

module.exports = router;
