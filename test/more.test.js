// Packages, coupons and what came after them. A file of its own, since one address may register only ten places an hour.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { db, time, client, ok, customer, place, running, wind, HOUR, base } = require("./site");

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

test("a group books its rooms together, all or none, and the place answers once", async () => {
  const shop = await place("groups"), add = async (name, extra) => ok(await shop("POST", "/api/rooms", { name, hourly_price: 50, ...extra }), 201).id;
  const rooms = [await add("1"), await add("2", { multi_price: 80 }), await add("3")], guest = await customer("group@example.com"), other = await customer("group2@example.com");
  const url = `/api/places/${shop.id}/availability`, date = ok(await guest("GET", url)).days[3].date, { slots } = ok(await guest("GET", `${url}?room=${rooms[0]}&date=${date}&hours=2`));
  const book = (who, i, more) => who("POST", "/api/customer/bookings", { placeId: shop.id, room: rooms[0], date, hours: 2, start: slots[i].start, name: "شلة", phone: "01066600001", ...more });
  const free = async i => ok(await guest("GET", `${url}?room=${rooms[0]}&date=${date}&hours=2&start=${slots[i].start}`)).together.map(r => [r.id, r.price, r.multi]);
  assert.deepEqual(await free(0), [[rooms[1], 100, 160], [rooms[2], 100, null]]);
  ok(await book(other, 0, { room: rooms[2] }), 201);
  assert.deepEqual((await free(0)).map(r => r[0]), [rooms[1]]);
  const refused = await book(guest, 0, { also: [rooms[1], rooms[2]] });
  assert.equal(refused.status, 409);
  assert.equal(ok(await guest("GET", "/api/customer/bookings")).length, 0, "none was booked");
  assert.deepEqual((({ price, rooms: n }) => [price, n])(ok(await book(guest, 0, { also: [rooms[1], rooms[1]], mode: "multi" }), 201)), [260, 2]);
  assert.equal((await book(guest, 8, { also: [91, 92, 93, 94, 95, 96] })).status, 400);
  const board = async () => ok(await shop("GET", "/api/owner/board")).bookings.filter(b => b.group_id);
  ok(await shop("POST", `/api/owner/bookings/${(await board())[0].id}/confirm`));
  assert.deepEqual((await board()).map(b => b.status), ["confirmed", "confirmed"]);
  const mine = async () => ok(await guest("GET", "/api/customer/bookings")).map(b => b.status);
  ok(await shop("POST", `/api/owner/bookings/${(await board())[0].id}/cancel`));
  assert.deepEqual((await mine()).sort(), ["cancelled", "confirmed"]);
  // A group is one of the three bookings a customer may have ahead.
  ok(await book(guest, 8, { also: [rooms[1], rooms[2]] }), 201);
  ok(await book(guest, 16), 201);
  assert.equal((await book(guest, 24)).status, 409);
  const [{ id }] = ok(await guest("GET", "/api/customer/bookings")).filter(b => b.start_at === slots[8].start);
  assert.equal((await other("POST", `/api/customer/bookings/${id}/cancel`, { all: true })).status, 409);
  ok(await guest("POST", `/api/customer/bookings/${id}/cancel`, { all: true }));
  assert.equal((await mine()).filter(s => s === "cancelled").length, 4);
});

