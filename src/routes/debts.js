// The ledger of what customers owe (الشكك).
const router = require("express").Router();
const db = require("../db");
const { BALANCE, round, balanceOf, ownPerson, addDebt, removeMove } = require("../debts");
const { nameOf, readPaid } = require("../shifts");
const { clean, fail, wrap, readNumber, owner, team } = require("../util");

const readAmount = value => readNumber(value, "اكتب مبلغ صحيح.", { min: 0.01 });

router.get("/owner/debts", team, (req, res) => {
  const people = db.prepare(`SELECT p.id,p.name,p.phone,${BALANCE} AS balance,MAX(m.at) AS last_at FROM debt_people p JOIN debt_moves m ON m.person_id=p.id
    WHERE p.place_id=? GROUP BY p.id ORDER BY balance DESC,last_at DESC`).all(req.session.placeId).map(p => ({ ...p, balance: round(p.balance) }));
  res.json({ total: round(people.reduce((n, p) => n + p.balance, 0)), people });
});
router.get("/owner/debts/:id", owner, wrap((req, res) => {
  const { id } = ownPerson(req.session.placeId, req.params.id);
  res.json(db.prepare("SELECT id,kind,amount,note,at FROM debt_moves WHERE person_id=? ORDER BY id DESC LIMIT 100").all(id));
}));
router.post("/owner/debts", owner, wrap((req, res) => {
  const amount = readAmount(req.body.amount);
  db.transaction(() => addDebt(req.session.placeId, { ...req.body, amount, kind: "manual", saleId: null }))();
  res.status(201).json({ success: true });
}));
router.post("/owner/debts/:id/pay", team, wrap((req, res) => {
  const amount = round(readAmount(req.body.amount));
  const left = db.transaction(() => {
    const person = ownPerson(req.session.placeId, req.params.id), balance = balanceOf(person.id);
    if (amount > balance) fail(409, `اللي عليه ${balance} جنيه بس.`);
    db.prepare("INSERT INTO debt_moves(place_id,person_id,kind,amount,note,at,paid_by,by_name) VALUES(?,?,'payment',?,?,?,?,?)").run(person.place_id, person.id, amount, clean(req.body.note).slice(0, 120), Date.now(), readPaid(req.body), nameOf(req));
    return round(balance - amount);
  })();
  res.status(201).json({ left });
}));
router.delete("/owner/debts/moves/:id", owner, wrap((req, res) => {
  db.transaction(() => removeMove(db.prepare("SELECT * FROM debt_moves WHERE id=? AND place_id=?").get(req.params.id, req.session.placeId) || fail(404, "العملية غير موجودة.")))();
  res.json({ success: true });
}));

module.exports = router;
