// The later features, each on its own place: staff and shifts, prices by the clock, loyalty and what follows.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { db, time, client, ok, customer } = require("./site");

let phones = 1000;
/** A registered place, approved and open all day. The call it returns also has .id. */
async function place(username, extra = {}) {
  const call = client(), phone = `0120000${++phones}`;
  const { id } = ok(await call("POST", "/api/owner/register", { name: username, type: "playstation", username, email: `${username}@example.com`, phone, password: "password-1" }), 201);
  ok(await call("PUT", "/api/place", { name: username, phone, open_time: "00:00", close_time: "00:00", closed_days: [], booking_enabled: true, ...extra }));
  db.prepare("INSERT INTO business_applications(place_id,business_email,phone,address,status) VALUES(?,'','','','approved')").run(id);
  return Object.assign(call, { id });
}
const near = (n, want, by = 2) => assert.ok(Math.abs(n - want) <= by, `${n} is not about ${want}`);
const HOUR = 3600000;
const running = async (call, roomId) => ok(await call("GET", "/api/owner/board")).rooms.find(r => r.id === roomId).session;
const wind = (id, ms) => db.prepare("UPDATE play_sessions SET started_at=started_at-@ms,rate_since=rate_since-@ms WHERE id=@id").run({ ms, id });

test("staff work the floor without seeing profit, and a shift says what is missing from the drawer", async () => {
  const shop = client(), sara = client(), omar = client(), today = time.businessDate();
  ok(await shop("POST", "/api/owner/register", { name: "Team", type: "cafe", username: "team", email: "team@example.com", phone: "01000000041", password: "password-t" }), 201);
  const neighbour = await place("neighbour");
  const hire = body => shop("POST", "/api/owner/staff", { name: "سارة", username: "Sara.t", password: "password-1", ...body });
  for (const [bad, status] of [[{ username: "0100000" }, 400], [{ password: "short" }, 400], [{ username: "team" }, 409], [{ username: "neighbour" }, 409]]) assert.equal((await hire(bad)).status, status);
  ok(await hire({}), 201);
  ok(await hire({ name: "عمر", username: "omar.t" }), 201);
  assert.equal((await hire({})).status, 409);
  assert.equal((await client()("POST", "/api/owner/register", { name: "Copy", type: "cafe", username: "sara.t", email: "copy2@example.com", phone: "01000000042", password: "password-9" })).status, 409, "a staff name can't be taken over");
  const table = ok(await shop("POST", "/api/rooms", { name: "ترابيزة", hourly_price: 60 }), 201);
  ok(await shop("POST", "/api/owner/menu", { name: "شاي", price: 10, cost: 3 }), 201);

  const me = ok(await sara("POST", "/api/login", { username: "SARA.T", password: "password-1" }));
  ok(await omar("POST", "/api/login", { username: "omar.t", password: "password-1" }));
  assert.deepEqual([me.staff.name, me.email, me.username, me.password_hash], ["سارة", undefined, undefined, undefined]);
  const board = ok(await sara("GET", "/api/owner/board"));
  assert.deepEqual([board.today, board.week, board.shift, ok(await sara("GET", "/api/owner/menu"))[0].cost], [undefined, undefined, null, undefined]);
  for (const [method, url] of [["GET", `/api/owner/reports?from=${today}&to=${today}`], ["GET", "/api/owner/entries"], ["GET", "/api/owner/sales"], ["GET", "/api/owner/history"], ["GET", "/api/owner/export.csv"], ["GET", "/api/owner/staff"], ["POST", "/api/owner/staff"], ["PUT", "/api/place"],
    ["POST", "/api/rooms"], ["DELETE", `/api/rooms/${table.id}`], ["POST", "/api/owner/menu"], ["POST", "/api/owner/purchases"], ["POST", "/api/owner/shift/move"], ["PUT", "/api/owner/offer"], ["POST", "/api/business/request-email-code"], ["DELETE", "/api/owner/sales/1"]]) assert.equal((await sara(method, url, method === "GET" ? undefined : {})).status, 403, url);
  ok(await sara("PUT", `/api/rooms/${table.id}`, { hourly_price: 1, status: "occupied" }));
  assert.deepEqual(ok(await shop("GET", "/api/me")).rooms.map(r => [r.hourly_price, r.status]), [[60, "occupied"]], "marks it busy, can't reprice it");

  assert.equal((await sara("POST", "/api/owner/entries", { kind: "expense", category: "أخرى", amount: 5 })).status, 403, "no shift yet");
  ok(await sara("POST", "/api/owner/shift/open", { opening: 200 }), 201);
  assert.equal((await omar("POST", "/api/owner/shift/open", { opening: 0 })).status, 409);
  await new Promise(done => setTimeout(done, 5));
  const play = async body => {
    ok(await sara("POST", `/api/rooms/${table.id}/session`, {}), 201);
    const { id } = ok(await sara("GET", "/api/owner/board")).rooms[0].session;
    return ok(await sara("POST", `/api/sessions/${id}/end`, body));
  };
  await play({ total: 100, on_debt: true, debt: 30, debt_name: "علي" });
  await play({ total: 50, paid_by: "transfer" });
  ok(await sara("POST", "/api/owner/sales", { name: "شاي", price: 10, qty: 2 }), 201);
  assert.equal((await sara("POST", "/api/owner/sales", { name: "شاي", price: 10, qty: 2, paid_by: "gold" })).status, 400);
  const [ali] = ok(await sara("GET", "/api/owner/debts")).people;
  ok(await sara("POST", `/api/owner/debts/${ali.id}/pay`, { amount: 10 }), 201);
  assert.equal((await sara("POST", "/api/owner/entries", { kind: "income", category: "أخرى", amount: 5 })).status, 403);
  ok(await sara("POST", "/api/owner/entries", { kind: "expense", category: "نظافة", amount: 15 }), 201);
  ok(await shop("POST", "/api/owner/entries", { kind: "expense", category: "إيجار", amount: 1000 }), 201);
  ok(await shop("POST", "/api/owner/entries", { kind: "expense", category: "أخرى", amount: 5, drawer: true }), 201);
  ok(await shop("POST", "/api/owner/shift/move", { way: "out", amount: 50 }), 201);
  // 200 + 70 + 20 + 10 - 15 - 5 - 50
  const seen = ok(await shop("GET", "/api/owner/shift")).open.summary;
  assert.deepEqual([seen.expected, seen.sessions_cash, seen.transfer, seen.debt, seen.expenses, seen.moved], [230, 70, 50, 30, 20, -50]);
  assert.equal(ok(await sara("GET", "/api/owner/shift")).open.summary, null, "staff count without knowing the answer");
  assert.equal((await omar("POST", "/api/owner/shift/close", { counted: 1 })).status, 403);
  assert.deepEqual(ok(await sara("POST", "/api/owner/shift/close", { counted: 220 })), { expected: 230, counted: 220, difference: -10 });
  assert.equal((await sara("POST", "/api/owner/shift/close", { counted: 220 })).status, 409);
  const [closed] = ok(await shop("GET", "/api/owner/shift")).closed;
  assert.deepEqual([closed.name, closed.difference, closed.summary.expected], ["سارة", -10, 230]);
  assert.equal(ok(await omar("GET", "/api/owner/shift")).closed.length, 0, "not someone else's shifts");
  assert.equal(ok(await shop("GET", "/api/owner/history")).sessions[0].by_name, "سارة");

  // The site's own sign-ins: a staff session never turns into the owner's, and ends with the account.
  ok(await sara("POST", "/api/admin/login", { email: "admin@example.com", password: "admin-test-pass" }));
  assert.equal((await sara("GET", "/api/owner/staff")).status, 403, "still staff beside the admin page");
  const [first, second] = ok(await shop("GET", "/api/owner/staff"));
  ok(await shop("PUT", `/api/owner/staff/${second.id}`, { name: "عمر", username: "omar.t", password: "password-2" }));
  assert.equal((await omar("GET", "/api/me")).status, 401);
  assert.equal((await neighbour("DELETE", `/api/owner/staff/${first.id}`)).status, 404, "another place's staff");
  ok(await shop("DELETE", `/api/owner/staff/${first.id}`));
  assert.equal((await sara("GET", "/api/me")).status, 401);
});