test("the TV shows what is free and never who is playing", async () => {
  const shop = await place("bigscreen"), room = ok(await shop("POST", "/api/rooms", { name: "روم التلفزيون", hourly_price: 60 }), 201), second = ok(await shop("POST", "/api/rooms", { name: "2", hourly_price: 40 }), 201);
  const { url } = ok(await shop("GET", "/api/owner/screen")), tv = async (link = url) => client()("GET", `/api${new URL(link).pathname}`);
  ok(await shop("PUT", "/api/owner/screen", { note: "ماتش النهارده" }));
  ok(await shop("PUT", "/api/owner/offer", { offer: "ساعتين والتالتة هدية" }));
  ok(await shop("POST", `/api/rooms/${room.id}/session`, { planned_minutes: 60 }), 201);
  const guest = db.prepare("INSERT INTO customers(contact,contact_type) VALUES('tv@example.com','email')").run().lastInsertRowid;
  db.prepare("INSERT INTO bookings(code,place_id,room_id,room_name,customer_id,customer_name,customer_phone,start_at,end_at,price,status,created_at) VALUES('TV1',?,?,'2',?,'اسم سري','01066600002',?,?,40,'confirmed',1)").run(shop.id, second.id, guest, Date.now() + 600000, Date.now() + 2 * HOUR);
  const shown = await tv(), data = ok(shown);
  assert.deepEqual(data.rooms.map(r => [r.state, r.until > Date.now()]), [["busy", true], ["booked", true]]);
  assert.deepEqual(data.slides.map(s => s.title), ["ماتش النهارده", "عرض"]);
  assert.ok(!/اسم سري|01066600002/.test(JSON.stringify(data)));
  assert.ok(!JSON.stringify(ok(await client()("GET", `/api/places/${shop.id}`))).includes(new URL(url).pathname.slice(4)), "the secret stays with the owner");
  ok(await shop("POST", "/api/owner/screen/renew"));
  assert.equal((await tv()).status, 404);
  assert.equal((await client()("GET", "/tv/anything")).status, 200);
});

test("a faulty room can't be booked or started, and its repair is an expense", async () => {
  const shop = await place("repairs"), staff = client(), room = ok(await shop("POST", "/api/rooms", { name: "1", hourly_price: 60 }), 201), today = time.businessDate();
  ok(await shop("POST", "/api/owner/staff", { name: "سارة", username: "repairs.staff", password: "password-1" }), 201);
  ok(await staff("POST", "/api/login", { username: "repairs.staff", password: "password-1" }));
  assert.equal((await staff("POST", "/api/owner/faults", { room: 1, title: "x" })).status, 404, "another place's room");
  ok(await staff("POST", "/api/owner/faults", { room: room.id, title: "الشاشة بتفصل", out: true }), 201);
  assert.equal((await staff("POST", `/api/rooms/${room.id}/session`, {})).status, 409);
  const url = `/api/places/${shop.id}/availability`, date = ok(await staff("GET", url)).days[2].date, free = async () => ok(await staff("GET", `${url}?room=${room.id}&date=${date}&hours=1`)).slots.some(s => s.free);
  assert.equal(await free(), false);
  const board = async () => { const b = ok(await shop("GET", "/api/owner/board")); return [b.rooms[0].out, b.care]; };
  assert.deepEqual(await board(), ["الشاشة بتفصل", 1]);
  const [fault] = ok(await staff("GET", "/api/owner/care")).open;
  assert.equal(fault.by_name, "سارة");
  assert.equal((await staff("POST", `/api/owner/faults/${fault.id}/fix`, { cost: 200 })).status, 403, "staff pay from an open drawer");
  ok(await staff("POST", "/api/owner/shift/open", { opening: 500 }), 201);
  ok(await staff("POST", `/api/owner/faults/${fault.id}/fix`, { cost: 200, note: "كابل جديد" }));
  assert.deepEqual([await free(), await board()], [true, [null, 0]]);
  assert.equal(ok(await shop("GET", "/api/owner/shift")).open.summary.expected, 300);
  assert.deepEqual(ok(await shop("GET", `/api/owner/reports?from=${today}&to=${today}`)).expenses, [{ name: "صيانة", count: 1, amount: 200 }]);
  assert.ok(!("cost" in ok(await staff("GET", "/api/owner/care")).done[0]));

  assert.equal((await staff("POST", "/api/owner/upkeep", { room: "all", name: "تنضيف", next_on: today, every_days: 90 })).status, 403);
  for (const bad of [{ next_on: "2020-01-01" }, { every_days: 5 }, { name: "" }]) assert.equal((await shop("POST", "/api/owner/upkeep", { room: "all", name: "تنضيف", next_on: today, every_days: 90, ...bad })).status, 400);
  ok(await shop("POST", "/api/owner/upkeep", { room: "all", name: "تنضيف", next_on: today, every_days: 90 }), 201);
  assert.deepEqual(await board(), [null, 1]);
  ok(await staff("POST", `/api/owner/upkeep/${ok(await staff("GET", "/api/owner/care")).upkeep[0].id}/done`));
  const after = ok(await staff("GET", "/api/owner/care"));
  assert.deepEqual([after.upkeep[0].next_on, after.done[0].title, await board()], [time.addDays(today, 90), "تنضيف", [null, 0]]);

  ok(await staff("POST", `/api/rooms/${room.id}/session`, {}), 201);
  const live = await running(shop, room.id); wind(live.id, HOUR - 5000);
  ok(await staff("POST", `/api/sessions/${live.id}/end`, { total: 50 }));
  ok(await staff("POST", "/api/owner/shift/close", { counted: 340 }));
  const [sara] = ok(await shop("GET", `/api/owner/reports?from=${today}&to=${today}`)).team;
  assert.deepEqual([sara.name, sara.sessions, sara.collected, sara.discounts, sara.shifts, sara.difference], ["سارة", 1, 50, 10, 1, -10]);
});

