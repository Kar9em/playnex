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

const specialDays = place => JSON.parse(place.special_days || "[]");

/** The opening window that starts on the given date, or null when the place is closed that day. */
function openWindow(place, date) {
  if (place.open_minute === null || place.close_minute === null) return null;
  const special = specialDays(place).find(d => d.from <= date && date <= d.to);
  if (special && special.open === null) return null;
  // Over a longer period the weekly day off stays; a single date was picked on purpose, so it opens.
  if (special?.from !== date || special.to !== date) {
    if (String(place.closed_days || "").split(",").filter(Boolean).includes(String(weekday(date)))) return null;
  }
  const { open, close: shut } = special || { open: place.open_minute, close: place.close_minute };
  const close = shut <= open ? shut + 1440 : shut;
  return { from: open, to: close, start: cairoToEpoch(date, open), end: cairoToEpoch(date, close) };
}

/** Whether the place is open for all of this time. After midnight it can belong to the day before. */
const isOpenFor = (place, start, end) => [addDays(cairoDate(start), -1), cairoDate(start)].some(date => {
  const w = openWindow(place, date);
  return w && start >= w.start && end <= w.end;
});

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

module.exports = { MINUTE, DAY, cairoToEpoch, cairoDate, addDays, weekday, isDate, specialDays, openWindow, isOpenFor, currentBusinessDate, businessDayStart, businessDate, dayStart };