test("prices follow the clock, in the running bill and in bookings", async () => {
  const { rates, charge, overlap } = require("../src/pricing"), at = (date, h) => time.cairoToEpoch(date, h * 60);
  const morning = { name: "صبح", days: [0, 1, 2, 3, 4, 5, 6], from_minute: 600, to_minute: 960, percent: -25 }, weekend = { name: "ويك إند", days: [4, 5], from_minute: 1080, to_minute: 120, percent: 50 };
  // Friday 2026-01-09. 15:00 to 19:00 is an hour at 30, two at 40, and one at 60.
  assert.equal(charge([morning, weekend], 40, at("2026-01-09", 15), at("2026-01-09", 19)), 170);
  assert.deepEqual(rates([weekend], 40, at("2026-01-10", 1), at("2026-01-10", 4)).map(r => r.price), [60, 40], "Friday night runs into Saturday");
  assert.equal(charge([], 40, 0, 1.5 * HOUR), 60);
  assert.deepEqual([overlap(morning, weekend), overlap(weekend, { days: [6], from_minute: 60, to_minute: 180 }), overlap({ days: [6], from_minute: 1380, to_minute: 60 }, { days: [0], from_minute: 0, to_minute: 30 }), overlap(morning, { days: [2], from_minute: 960, to_minute: 960 })], [false, true, true, true]);

  const shop = await place("clock"), room = ok(await shop("POST", "/api/rooms", { name: "1", hourly_price: 100, multi_price: 200 }), 201);
  const rule = { name: "تخفيض", way: "less", percent: 50, days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "00:00" };
  for (const bad of [{ name: " " }, { days: [] }, { days: [9] }, { percent: 100 }, { percent: 0 }, { from: "25:00" }]) assert.equal((await shop("POST", "/api/owner/price-rules", { ...rule, ...bad })).status, 400);
  ok(await shop("POST", `/api/rooms/${room.id}/session`, {}), 201);
  const plain = await running(shop, room.id);
  ok(await shop("POST", "/api/owner/price-rules", rule), 201);
  assert.equal((await shop("POST", "/api/owner/price-rules", { ...rule, name: "x" })).status, 409);
  wind(plain.id, 2 * HOUR - 5000);
  assert.equal(ok(await shop("GET", `/api/sessions/${plain.id}/bill`)).time_amount, 200, "a running session keeps the prices it started with");
  ok(await shop("POST", `/api/sessions/${plain.id}/end`, {}));
  ok(await shop("POST", `/api/rooms/${room.id}/session`, {}), 201);
  const cheap = await running(shop, room.id);
  assert.equal(cheap.rates[0].price, 50);
  wind(cheap.id, HOUR);
  ok(await shop("POST", `/api/sessions/${cheap.id}/mode`, { mode: "multi" }));
  wind(cheap.id, HOUR);
  near(ok(await shop("GET", `/api/sessions/${cheap.id}/bill`)).time_amount, 150, 4);
  ok(await shop("POST", `/api/sessions/${cheap.id}/end`, {}));

  const guest = await customer("clock@example.com"), url = `/api/places/${shop.id}`, { days } = ok(await guest("GET", `${url}/availability`));
  assert.equal(ok(await guest("GET", url)).price_rules[0].percent, -50);
  const [slot] = ok(await guest("GET", `${url}/availability?room=${room.id}&date=${days[2].date}&hours=1.5`)).slots;
  assert.deepEqual([slot.price, slot.multi], [75, 150]);
  const booked = ok(await guest("POST", "/api/customer/bookings", { placeId: shop.id, room: room.id, date: days[2].date, hours: 1.5, start: slot.start, mode: "multi", name: "منى", phone: "01055555555" }), 201);
  assert.equal(booked.price, 150, "charged what the page showed");
  const [{ id }] = ok(await shop("GET", "/api/owner/perks")).rules;
  ok(await (await place("clock2"))("DELETE", `/api/owner/price-rules/${id}`));
  assert.equal(ok(await shop("GET", "/api/owner/perks")).rules.length, 1, "another place can't delete it");
});

