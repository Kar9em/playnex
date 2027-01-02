const test = require("node:test");
const assert = require("node:assert/strict");
const { client, ok, db, place, customer, time } = require("./site");
const { watch } = require("../src/waitlist");

test("a holiday and a period with other hours change what can be booked, and the usual hours come back", async () => {
  const shop = await place("holiday"), other = await place("holiday2"), guest = await customer("holiday@example.com"), visitor = client();
  const room = ok(await shop("POST", "/api/rooms", { name: "1", hourly_price: 60 }), 201);
  const url = `/api/places/${shop.id}`, { days } = ok(await visitor("GET", `${url}/availability`)), at = i => days[i].date;
  const free = async date => ok(await visitor("GET", `${url}/availability?room=${room.id}&date=${date}&hours=1`)).slots;
  const pick = (await free(at(3)))[20];
  const booked = ok(await guest("POST", "/api/customer/bookings", { placeId: shop.id, room: room.id, date: at(3), hours: 1, start: pick.start, name: "منى", phone: "01022223333" }), 201);
  assert.ok(booked);

  const eid = { from: at(3), to: "", state: "closed", label: "العيد" };
  for (const bad of [{ from: "" }, { from: "2020-01-01" }, { to: at(2) }, { to: time.addDays(at(3), 60) }, { state: "" }, { state: "hours" }, { state: "hours", open_time: "20:00", close_time: "25:00" }]) assert.equal((await shop("POST", "/api/owner/special-days", { ...eid, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await visitor("POST", "/api/owner/special-days", eid)).status, 401);
  const staff = client();
  ok(await shop("POST", "/api/owner/staff", { name: "سارة", username: "holiday.staff", password: "password-1" }), 201);
  ok(await staff("POST", "/api/login", { username: "holiday.staff", password: "password-1" }));
  assert.ok((await staff("POST", "/api/owner/special-days", eid)).status >= 400, "only the owner sets the hours");

  ok(await shop("POST", "/api/owner/special-days", eid), 201);
  assert.equal((await shop("POST", "/api/owner/special-days", eid)).status, 409, "the same day twice");
  assert.deepEqual(ok(await visitor("GET", `${url}/availability`)).days.filter(d => !d.open).map(d => d.date), [at(3)]);
  assert.deepEqual(await free(at(3)), []);
  assert.ok(!ok(await shop("GET", "/api/owner/slots")).days.includes(at(3)), "nor by phone");
  assert.deepEqual(ok(await visitor("GET", url)).special_days, [{ from: at(3), to: at(3), open: null, close: null, label: "العيد" }]);
  // The booking made before stays, and the owner is told about it.
  assert.deepEqual(ok(await shop("GET", "/api/me")).outside.map(b => [b.customer_name, b.start_at]), [["منى", pick.start]]);
  assert.equal(ok(await visitor("GET", url)).outside, undefined, "visitors never see it");

  // Someone waiting for that time isn't told it is free while the place is closed.
  db.prepare("INSERT INTO waitlist(customer_id,place_id,room_id,start_at,end_at,created_at) SELECT id,?,?,?,?,0 FROM customers WHERE contact='holiday@example.com'").run(shop.id, room.id, pick.start, pick.start + 3600000);
  db.prepare("UPDATE bookings SET status='cancelled' WHERE place_id=?").run(shop.id);
  const told = () => db.prepare("SELECT notified_at FROM waitlist WHERE place_id=?").get(shop.id).notified_at;
  watch();
  assert.equal(told(), null);

  // Ramadan nights run past midnight. The weekly day off stays in a period, and a single date opens it.
  const off = time.weekday(at(6));
  db.prepare("UPDATE places SET closed_days=? WHERE id=?").run(String(off), shop.id);
  ok(await shop("POST", "/api/owner/special-days", { from: at(5), to: at(7), state: "hours", open_time: "20:00", close_time: "02:00", label: "رمضان" }), 201);
  const night = await free(at(5));
  assert.equal(night[0].start, time.cairoToEpoch(at(5), 20 * 60));
  assert.equal(night.at(-1).start, time.cairoToEpoch(at(5), 25 * 60));
  assert.deepEqual(await free(at(6)), []);
  assert.ok(time.isOpenFor(db.prepare("SELECT * FROM places WHERE id=?").get(shop.id), night.at(-1).start, night.at(-1).start + 3600000));
  ok(await shop("DELETE", `/api/owner/special-days/${at(5)}`));
  ok(await shop("POST", "/api/owner/special-days", { from: at(6), state: "hours", open_time: "10:00", close_time: "12:00" }), 201);
  assert.equal((await free(at(6))).length, 3);

  // Saving the place's details keeps them, and removing one brings the usual hours back.
  const me = ok(await shop("GET", "/api/me"));
  ok(await shop("PUT", "/api/place", { name: me.name, phone: me.phone, open_time: "00:00", close_time: "00:00", closed_days: [], booking_enabled: true }));
  assert.equal(ok(await shop("GET", "/api/me")).special_days.length, 2);
  assert.equal((await other("DELETE", `/api/owner/special-days/${at(3)}`)).status, 404, "another place's");
  ok(await shop("DELETE", `/api/owner/special-days/${at(3)}`));
  assert.ok((await free(at(3))).length > 20);
  watch();
  assert.ok(told(), "now it is free");

  // Today closed means closed now.
  assert.equal(ok(await visitor("GET", url)).open_now, true);
  for (const from of new Set([at(0), time.businessDate()])) ok(await shop("POST", "/api/owner/special-days", { from, state: "closed" }), 201);
  assert.equal(ok(await visitor("GET", url)).open_now, false);

  db.prepare("UPDATE places SET open_minute=NULL,close_minute=NULL WHERE id=?").run(other.id);
  assert.equal((await other("POST", "/api/owner/special-days", eid)).status, 409, "no opening hours yet");
});
