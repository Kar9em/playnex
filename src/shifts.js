// One cash drawer per place, answered for by whoever opened the shift. Sessions, sales and debt payments count by their time;
// expenses, purchases and other income count when they were marked as taken from (or put in) the drawer.
const db = require("./db");
const { fail } = require("./util");

const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
const openShift = placeId => db.prepare("SELECT * FROM shifts WHERE place_id=? AND closed_at IS NULL").get(placeId);

/** Who is doing this, as it is written on a session, a sale or a shift. Empty for the owner. */
const nameOf = req => req.session.staffId ? db.prepare("SELECT name FROM staff WHERE id=?").get(req.session.staffId)?.name || "" : "";
const readPaid = body => ["cash", "transfer"].includes(body.paid_by || "cash") ? body.paid_by || "cash" : fail(400, "اختار طريقة الدفع.");
/** The open shift an entry belongs to, when the form says the money went through the drawer. */
const drawerShift = req => req.body.drawer ? (openShift(req.session.placeId) || fail(409, "مفيش وردية مفتوحة.")).id : null;

function summarize(shift, until = Date.now()) {
  const range = { place: shift.place_id, from: shift.opened_at, to: shift.closed_at ?? until, id: shift.id };
  const paid = (table, total, when) => db.prepare(`SELECT COUNT(*) AS count,COALESCE(SUM(${total}),0) AS total,COALESCE(SUM(debt),0) AS debt,
    COALESCE(SUM(CASE WHEN paid_by='cash' THEN ${total}-debt END),0) AS cash,COALESCE(SUM(CASE WHEN paid_by='transfer' THEN ${total}-debt END),0) AS transfer
    FROM ${table} WHERE place_id=@place AND ${when}>=@from AND ${when}<=@to`).get(range);
  const one = sql => db.prepare(sql).get(range).n;
  const sessions = paid("play_sessions", "total", "ended_at"), sales = paid("counter_sales", "price*qty", "sold_at");
  const settled = kind => one(`SELECT COALESCE(SUM(amount),0) AS n FROM debt_moves WHERE place_id=@place AND kind='payment' AND paid_by='${kind}' AND at>=@from AND at<=@to`);
  const entries = kind => one(`SELECT COALESCE(SUM(amount),0) AS n FROM cash_entries WHERE shift_id=@id AND kind='${kind}'`);
  const s = {
    opening: shift.opening, sessions: sessions.count, sessions_cash: sessions.cash, sales_cash: sales.cash, debts_cash: settled("cash"),
    transfer: one("SELECT COALESCE(SUM(price),0) AS n FROM package_sales WHERE place_id=@place AND paid_by='transfer' AND sold_at>=@from AND sold_at<=@to") + sessions.transfer + sales.transfer + settled("transfer"), debt: sessions.debt + sales.debt,
    discounts: one("SELECT COALESCE(SUM(time_amount+items_amount-total-gift-package_value-coupon_off),0) AS n FROM play_sessions WHERE place_id=@place AND ended_at>=@from AND ended_at<=@to"),
    income: entries("income"), expenses: entries("expense"), purchases: one("SELECT COALESCE(SUM(total),0) AS n FROM purchases WHERE shift_id=@id"),
    moved: one("SELECT COALESCE(SUM(amount),0) AS n FROM drawer_moves WHERE shift_id=@id")
  };
  s.expected = s.opening + s.sessions_cash + s.sales_cash + s.debts_cash + s.income - s.expenses - s.purchases + s.moved;
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, round(v)]));
}

module.exports = { round, openShift, nameOf, readPaid, drawerShift, summarize };