test("loyalty hours add up, pay for a free hour, and reach the right account", async () => {
  const shop = await place("loyal"), room = ok(await shop("POST", "/api/rooms", { name: "1", hourly_price: 60 }), 201), phone = "01066666666";
  const session = async (hours, body, start = () => shop("POST", `/api/rooms/${room.id}/session`, {})) => {
    await start();
    const { id } = await running(shop, room.id);
    if (hours) wind(id, hours * HOUR - 5000);
    return { id, result: await shop("POST", `/api/sessions/${id}/end`, body) };
  };
  const points = async () => ok(await shop("GET", `/api/owner/loyalty/lookup?phone=${phone}`));
  ok((await session(2, { guest_phone: phone })).result);
  assert.deepEqual(await points(), { name: "", minutes: 0, hours: 0, gifts: 0 }, "nothing is counted where it is off");
  assert.equal((await shop("PUT", "/api/owner/loyalty", { hours: 1 })).status, 400);
  ok(await shop("PUT", "/api/owner/loyalty", { hours: 3 }));
  ok((await session(2, { guest_phone: "+20 106 666 6666", guest_name: "علي" })).result);
  assert.deepEqual(await points(), { name: "علي", minutes: 120, hours: 3, gifts: 0 }, "the same number written with the country code");
  const early = await session(1, { guest_phone: phone, gift: true });
  assert.equal(early.result.status, 409);
  assert.equal((await shop("POST", `/api/sessions/${early.id}/end`, { gift: true })).status, 400, "whose gift?");
  ok(await shop("POST", `/api/sessions/${early.id}/end`, { guest_phone: phone }));
  assert.equal((await points()).gifts, 1);
  const free = await session(2, { guest_phone: phone, gift: true });
  assert.equal(ok(free.result).total, 60, "two hours, one of them free");
  assert.deepEqual([(await points()).minutes, (await points()).gifts], [60, 0], "the free hour earns nothing");
  const receipt = ok(await shop("GET", `/api/sessions/${free.id}/receipt`));
  assert.deepEqual([receipt.time_amount, receipt.gift, receipt.total, receipt.phone, receipt.loyalty.minutes], [120, 60, 60, phone, 60]);
  assert.equal((await (await place("loyal2"))("GET", `/api/sessions/${free.id}/receipt`)).status, 404);
  ok(await shop("POST", "/api/owner/loyalty/adjust", { phone, hours: 2, way: "more" }), 201);
  assert.equal((await shop("POST", "/api/owner/loyalty/adjust", { phone, hours: 9, way: "less" })).status, 409);

  // Writing someone's number on an account shows nothing. Coming on a booking with it does.
  const ali = await customer("loyal@example.com");
  db.prepare("UPDATE customers SET phone=? WHERE contact='loyal@example.com'").run(phone);
  assert.deepEqual(ok(await ali("GET", "/api/customer/loyalty")), []);
  const { days } = ok(await ali("GET", `/api/places/${shop.id}/availability`)), date = days[1].date, [slot] = ok(await ali("GET", `/api/places/${shop.id}/availability?room=${room.id}&date=${date}&hours=1`)).slots;
  ok(await ali("POST", "/api/customer/bookings", { placeId: shop.id, room: room.id, date, hours: 1, start: slot.start, name: "علي", phone }), 201);
  const [booking] = ok(await shop("GET", "/api/owner/board")).bookings;
  ok(await shop("POST", `/api/owner/bookings/${booking.id}/confirm`));
  ok((await session(0, { guest_phone: phone }, () => shop("POST", `/api/owner/bookings/${booking.id}/start`))).result);
  const [mine] = ok(await ali("GET", "/api/customer/loyalty"));
  assert.deepEqual([mine.place_name, mine.minutes, mine.gifts], ["loyal", 181, 1]);
});