test("the owner answers a rating in public, and only on their own place", async () => {
  const shop = await place("answers"), other = await place("answers2"), staff = client(), guest = await customer("rater@example.com");
  ok(await shop("POST", "/api/owner/staff", { name: "سارة", username: "answers.staff", password: "password-1" }), 201);
  ok(await staff("POST", "/api/login", { username: "answers.staff", password: "password-1" }));
  const rate = (rating, comment) => guest("POST", "/api/customer/reviews", { placeId: shop.id, rating, comment, name: "منى" });
  const mine = async () => ok(await shop("GET", "/api/owner/reviews")), shown = async () => ok(await client()("GET", `/api/places/${shop.id}`)).reviews[0];
  assert.deepEqual(await mine(), { count: 0, rating: null, reviews: [] });
  ok(await rate(2, "الدراع وحش"), 201);
  const { rating, reviews: [r] } = await mine(), url = `/api/owner/reviews/${r.id}`;
  assert.deepEqual([rating, r.author, r.comment, r.reply, r.changed], [2, "منى", "الدراع وحش", "", 0]);
  assert.equal((await staff("GET", "/api/owner/reviews")).status, 403);
  assert.equal((await staff("POST", url, { reply: "x" })).status, 403);
  assert.equal((await other("POST", url, { reply: "x" })).status, 404);
  assert.equal((await guest("POST", url, { reply: "x" })).status, 401);
  assert.equal((await shown()).reply, "");
  ok(await shop("POST", url, { reply: "  غيّرنا الدراع  " }));
  assert.equal((await shown()).reply, "غيّرنا الدراع");
  db.prepare("UPDATE reviews SET replied_at=replied_at-1000 WHERE id=?").run(r.id);
  ok(await rate(5, "اتحسن"), 201);
  assert.deepEqual([(await shown()).reply, (await mine()).reviews[0].changed], ["غيّرنا الدراع", 1], "a new rating keeps the answer, and the owner is told");
  ok(await shop("POST", url, { reply: "" }));
  assert.deepEqual([(await shown()).reply, (await shown()).rating, (await mine()).reviews[0].changed], ["", 5, 0]);
});

