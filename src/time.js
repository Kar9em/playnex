// Opening hours and bookings are in Cairo time, whatever the server's own time zone is.
const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;
const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Africa/Cairo", hourCycle: "h23",
  year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric"
});

function cairoOffset(ms) {
  const p = Object.fromEntries(formatter.formatToParts(ms).map(x => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** date is YYYY-MM-DD; minutes may pass 1440 for hours after midnight. */
function cairoToEpoch(date, minutes) {
  const wall = Date.parse(date + "T00:00:00Z") + minutes * MINUTE;
  return wall - cairoOffset(wall - cairoOffset(wall));
}

const cairoDate = ms => new Date(ms + cairoOffset(ms)).toISOString().slice(0, 10);
const addDays = (date, days) => new Date(Date.parse(date + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);
const weekday = date => new Date(date + "T00:00:00Z").getUTCDay();
const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z")) &&
  new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;

/** The opening window that starts on the given date, or null when the place is closed that day. */
function openWindow(place, date) {
  if (place.open_minute === null || place.close_minute === null) return null;
  if (String(place.closed_days || "").split(",").filter(Boolean).includes(String(weekday(date)))) return null;
  const close = place.close_minute <= place.open_minute ? place.close_minute + 1440 : place.close_minute;
  return { from: place.open_minute, to: close, start: cairoToEpoch(date, place.open_minute), end: cairoToEpoch(date, close) };
}

/** The date whose opening window covers now. After midnight that can still be yesterday. */
function currentBusinessDate(place, now = Date.now()) {
  const today = cairoDate(now);
  return [addDays(today, -1), today].find(date => {
    const w = openWindow(place, date);
    return w && now >= w.start && now < w.end;
  }) || null;
}

/** Daily totals roll over at 6 AM, so a night shift stays in one day. */
function businessDayStart(now = Date.now()) {
  const today = cairoDate(now);
  const start = cairoToEpoch(today, 360);
  return now >= start ? start : cairoToEpoch(addDays(today, -1), 360);
}

/** The business day a moment belongs to, and when a business day starts. */
const businessDate = (now = Date.now()) => cairoDate(businessDayStart(now));
const dayStart = date => cairoToEpoch(date, 360);

module.exports = { MINUTE, DAY, cairoToEpoch, cairoDate, addDays, weekday, isDate, openWindow, currentBusinessDate, businessDayStart, businessDate, dayStart };