test("orders from a table's QR code wait for the place, then land on the bill", async () => {
  const shop = await place("tables"), other = await place("tables2"), guest = client();
  const room = ok(await shop("POST", "/api/rooms", { name: "ترابيزة 1", hourly_price: 60 }), 201);
  const tea = ok(await shop("POST", "/api/owner/menu", { name: "شاي", price: 10, stock: 5 }), 201).id, gone = ok(await shop("POST", "/api/owner/menu", { name: "كيك", price: 30, stock: 0 }), 201).id;
  const foreign = ok(await other("POST", "/api/owner/menu", { name: "غريب", price: 1 }), 201).id;
  const [code] = ok(await shop("GET", "/api/owner/qr"));
  assert.match(code.svg, /^<svg/);
  assert.equal(ok(await shop("GET", "/api/owner/qr"))[0].url, code.url, "printed codes keep working");
  assert.ok(!JSON.stringify([ok(await guest("GET", `/api/places/${shop.id}`)), ok(await shop("GET", "/api/me"))]).includes(code.url.split("/t/")[1]), "the secret is only on the code");
  const url = `/api/table/${code.url.split("/t/")[1]}`, order = items => guest("POST", `${url}/orders`, { items });
  assert.match(ok(await guest("GET", new URL(code.url).pathname)), /noindex/);
  assert.equal((await guest("GET", "/api/table/nope")).status, 404);
  assert.deepEqual(ok(await guest("GET", url)).menu.map(m => [m.name, m.out]), [["شاي", 0], ["كيك", 1]]);
  for (const [bad, status] of [[[], 400], [[{ id: tea, qty: 0 }], 400], [[{ id: tea, qty: 1.5 }], 400], [[{ id: gone, qty: 1 }], 409], [[{ id: foreign, qty: 1 }], 409]]) assert.equal((await order(bad)).status, status);

  const { key } = ok(await order([{ id: tea, qty: 2, price: 0 }]), 201), stands = async () => ok(await guest("GET", `${url}?keys=${key}`)).orders.map(o => [o.total, o.status]);
  assert.deepEqual(await stands(), [[20, "pending"]]);
  assert.deepEqual(ok(await client()("GET", url)).orders, [], "another phone doesn't see it");
  const waiting = async () => ok(await shop("GET", "/api/owner/board")).orders, stock = async () => ok(await shop("GET", "/api/owner/menu")).find(m => m.id === tea).stock;
  const [first] = await waiting();
  assert.equal(await stock(), 5, "nothing is taken before it is accepted");
  assert.equal((await other("POST", `/api/owner/orders/${first.id}/accept`)).status, 404);
  ok(await shop("POST", `/api/rooms/${room.id}/session`, {}), 201);
  assert.deepEqual(ok(await shop("POST", `/api/owner/orders/${first.id}/accept`)), { on_session: true });
  assert.equal((await shop("POST", `/api/owner/orders/${first.id}/accept`)).status, 409, "once");
  assert.deepEqual([await stands(), await stock(), (await running(shop, room.id)).items.map(i => [i.name, i.qty, i.price])], [[[20, "accepted"]], 3, [["شاي", 2, 10]]]);
  ok(await shop("POST", `/api/sessions/${(await running(shop, room.id)).id}/end`, {}));

  for (let i = 0; i < 5; i++) ok(await order([{ id: tea, qty: 1 }]), 201);
  assert.equal((await order([{ id: tea, qty: 1 }])).status, 429, "a table can't flood the place");
  const [second, third] = await waiting();
  assert.deepEqual(ok(await shop("POST", `/api/owner/orders/${second.id}/accept`)), { on_session: false });
  assert.equal(ok(await shop("GET", "/api/owner/sales"))[0].name, "شاي");
  ok(await shop("POST", `/api/owner/orders/${third.id}/reject`));
  assert.equal(await stock(), 2);
  ok(await shop("POST", "/api/owner/qr/renew"));
  assert.equal((await guest("GET", url)).status, 404, "old codes stop");
});

