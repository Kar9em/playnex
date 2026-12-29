// Income, costs and profit of one place over whole business days (6 AM to 6 AM, Cairo time).
const db = require("./db");
const { itemsOf } = require("./stock");
const { MINUTE, DAY, addDays, businessDate, dayStart, weekday } = require("./time");

const money = n => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);
const hourOf = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" });

/** Adds rows up by key. Each entry of parts is a function giving that column's share of a row. */
function group(rows, key, parts) {
  const groups = new Map();
  for (const row of rows) {
    const name = key(row), entry = groups.get(name) || { name, ...Object.fromEntries(Object.keys(parts).map(k => [k, 0])) };
    for (const [column, part] of Object.entries(parts)) entry[column] += part(row);
    groups.set(name, entry);
  }
  return [...groups.values()].map(g => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, typeof v === "number" ? money(v) : v])));
}
const byLargest = column => (a, b) => b[column] - a[column];

function incomeSince(placeId, now, days) {
  const from = addDays(businessDate(now), 1 - days), start = dayStart(from);
  const sessions = db.prepare("SELECT COALESCE(SUM(total),0) AS total,COALESCE(SUM(items_amount),0) AS items,COUNT(*) AS count FROM play_sessions WHERE place_id=? AND ended_at>=?").get(placeId, start);
  const counter = db.prepare("SELECT COALESCE(SUM(price*qty),0) AS n FROM counter_sales WHERE place_id=? AND sold_at>=?").get(placeId, start).n;
  const other = db.prepare("SELECT COALESCE(SUM(amount),0) AS n FROM cash_entries WHERE place_id=? AND kind='income' AND on_date>=?").get(placeId, from).n;
  return { total: money(sessions.total + counter + other), items: money(sessions.items + counter), count: sessions.count };
}

