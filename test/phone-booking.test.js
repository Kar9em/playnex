const test = require("node:test");
const assert = require("node:assert/strict");
const { client, ok, db, place, customer, running } = require("./site");

test("a booking taken by phone closes the time on the site, and no account sees it", async () => {
  const shop = await place("calls"), other = await place("calls2"), staff = client(), guest = await customer("calls@example.com");
  const room = ok(await shop("POST", "/api/rooms", { name: "1", hourly_price: 60, multi_price: 90 }), 201);
  const { days } = ok(await shop("GET", "/api/owner/slots")), date = days[2], query = `room=${room.id}&date=${date}&hours=2`;
  const free = ok(await shop("GET", `/api/owner/slots?${query}`)).slots, pick = free[10];
  const call = { room: room.id, date, hours: 2, start: pick.start, mode: "multi", name: "علي حسن", phone: "01011113333", note: "عيد ميلاد" };

  for (const bad of [{ name: "" }, { phone: "12" }, { start: pick.start + 60000 }, { start: "" }, { date: "2020-01-01" }]) assert.equal((await shop("POST", "/api/owner/bookings", { ...call, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await client()("POST", "/api/owner/bookings", call)).status, 401);
  assert.equal((await guest("POST", "/api/owner/bookings", call)).status, 401);
  assert.equal((await other("POST", "/api/owner/bookings", call)).status, 404, "another place's room");
  assert.equal((await other("GET", `/api/owner/slots?${query}`)).status, 404);

  const made = ok(await shop("POST", "/api/owner/bookings", call), 201);
  assert.equal(made.price, 180);
  const [row] = ok(await shop("GET", "/api/owner/board")).bookings;
  assert.deepEqual([row.id, row.status, row.customer_name, row.mode, row.note, row.by_place], [made.id, "confirmed", "علي حسن", "multi", "عيد ميلاد", 1]);
  const online = { placeId: shop.id, room: room.id, date, hours: 1, start: pick.start, name: "منى", phone: "01022223333" };
  assert.equal((await guest("POST", "/api/customer/bookings", online)).status, 409, "the time is taken on the site");
  assert.equal((await shop("POST", "/api/owner/bookings", call)).status, 409, "and for the next caller");
  assert.deepEqual(ok(await guest("GET", "/api/customer/bookings")), []);

  // Staff take calls too, past the three bookings that one customer may have, and with booking from the site turned off.
  ok(await shop("POST", "/api/owner/staff", { name: "سارة", username: "calls.staff", password: "password-1" }), 201);
  ok(await staff("POST", "/api/login", { username: "calls.staff", password: "password-1" }));
  db.prepare("UPDATE places SET booking_enabled=0 WHERE id=?").run(shop.id);
  for (const at of [14, 18, 22]) ok(await staff("POST", "/api/owner/bookings", { ...call, start: free[at].start, mode: "single" }), 201);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM customers WHERE contact='phone-bookings'").get().n, 1);
  assert.equal((await client()("POST", "/api/customer/request-code", { contact: "phone-bookings" })).status, 400, "nobody signs in to the shared account");

  // Cancelling opens the time again.
  ok(await shop("POST", `/api/owner/bookings/${made.id}/cancel`));
  assert.ok(ok(await shop("GET", `/api/owner/slots?${query}`)).slots.find(s => s.start === pick.start).free);

  // The guest's loyalty hours stay on the number, never on the shared account.
  db.prepare("UPDATE places SET loyalty_hours=5 WHERE id=?").run(shop.id);
  const next = ok(await shop("GET", "/api/owner/board")).bookings[0];
  ok(await shop("POST", `/api/owner/bookings/${next.id}/start`));
  const { id } = await running(shop, room.id);
  ok(await shop("POST", `/api/sessions/${id}/end`, { guest_phone: call.phone }));
  assert.equal(db.prepare("SELECT customer_id FROM loyalty_members WHERE place_id=?").get(shop.id).customer_id, null);
  assert.deepEqual(ok(await shop("GET", "/api/owner/guests")).map(g => [g.phone, g.name, g.visits]), [[call.phone, "علي حسن", 1]]);

  db.prepare("UPDATE places SET open_minute=NULL,close_minute=NULL WHERE id=?").run(other.id);
  assert.equal((await other("GET", "/api/owner/slots")).status, 409, "no opening hours yet");
});