test("notifications, the waiting list, favourites and where a place is", async () => {
  const ece = require("http_ece"), { watch } = require("../src/waitlist"), { pointIn } = require("../src/places"), real = globalThis.fetch, sent = [], phone = crypto.createECDH("prime256v1"), secret = crypto.randomBytes(16);
  phone.generateKeys();
  // Stands in for the browsers' service, and opens each message as the phone would.
  globalThis.fetch = async (url, { headers, body }) => {
    assert.match(headers.Authorization, /^vapid t=/);
    sent.push([url.split("/").at(-1), JSON.parse(ece.decrypt(body, { version: "aes128gcm", privateKey: phone, authSecret: secret.toString("base64url") })).title]);
    return new Response(null, { status: url.endsWith("dead") ? 410 : 201 });
  };
  const got = () => sent.splice(0);
  try {
    const shop = await place("alerts"), room = ok(await shop("POST", "/api/rooms", { name: "روم", hourly_price: 60 }), 201);
    const ali = await customer("push1@example.com"), mona = await customer("push2@example.com");
    const keys = { p256dh: phone.getPublicKey("base64url"), auth: secret.toString("base64url") }, device = name => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys });
    for (const endpoint of ["http://fcm.googleapis.com/x", "https://evil.example/x", "https://fcm.googleapis.com.evil.example/x", "https://127.0.0.1/x", "https://fcm.googleapis.com:8080/x", "junk"]) assert.equal((await ali("POST", "/api/customer/push", { endpoint, keys })).status, 400, endpoint);
    assert.equal((await client()("POST", "/api/customer/push", device("x"))).status, 401);
    ok(await ali("POST", "/api/customer/push", device("ali")), 201);
    ok(await ali("POST", "/api/customer/push", device("dead")), 201);
    ok(await mona("POST", "/api/customer/push", device("mona")), 201);

    const { days } = ok(await ali("GET", `/api/places/${shop.id}/availability`)), date = days[2].date, look = async () => ok(await ali("GET", `/api/places/${shop.id}/availability?room=${room.id}&date=${date}&hours=1`)).slots[4];
    const { start } = await look(), pick = { placeId: shop.id, room: room.id, date, hours: 1, start };
    assert.equal((await mona("POST", "/api/customer/waitlist", pick)).status, 409, "it is free, so book it");
    ok(await ali("POST", "/api/customer/bookings", { ...pick, name: "علي", phone: "01011111111" }), 201);
    ok(await mona("POST", "/api/customer/waitlist", pick), 201);
    ok(await mona("POST", "/api/customer/waitlist", pick), 201);
    assert.equal(ok(await mona("GET", "/api/customer/waitlist")).length, 1, "waiting twice is waiting once");
    const [booking] = ok(await shop("GET", "/api/owner/board")).bookings;
    ok(await shop("POST", `/api/owner/bookings/${booking.id}/confirm`));
    await new Promise(done => setTimeout(done, 20));
    assert.deepEqual(got(), [["ali", "حجزك اتأكد"], ["dead", "حجزك اتأكد"]]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM push_devices WHERE endpoint LIKE '%dead'").get().n, 0, "a device that is gone is forgotten");

    watch(); assert.deepEqual(got(), [], "still taken, and days away");
    watch(start - 90 * 60000); assert.deepEqual(got(), []);
    watch(start - 50 * 60000); watch(start - 49 * 60000);
    assert.deepEqual(got().map(s => s[0]), ["ali"], "one reminder");
    ok(await ali("POST", `/api/customer/bookings/${booking.id}/cancel`));
    watch(); watch();
    assert.deepEqual(got(), [["mona", "الميعاد اللي مستنيه فضي"]], "told once");
    assert.ok(ok(await mona("GET", "/api/customer/waitlist"))[0].notified_at);
    ok(await mona("POST", "/api/customer/push/remove", { endpoint: device("mona").endpoint }));
    ok(await mona("POST", "/api/customer/bookings", { ...pick, name: "منى", phone: "01011111112" }), 201);
    const [hers] = ok(await shop("GET", "/api/owner/board")).bookings;
    ok(await shop("POST", `/api/owner/bookings/${hers.id}/reject`));
    assert.deepEqual(got(), [], "signed out devices hear nothing");
    watch(start + 1);
    assert.deepEqual(ok(await mona("GET", "/api/customer/waitlist")), []);

    ok(await ali("PUT", `/api/customer/favorites/${shop.id}`)); ok(await ali("PUT", `/api/customer/favorites/${shop.id}`));
    assert.equal((await ali("PUT", "/api/customer/favorites/9999")).status, 404);
    assert.deepEqual([ok(await ali("GET", "/api/customer/favorites")), ok(await mona("GET", "/api/customer/favorites"))], [[shop.id], []]);
    ok(await ali("DELETE", `/api/customer/favorites/${shop.id}`));
    assert.deepEqual(ok(await ali("GET", "/api/customer/favorites")), []);

    assert.deepEqual(pointIn("https://www.google.com/maps/place/X/@30.05,31.33,17z/data=!3d30.0561!4d31.3301"), { lat: 30.0561, lng: 31.3301 }, "the pin, not the middle of the view");
    assert.deepEqual([pointIn("https://maps.google.com/?q=30.1,31.2"), pointIn("https://maps.app.goo.gl/abc"), pointIn("")], [{ lat: 30.1, lng: 31.2 }, null, null]);
    const where = async () => { const p = ok(await ali("GET", `/api/places/${shop.id}`)); return [p.lat, p.lng]; };
    assert.deepEqual(await where(), [null, null]);
    assert.equal((await shop("PUT", "/api/owner/location", { lat: 51.5, lng: 0 })).status, 400);
    ok(await shop("PUT", "/api/owner/location", { lat: 30.06, lng: 31.34 }));
    assert.deepEqual(await where(), [30.06, 31.34]);
  } finally { globalThis.fetch = real; }
});
