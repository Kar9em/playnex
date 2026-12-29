// Packages, coupons and what came after them. A file of its own, since one address may register only ten places an hour.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { db, time, client, ok, customer, place, running, wind, HOUR } = require("./site");

test("packages are paid once and used up, coupons keep their limits, and the reports still add up", async () => {
  const shop = await place("deals"), staff = client(), room = ok(await shop("POST", "/api/rooms", { name: "1", hourly_price: 60 }), 201), phone = "01077777777", today = time.businessDate();
  ok(await shop("POST", "/api/owner/staff", { name: "سارة", username: "deals.staff", password: "password-1" }), 201);
  ok(await staff("POST", "/api/login", { username: "deals.staff", password: "password-1" }));
  for (const bad of [{ name: "" }, { price: "" }, { hours: "", days: "" }, { days: 1.5 }]) assert.equal((await shop("POST", "/api/owner/packages", { name: "x", price: 1, hours: 1, ...bad })).status, 400);
  ok(await shop("POST", "/api/owner/packages", { name: "3 ساعات", price: 150, hours: 3 }), 201);
  ok(await shop("POST", "/api/owner/packages", { name: "شهري", price: 900, days: 30 }), 201);
  assert.equal((await staff("POST", "/api/owner/packages", { name: "x", price: 1, hours: 1 })).status, 403);
  const [three, monthly] = ok(await client()("GET", `/api/places/${shop.id}`)).packages;
  assert.deepEqual([three.hours, three.days, monthly.hours, monthly.days], [3, null, null, 30]);

  ok(await staff("POST", "/api/owner/shift/open", { opening: 0 }), 201);
  assert.equal((await staff("POST", "/api/owner/package-sales", { package_id: three.id })).status, 400, "whose?");
  ok(await staff("POST", "/api/owner/package-sales", { package_id: three.id, phone: "+201077777777", name: "علي" }), 201);
  ok(await staff("POST", "/api/owner/package-sales", { package_id: monthly.id, phone: "01088888888", paid_by: "transfer" }), 201);
  const shift = async () => ok(await shop("GET", "/api/owner/shift")).open.summary;
  assert.deepEqual([(await shift()).expected, (await shift()).transfer], [150, 900]);

  const start = async hours => { ok(await staff("POST", `/api/rooms/${room.id}/session`, {}), 201); const { id } = await running(shop, room.id); wind(id, hours * HOUR - 5000); return `/api/sessions/${id}`; };
  let url = await start(2);
  const quote = async body => ok(await staff("POST", `${url}/quote`, body));
  const [mine] = (await quote({ guest_phone: phone })).offers.packages;
  assert.deepEqual([mine.left, mine.value], [180, 120]);
  assert.equal((await staff("POST", `${url}/quote`, { guest_phone: "01099999999", package: mine.id })).status, 409, "someone else's package");
  assert.deepEqual([(await quote({ guest_phone: phone, package: mine.id })).total, ok(await staff("POST", `${url}/end`, { guest_phone: phone, package: mine.id })).total], [0, 0]);
  url = await start(2);
  assert.equal(ok(await staff("POST", `${url}/end`, { guest_phone: phone, package: mine.id })).total, 60, "one hour was left");
  url = await start(1);
  assert.deepEqual((await quote({ guest_phone: phone })).offers.packages, []);
  const [unlimited] = (await quote({ guest_phone: "01088888888" })).offers.packages;
  assert.deepEqual([unlimited.left, unlimited.value], [null, 60]);
  ok(await staff("POST", `${url}/end`, { guest_phone: "01088888888", package: unlimited.id }));
  const t = ok(await shop("GET", `/api/owner/reports?from=${today}&to=${today}`)).total;
  assert.deepEqual([t.play, t.other, t.prepaid, t.discounts, t.revenue, ok(await shop("GET", "/api/owner/board")).today.total], [300, 1050, 240, 0, 1110, 1110]);
  assert.deepEqual([(await shift()).expected, (await shift()).discounts], [210, 0]);
  const { sold } = ok(await shop("GET", "/api/owner/perks")), [entry] = ok(await shop("GET", "/api/owner/entries")).income;
  assert.equal((await shop("DELETE", `/api/owner/package-sales/${sold[0].id}`)).status, 409, "already played on");
  assert.equal((await shop("DELETE", `/api/owner/entries/${entry.id}`)).status, 409);

  const coupon = body => shop("POST", "/api/owner/coupons", { code: "eid 25", kind: "percent", value: 25, max_uses: 2, once: true, ...body });
  for (const bad of [{ code: "a" }, { code: "a<b>c" }, { value: 101 }, { until: "2020-01-01" }, { max_uses: 1.5 }]) assert.equal((await coupon(bad)).status, 400);
  ok(await coupon({}), 201);
  assert.equal((await coupon({ code: "EID25" })).status, 409);
  const guest = await customer("coupon@example.com"), { days } = ok(await guest("GET", `/api/places/${shop.id}/availability`)), date = days[2].date;
  const { slots } = ok(await guest("GET", `/api/places/${shop.id}/availability?room=${room.id}&date=${date}&hours=1`)), book = (i, more) => guest("POST", "/api/customer/bookings", { placeId: shop.id, room: room.id, date, hours: 1, start: slots[i].start, name: "منى", phone: "01066600000", ...more });
  assert.equal((await book(0, { coupon: "nope" })).status, 404);
  assert.equal(ok(await book(0, { coupon: "Eid25" }), 201).price, 45);
  assert.equal((await book(3, { coupon: "EID25" })).status, 409, "once for a number");
  const [booking] = ok(await shop("GET", "/api/owner/board")).bookings;
  ok(await shop("POST", `/api/owner/bookings/${booking.id}/confirm`)); ok(await shop("POST", `/api/owner/bookings/${booking.id}/start`));
  const live = await running(shop, room.id);
  assert.equal(live.coupon, "EID25");
  wind(live.id, HOUR - 5000); url = `/api/sessions/${live.id}`;
  assert.equal(ok(await staff("POST", `${url}/end`, { guest_phone: "01066600000", coupon: "EID25" })).total, 45, "the booking keeps its promise");
  const uses = async () => ok(await shop("GET", "/api/owner/perks")).coupons.map(c => [c.uses, c.given]);
  assert.deepEqual(await uses(), [[1, 15]]);
  url = await start(1);
  assert.equal((await staff("POST", `${url}/quote`, { coupon: "EID25" })).status, 400, "needs the number");
  assert.equal((await staff("POST", `${url}/quote`, { coupon: "EID25", guest_phone: "01066600000" })).status, 409);
  assert.equal(ok(await staff("POST", `${url}/end`, { coupon: "EID25", guest_phone: phone })).total, 45);
  url = await start(1);
  assert.equal((await staff("POST", `${url}/quote`, { coupon: "EID25", guest_phone: "01012121212" })).status, 409, "used up");
});
