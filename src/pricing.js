// Prices that follow the clock: a rule raises or lowers every room's price by a percentage on some days between two times (Cairo).
// Rules of one place never overlap, so at any moment at most one applies.
const db = require("./db");
const { MINUTE, cairoDate, cairoToEpoch, addDays, weekday } = require("./time");

const HOUR = 60 * MINUTE, WEEK = 7 * 1440;
const rulesOf = placeId => db.prepare("SELECT id,name,days,from_minute,to_minute,percent FROM price_rules WHERE place_id=? ORDER BY id").all(placeId ?? 0).map(r => ({ ...r, days: r.days.split(",").map(Number) }));
const lengthOf = r => (r.to_minute > r.from_minute ? r.to_minute : r.to_minute + 1440) - r.from_minute;
const priced = (base, percent) => Math.round(base * (100 + percent) / 100);

/** Whether two rules ever apply at the same time of the week. */
function overlap(a, b) {
  const starts = r => r.days.map(day => day * 1440 + r.from_minute);
  return starts(a).some(x => starts(b).some(y => { const gap = ((y - x) % WEEK + WEEK) % WEEK; return gap < lengthOf(a) || WEEK - gap < lengthOf(b); }));
}

/** The hourly price from one moment to another, as the points where it changes. The first is at the beginning. */
function rates(rules, base, from, to) {
  const windows = [];
  if (rules.length) for (let date = addDays(cairoDate(from), -1); date <= cairoDate(to); date = addDays(date, 1)) {
    for (const r of rules) if (r.days.includes(weekday(date))) windows.push({ start: cairoToEpoch(date, r.from_minute), end: cairoToEpoch(date, r.from_minute + lengthOf(r)), rule: r });
  }
  const list = [];
  let at = from;
  for (const w of windows.filter(w => w.end > from && w.start < to).sort((a, b) => a.start - b.start)) {
    if (w.start > at) list.push({ at, price: base, name: "" });
    at = Math.max(at, w.start);
    list.push({ at, price: priced(base, w.rule.percent), name: w.rule.name });
    at = w.end;
  }
  if (at < to || !list.length) list.push({ at, price: base, name: "" });
  return list;
}
const charge = (rules, base, from, to) => rates(rules, base, from, to).reduce((sum, r, i, all) => sum + (Math.min(to, all[i + 1]?.at ?? to) - r.at) / HOUR * r.price, 0);

module.exports = { rulesOf, overlap, rates, charge };
