const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { PNG, client, form, ok, dir, db, place, running, HOUR } = require("./site");

const signedAdmin = async () => { const call = client(); ok(await call("POST", "/api/admin/login", { email: "admin@example.com", password: "admin-test-pass" })); return call; };

test("sponsors are run by the admin and shown to everyone", async () => {
  const admin = await signedAdmin(), guest = client();
  const make = (extra, call = admin) => call("POST", "/api/admin/sponsors", form("logo", PNG, "logo.png", { name: "راعي <1>", url: "https://example.com", main: "false", hidden: "false", ...extra }));
  assert.equal((await make({}, guest)).status, 401);
  assert.equal((await guest("GET", "/api/admin/requests")).status, 401);
  for (const bad of [{ name: "" }, { url: "javascript:alert(1)" }]) assert.equal((await make(bad)).status, 400);
  assert.equal((await admin("POST", "/api/admin/sponsors", { name: "من غير لوجو" })).status, 400);
  assert.equal((await admin("POST", "/api/admin/sponsors", form("logo", Buffer.from("<svg/>"), "x.png", { name: "مزيف" }))).status, 400);
  ok(await make(), 201); ok(await make({ name: "الرسمي", main: "true" }), 201); ok(await make({ name: "مستخبي", hidden: "true" }), 201);
  const shown = ok(await guest("GET", "/api/sponsors"));
  assert.deepEqual(shown.map(s => s.name), ["الرسمي", "راعي <1>"]);
  const home = (await guest("GET", "/")).data;
  assert.ok(home.includes("راعي &lt;1&gt;") && !home.includes("مستخبي"));
  const page = (await guest("GET", "/sponsors")).data;
  assert.ok(page.includes("الرسمي") && !page.includes("مستخبي"));
  const file = path.join(dir, "uploads", path.basename(shown[0].logo));
  assert.ok(fs.existsSync(file));
  ok(await admin("PUT", `/api/admin/sponsors/${shown[0].id}`, { name: "اسم جديد" }));
  assert.equal(ok(await admin("GET", "/api/admin/sponsors")).find(s => s.id === shown[0].id).logo, shown[0].logo, "keeps its logo");
  ok(await admin("DELETE", `/api/admin/sponsors/${shown[0].id}`));
  assert.equal(ok(await guest("GET", "/api/sponsors")).length, 1);
  await new Promise(done => setTimeout(done, 100));
  assert.ok(!fs.existsSync(file));
});

test("job and sponsorship requests reach the admin alone", async () => {
  const admin = await signedAdmin(), guest = client(), send = body => guest("POST", "/api/requests", { kind: "job", name: "منى", phone: "01012345678", subject: "تصميم", body: "خبرة سنتين", ...body });
  assert.equal((await guest("GET", "/jobs")).status, 200);
  ok(await send(), 201);
  ok(await send({ kind: "sponsor", subject: "", body: "جوايز بطولة" }), 201);
  assert.equal(ok(await admin("GET", "/api/admin/overview")).requests, 2);
  const [last, first] = ok(await admin("GET", "/api/admin/requests"));
  assert.deepEqual([last.kind, first.kind, first.subject], ["sponsor", "job", "تصميم"]);
  ok(await admin("PUT", `/api/admin/requests/${first.id}`, { done: true }));
  assert.equal(ok(await admin("GET", "/api/admin/overview")).requests, 1);
  ok(await admin("DELETE", `/api/admin/requests/${last.id}`));
  assert.equal(ok(await admin("GET", "/api/admin/requests")).length, 1);
  for (const bad of [{ phone: "12" }, { link: "javascript:alert(1)" }, { kind: "x" }]) assert.equal((await send(bad)).status, 400);
  assert.equal((await send()).status, 429, "five an hour from one address");
});

test("customers are put together by phone, for the owner alone", async () => {
  const shop = await place("guests"), other = await place("guests2"), staff = client(), DAY = 24 * HOUR, now = Date.now();
  const room = ok(await shop("POST", "/api/rooms", { name: "1", hourly_price: 60 }), 201);
  assert.deepEqual(ok(await shop("GET", "/api/owner/guests")), []);
  const play = async (body, ago) => {
    ok(await shop("POST", `/api/rooms/${room.id}/session`, {}), 201);
    const { id } = await running(shop, room.id);
    ok(await shop("POST", `/api/sessions/${id}/end`, body));
    db.prepare("UPDATE play_sessions SET started_at=?,ended_at=? WHERE id=?").run(now - ago, now - ago + 1000, id);
    return id;
  };
  const visitor = db.prepare("INSERT INTO customers(contact,contact_type) VALUES('guests@example.com','email')").run().lastInsertRowid;
  const book = (phone, name, status, ago) => db.prepare("INSERT INTO bookings(code,place_id,room_name,customer_id,customer_name,customer_phone,start_at,end_at,price,status,created_at) VALUES(?,?,'1',?,?,?,?,?,60,?,?)").run(`G${phone}${ago}`, shop.id, visitor, name, phone, now - ago, now - ago + HOUR, status, now).lastInsertRowid;

  await play({ total: 100, guest_phone: "01011112222" }, 40 * DAY);
  await play({ total: 50, guest_phone: "+201011112222", on_debt: true, debt: 20, debt_name: "علي", debt_phone: "01011112222" }, 40 * DAY);
  const booked = await play({ total: 70 }, 35 * DAY); // ended without a number, so its booking's counts, and only once
  db.prepare("UPDATE play_sessions SET booking_id=? WHERE id=?").run(book("01011112222", "علي حسن", "completed", 35 * DAY), booked);
  await play({ total: 500 }, DAY); // nobody's number
  book("01033334444", "منى", "completed", 2 * DAY); book("01033334444", "منى", "no_show", DAY); book("01055556666", "سيد", "cancelled", DAY);
  ok(await shop("POST", "/api/owner/packages", { name: "ساعات", price: 150, hours: 3 }), 201);
  const [pack] = ok(await shop("GET", "/api/owner/perks")).packages;
  ok(await shop("POST", "/api/owner/package-sales", { package_id: pack.id, phone: "01033334444" }), 201);

  const list = ok(await shop("GET", "/api/owner/guests"));
  assert.deepEqual(list.map(({ phone, name, visits, spent, no_shows, debt, last_at }) => [phone, name, visits, spent, no_shows, debt, last_at]), [
    ["01033334444", "منى", 1, 150, 1, 0, now - 2 * DAY], ["01011112222", "علي حسن", 2, 220, 0, 20, now - 35 * DAY]
  ]);
  assert.deepEqual(ok(await other("GET", "/api/owner/guests")), [], "each place sees its own");
  ok(await shop("POST", "/api/owner/staff", { name: "سارة", username: "guests.staff", password: "password-1" }), 201);
  ok(await staff("POST", "/api/login", { username: "guests.staff", password: "password-1" }));
  assert.equal((await staff("GET", "/api/owner/guests")).status, 403);
  assert.equal((await client()("GET", "/api/owner/guests")).status, 401);
});