test("a complaint reaches the owner alone, and the answer reaches the customer", async () => {
  const shop = await place("grumbles"), other = await place("grumbles2"), staff = client(), guest = await customer("angry@example.com");
  ok(await shop("POST", "/api/owner/staff", { name: "سارة", username: "grumbles.staff", password: "password-1" }), 201);
  ok(await staff("POST", "/api/login", { username: "grumbles.staff", password: "password-1" }));
  const send = body => guest("POST", "/api/complaints", { placeId: shop.id, about: "المعاملة", body: "الموظف كان بيزعق", name: "منى", ...body });
  assert.equal((await client()("POST", "/api/complaints", { placeId: shop.id })).status, 401);
  for (const bad of [{ about: "x" }, { body: "" }, { name: "" }, { phone: "12" }]) assert.equal((await send(bad)).status, 400);
  ok(await send(), 201);
  assert.equal((await staff("GET", "/api/owner/complaints")).status, 403);
  assert.ok(!("complaints" in ok(await staff("GET", "/api/owner/board"))));
  assert.equal(ok(await shop("GET", "/api/owner/board")).complaints, 1);
  const [c] = ok(await shop("GET", "/api/owner/complaints"));
  assert.equal((await other("POST", `/api/owner/complaints/${c.id}`, { status: "solved", reply: "x" })).status, 404);
  assert.equal((await shop("POST", `/api/owner/complaints/${c.id}`, { status: "solved" })).status, 400);
  ok(await shop("POST", `/api/owner/complaints/${c.id}`, { status: "solved", reply: "حقك علينا" }));
  const [mine] = ok(await guest("GET", "/api/complaints"));
  assert.deepEqual([mine.status, mine.reply], ["solved", "حقك علينا"]);
  ok(await send(), 201); ok(await send(), 201); ok(await send(), 201);
  assert.equal((await send()).status, 409);
});

test("an owner's backup is an Excel file of their place alone, without secrets", async () => {
  const mine = await place("backups"), other = await place("backups2"), names = [["جلسات مكاني <1>", mine], ["سر الجيران", other]];
  for (const [name, shop] of names) {
    const room = ok(await shop("POST", "/api/rooms", { name, hourly_price: 60, console_type: "PC" }), 201);
    ok(await shop("POST", `/api/rooms/${room.id}/session`, {}), 201);
    ok(await shop("POST", `/api/sessions/${(await running(shop, room.id)).id}/end`, {}));
    ok(await shop("POST", "/api/owner/entries", { kind: "expense", category: "إيجار", amount: 100, note: `=1+1 ${name}` }), 201);
    ok(await shop("POST", "/api/owner/staff", { name, username: `backup${room.id}`, password: "password-1" }), 201);
  }
  // Every table that belongs to a place is either in the file or left out on purpose.
  const source = require("fs").readFileSync(require.resolve("../src/owner-export"), "utf8"), skipped = ["business_applications", "place_photos", "table_orders", "favorites", "waitlist", "stock_counts", "conversations", "debt_people"];
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND sql LIKE '%place_id%'").all()) assert.ok(source.includes(`FROM ${name} `)  || skipped.includes(name), `${name} is missing from the backup`);
  const res = await fetch(`${base()}/api/owner/backup.xlsx`, { headers: { cookie: (await mine("GET", "/api/me")).cookie } }), file = Buffer.from(await res.arrayBuffer());
  assert.equal(res.status, 200);
  // Unpacks the zip by its own index.
  const text = []; let at = file.readUInt32LE(file.length - 6);
  for (let n = file.readUInt16LE(file.length - 12); n; n--) {
    const size = file.readUInt32LE(at + 20), name = file.readUInt16LE(at + 28), start = file.readUInt32LE(at + 42), body = require("zlib").inflateRawSync(file.subarray(start + 30 + name, start + 30 + name + size));
    assert.equal(require("zlib").crc32(body), file.readUInt32LE(at + 16));
    text.push(body.toString()); at += 46 + name;
  }
  const all = text.join("\n");
  assert.ok(all.includes("جلسات مكاني &lt;1&gt;") && all.includes("=1+1"));
  assert.ok(!all.includes("سر الجيران") && !all.includes("$2"), "nothing of the neighbour's, and no password hash");
  assert.equal((await client()("GET", "/api/owner/backup.xlsx")).status, 401);

  const day = time.weekday(time.businessDate()), today = time.businessDate(), { weekdays } = ok(await mine("GET", `/api/owner/reports?from=${time.addDays(today, -13)}&to=${today}`));
  assert.deepEqual(weekdays.filter(w => w.count).map(w => [w.day, w.count, w.amount, w.average]), [[day, 1, 1, .5]], "one session, over two such days");
});

test("the site's own daily backup is a full copy of the database", async () => {
  const file = await require("../src/backup")(), copy = new (require("node:sqlite").DatabaseSync)(file, { readOnly: true });
  assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM places").get().n, db.prepare("SELECT COUNT(*) AS n FROM places").get().n);
  copy.close();
});