function report(placeId, from, to) {
  const start = dayStart(from), end = dayStart(addDays(to, 1)), range = [placeId, start, end], dates = [placeId, from, to];
  const sessions = db.prepare(`SELECT s.*,r.console_type FROM play_sessions s LEFT JOIN rooms r ON r.id=s.room_id WHERE s.place_id=? AND s.ended_at>=? AND s.ended_at<?`).all(...range);
  const sold = [
    ...db.prepare("SELECT i.name,i.price,i.qty,i.unit_cost,s.ended_at AS at FROM session_items i JOIN play_sessions s ON s.id=i.session_id WHERE s.place_id=? AND s.ended_at>=? AND s.ended_at<?").all(...range),
    ...db.prepare("SELECT name,price,qty,unit_cost,sold_at AS at FROM counter_sales WHERE place_id=? AND sold_at>=? AND sold_at<?").all(...range)
  ];
  const losses = db.prepare("SELECT * FROM stock_moves WHERE place_id=? AND at>=? AND at<? AND kind IN ('count','waste','used')").all(...range);
  const entries = db.prepare("SELECT * FROM cash_entries WHERE place_id=? AND on_date>=? AND on_date<=?").all(...dates);
  const purchases = db.prepare("SELECT * FROM purchases WHERE place_id=? AND on_date>=? AND on_date<=?").all(...dates);
  const debts = db.prepare("SELECT kind,amount FROM debt_moves WHERE place_id=? AND at>=? AND at<?").all(...range);
  const owed = kinds => sum(debts.filter(m => kinds.includes(m.kind)), m => m.amount);
  const income = entries.filter(e => e.kind === "income"), expenses = entries.filter(e => e.kind === "expense");

  const lost = kind => -sum(losses.filter(m => m.kind === kind), m => m.qty * (m.unit_cost || 0));
  const total = {
    play: sum(sessions, s => s.time_amount), buffet: sum(sold, i => i.price * i.qty), other: sum(income, e => e.amount),
    // Prepaid: play time that a package or a free loyalty hour covered.
    prepaid: sum(sessions, s => s.package_value + s.gift), discounts: sum(sessions, s => s.time_amount + s.items_amount - s.total - s.package_value - s.gift),
    buffet_cost: sum(sold, i => (i.unit_cost || 0) * i.qty), materials: lost("used"), waste: lost("waste"), shortage: lost("count"),
    expenses: sum(expenses, e => e.amount), purchases: sum(purchases, p => p.total),
    debt_added: owed(["session", "sale"]), debt_paid: owed(["payment"])
  };
  total.revenue = total.play + total.buffet + total.other - total.discounts - total.prepaid;
  total.profit = total.revenue - total.buffet_cost - total.materials - total.waste - total.shortage - total.expenses;
  // Income that is still owed is not in the drawer yet. Debts typed by hand were never income here.
  total.cash = total.revenue - total.debt_added + total.debt_paid - total.expenses - total.purchases;

  const days = [];
  for (let date = from; date <= to; date = addDays(date, 1)) days.push({ date, start: dayStart(date), play: 0, buffet: 0, other: 0, discounts: 0, revenue: 0, expenses: 0, purchases: 0 });
  // A day is 23 or 25 hours when the clocks change, so the guess may be one off.
  const dayOf = at => { let i = Math.min(days.length - 1, Math.max(0, Math.floor((at - start) / DAY))); while (days[i + 1]?.start <= at) i++; while (i && days[i].start > at) i--; return days[i]; };
  const byDate = new Map(days.map(d => [d.date, d]));
  for (const s of sessions) { const d = dayOf(s.ended_at); d.play += s.time_amount; d.discounts += s.time_amount + s.items_amount - s.total; }
  for (const i of sold) dayOf(i.at).buffet += i.price * i.qty;
  for (const e of entries) byDate.get(e.on_date)[e.kind === "income" ? "other" : "expenses"] += e.amount;
  for (const p of purchases) byDate.get(p.on_date).purchases += p.total;

  const discount = s => s.time_amount + s.items_amount - s.total - s.package_value - s.gift - s.coupon_off;
  const counter = db.prepare("SELECT by_name,price*qty AS amount FROM counter_sales WHERE place_id=? AND sold_at>=? AND sold_at<?").all(...range), packs = db.prepare("SELECT by_name,price AS amount FROM package_sales WHERE place_id=? AND sold_at>=? AND sold_at<?").all(...range);
  const shifts = db.prepare("SELECT name AS by_name,closed_at-opened_at AS length,counted-expected AS difference FROM shifts WHERE place_id=? AND closed_at>=? AND closed_at<?").all(...range);
  const only = (kind, part) => row => row.kind === kind ? part(row) : 0, tag = (rows, kind) => rows.map(r => ({ ...r, kind }));
  const played = { count: () => 1, hours: s => (s.ended_at - s.started_at) / MINUTE / 60, amount: s => s.time_amount };
  // By the business day a session began in, so Friday's late night stays Friday's. The average is over the days of that name in the range.
  const byWeekday = new Map(group(sessions, s => weekday(businessDate(s.started_at)), played).map(g => [g.name, g]));
  const weekdays = [6, 0, 1, 2, 3, 4, 5].map(day => {
    const { count = 0, hours = 0, amount = 0 } = byWeekday.get(day) || {}, times = days.filter(d => weekday(d.date) === day).length;
    return { day, count, hours, amount, average: money(amount / Math.max(1, times)) };
  });
  const stock = itemsOf(placeId).filter(i => i.stock !== null);
  return {
    from, to,
    total: Object.fromEntries(Object.entries(total).map(([k, v]) => [k, money(v)])),
    sessions: sessions.length,
    // Without a recorded cost these sales look like pure profit.
    uncosted: new Set(sold.filter(i => i.unit_cost === null).map(i => i.name)).size,
    days: days.map(({ start: _start, ...d }) => ({ ...Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === "number" ? money(v) : v])), revenue: money(d.play + d.buffet + d.other - d.discounts) })),
    rooms: group(sessions, s => s.room_name, played).sort(byLargest("amount")),
    consoles: group(sessions, s => s.console_type || "", played).sort(byLargest("amount")),
    hours: group(sessions, s => hourOf.format(s.started_at), played).sort((a, b) => a.name.localeCompare(b.name)),
    // Who closed each session, sold and held the drawer. An empty name is the owner.
    team: group([...tag(sessions, "session"), ...tag(counter, "sale"), ...tag(packs, "package"), ...tag(shifts, "shift")], r => r.by_name || "", {
      sessions: only("session", () => 1), collected: only("session", s => s.total), sales: r => ["sale", "package"].includes(r.kind) ? r.amount : 0, discounts: only("session", discount), debt: only("session", s => s.debt),
      shifts: only("shift", () => 1), hours: only("shift", s => s.length / 3600000), difference: only("shift", s => s.difference)
    }).sort(byLargest("sessions")),
    weekdays,
    items: group(sold, i => i.name, { qty: i => i.qty, amount: i => i.price * i.qty, cost: i => (i.unit_cost || 0) * i.qty, profit: i => (i.price - (i.unit_cost || 0)) * i.qty, uncosted: i => i.unit_cost === null ? 1 : 0 }).sort(byLargest("amount")),
    expenses: group(expenses, e => e.category, { count: () => 1, amount: e => e.amount }).sort(byLargest("amount")),
    income: group(income, e => e.category, { count: () => 1, amount: e => e.amount }).sort(byLargest("amount")),
    purchases: group(purchases, p => p.item_name, { qty: p => p.qty, amount: p => p.total }).sort(byLargest("amount")),
    suppliers: group(purchases, p => p.supplier, { count: () => 1, amount: p => p.total }).sort(byLargest("amount")),
    ledger: [...entries.map(e => ({ date: e.on_date, type: e.kind === "income" ? "إيراد" : "مصروف", name: e.category, qty: "", amount: e.amount, note: e.note })),
      ...purchases.map(p => ({ date: p.on_date, type: "شراء", name: p.item_name, qty: p.qty, amount: p.total, note: p.supplier }))].sort((a, b) => a.date.localeCompare(b.date)),
    stock: stock.map(i => ({ ...i, value: money(Math.max(0, i.stock) * (i.cost || 0)) })),
    stock_value: money(sum(stock, i => Math.max(0, i.stock) * (i.cost || 0)))
  };
}

module.exports = { report, incomeSince };
