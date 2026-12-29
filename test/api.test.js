const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "playnex-"));
Object.assign(process.env, {
  NODE_ENV: "test", DATA_DIR: path.join(dir, "data"), UPLOAD_DIR: path.join(dir, "uploads"), SESSION_SECRET: "x".repeat(40),
  ADMIN_EMAIL: "admin@example.com", ADMIN_PASSWORD: "admin-test-pass", DEV_SHOW_OTP: "true", SMTP_HOST: "", MAIL_RELAY_URL: "", GEMINI_API_KEY: "test-key", GEMINI_TIMEOUT_MS: "300",
  GOOGLE_CLIENT_ID: "client-1"
});
// A room and an evidence photo as version 1 left them.
fs.mkdirSync(path.join(dir, "uploads", "business"), { recursive: true });
fs.writeFileSync(path.join(dir, "uploads", "business", "evidence-old.png"), "x");

const app = require("../src/app");
const db = require("../src/db");
const time = require("../src/time");
const { slots } = require("../src/bookings");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const googleKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const realFetch = globalThis.fetch;
let server, base;
let gemini = async () => new Response(JSON.stringify({ error: { code: 403, message: "no" } }), { status: 403 });
before(async () => {
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("https://generativelanguage.googleapis.com/")) return gemini(String(url), options);
    if (!String(url).startsWith("https://www.googleapis.com/")) return realFetch(url, options);
    return new Response(JSON.stringify({ keys: [{ ...googleKey.publicKey.export({ format: "jwk" }), kid: "k1" }] }));
  };
  await new Promise(done => { server = app.listen(0, "127.0.0.1", done); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

function client() {
  let cookie = "";
  return async (method, url, body) => {
    const form = body instanceof FormData;
    const res = await realFetch(base + url, { method, redirect: "manual", headers: { cookie, ...(body && !form ? { "Content-Type": "application/json" } : {}) }, body: form ? body : body && JSON.stringify(body) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, data, headers: res.headers, cookie };
  };
}
const form = (field, buffer, name, extra = {}) => { const f = new FormData(); f.append(field, new Blob([buffer], { type: "image/png" }), name); for (const [k, v] of Object.entries(extra)) f.append(k, v); return f; };
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
async function customer(contact) {
  const call = client();
  const { devCode } = ok(await call("POST", "/api/customer/request-code", { contact }));
  ok(await call("POST", "/api/customer/verify-code", { contact, code: devCode }));
  return call;
}

const owner = client(), admin = client(), stranger = client();
const profile = { name: "Arena", phone: "01000000001", governorate: "القاهرة", area: "مدينة نصر", address: "شارع عباس العقاد", open_time: "00:00", close_time: "00:00", closed_days: [], booking_enabled: true };
let placeId, room;

test("owner registers, sets up and gets approved", async () => {
  ok(await owner("POST", "/api/owner/register", { name: "Arena", type: "playstation", username: "Arena", email: "o@example.com", phone: "01000000001", password: "password-1" }), 201);
  room = ok(await owner("POST", "/api/rooms", { name: "روم 1", hourly_price: 40 }), 201);
  const saved = ok(await owner("PUT", "/api/place", profile));
  placeId = saved.id;
  assert.equal(saved.open_now, true);
  assert.equal(saved.password_hash, undefined);
  ok(await owner("POST", "/api/place/logo", form("logo", PNG, "logo.png")));
  const { devCode } = ok(await owner("POST", "/api/business/request-email-code", { email: "biz@example.com" }));
  ok(await owner("POST", "/api/business/verify-email-code", { email: "biz@example.com", code: devCode }));
  ok(await owner("POST", "/api/business/apply", form("evidence", PNG, "shop.png", { business_email: "biz@example.com", phone: "01000000001", address: "شارع عباس العقاد", description: "مكان لعب في مدينة نصر" })), 201);
  assert.equal(ok(await stranger("GET", "/api/places")).length, 0);

  ok(await admin("POST", "/api/admin/login", { email: "admin@example.com", password: "admin-test-pass" }));
  const [application] = ok(await admin("GET", "/api/admin/business-applications"));
  assert.equal((await stranger("GET", application.evidence[0])).status, 401);
  assert.equal((await admin("GET", application.evidence[0])).headers.get("content-type"), "image/png");
  ok(await admin("POST", `/api/admin/business-applications/${application.id}/decision`, { status: "approved" }));
  const [listed] = ok(await stranger("GET", "/api/places"));
  assert.equal(listed.rooms[0].hourly_price, 40);
  assert.equal(listed.username, undefined);
  assert.equal(listed.owner_email, undefined);
  for (const rooms of [listed.rooms, ok(await stranger("GET", `/api/places/${placeId}`)).rooms]) assert.ok(rooms.length && !("status" in rooms[0]), "only the owner sees which rooms are free");
});

test("uploads and links can't carry scripts, and a verified name is locked", async () => {
  assert.equal((await owner("POST", "/api/place/logo", form("logo", Buffer.from("<script>1</script>"), "x.html"))).status, 400);
  assert.match(ok(await owner("POST", "/api/place/logo", form("logo", PNG, "x.html"))).logo, /\.png$/);
  assert.equal((await owner("PUT", "/api/place", { ...profile, maps_url: "javascript:alert(1)" })).status, 400);
  assert.equal((await owner("PUT", "/api/place", { ...profile, name: "Other" })).status, 409);
  assert.ok(fs.existsSync(path.join(dir, "data", "evidence", "evidence-old.png")));
  assert.ok(!fs.existsSync(path.join(dir, "uploads", "business")));
});

test("booking: slots, conflicts, limits, session, bill and review", async () => {
  const a = await customer("a@example.com"), b = await customer("b@example.com");
  const { days } = ok(await stranger("GET", `/api/places/${placeId}/availability`));
  const date = days[2].date, query = `/api/places/${placeId}/availability?room=${room.id}&date=${date}&hours=2`;
  const list = ok(await stranger("GET", query)).slots;
  const pick = list[10], who = { placeId, room: room.id, date, hours: 2, name: "علي حسن", phone: "01011111111" };
  assert.equal((await stranger("POST", "/api/customer/bookings", { ...who, start: pick.start })).status, 401);
  assert.equal(ok(await a("POST", "/api/customer/bookings", { ...who, start: pick.start }), 201).price, 80);
  assert.equal((await b("POST", "/api/customer/bookings", { ...who, start: list[12].start })).status, 409, "overlap");
  assert.equal((await b("POST", "/api/customer/bookings", { ...who, start: pick.start + 60000 })).status, 400, "off the grid");
  ok(await b("POST", "/api/customer/bookings", { ...who, start: list[14].start }), 201);
  const after = ok(await stranger("GET", query)).slots;
  assert.deepEqual([after[6].free, after[7].free, after[13].free, after[18].free], [true, false, false, true]);
  assert.equal((await owner("DELETE", `/api/rooms/${room.id}`)).status, 409);

  const board = ok(await owner("GET", "/api/owner/board"));
  const [first, second] = board.bookings;
  ok(await owner("POST", `/api/owner/bookings/${second.id}/reject`));
  assert.equal((await owner("POST", `/api/owner/bookings/${first.id}/start`)).status, 409, "not confirmed yet");
  ok(await owner("POST", `/api/owner/bookings/${first.id}/confirm`));
  assert.equal((await owner("POST", `/api/owner/bookings/${first.id}/no_show`)).status, 409, "too early");
  const reviews = async () => ok(await stranger("GET", `/api/places/${placeId}`)).reviews.map(r => [r.author, r.rating, r.visited]);
  assert.equal((await stranger("POST", "/api/customer/reviews", { placeId, rating: 5, name: "علي" })).status, 401);
  assert.equal((await a("POST", "/api/customer/reviews", { placeId, rating: 5 })).status, 400, "no name");
  assert.equal((await a("POST", "/api/customer/reviews", { placeId: 999, rating: 5, name: "علي" })).status, 404);
  ok(await a("POST", "/api/customer/reviews", { placeId, rating: 5, name: "علي حسن" }), 201);
  assert.deepEqual(await reviews(), [["علي", 5, 0]], "a rating without a visit is not marked");
  ok(await owner("POST", `/api/owner/bookings/${first.id}/start`));
  assert.equal((await owner("POST", `/api/rooms/${room.id}/session`, {})).status, 409);
  assert.equal(ok(await owner("GET", "/api/owner/board")).rooms[0].status, "occupied");

  const { session } = ok(await owner("GET", "/api/owner/board")).rooms[0];
  ok(await owner("POST", `/api/sessions/${session.id}/items`, { name: "شاي", price: 10, qty: 2 }), 201);
  db.prepare("UPDATE play_sessions SET started_at=? WHERE id=?").run(Date.now() - 90 * 60000 + 5000, session.id);
  assert.deepEqual(ok(await owner("GET", `/api/sessions/${session.id}/bill`)), { minutes: 90, time_amount: 60, items_amount: 20, total: 80 });
  assert.equal(ok(await owner("POST", `/api/sessions/${session.id}/end`, { total: 75 })).total, 75);
  assert.equal(ok(await owner("GET", "/api/owner/board")).today.total, 75);

  ok(await a("POST", "/api/customer/reviews", { placeId, rating: 4, name: "علي حسن", comment: "<b>حلو</b>" }), 201);
  ok(await b("POST", "/api/customer/reviews", { placeId, rating: 1, name: "منى" }), 201);
  assert.deepEqual(await reviews(), [["منى", 1, 0], ["علي", 4, 1]], "one rating each, marked once the visit is done");
  assert.equal(ok(await stranger("GET", "/api/places"))[0].rating, 2.5);
});

test("one owner can't touch another owner's rooms, sessions or chats", async () => {
  const other = client();
  ok(await other("POST", "/api/owner/register", { name: "Other", type: "cafe", username: "other", email: "x@example.com", phone: "01000000002", password: "password-2" }), 201);
  assert.equal((await other("PUT", `/api/rooms/${room.id}`, { name: "x" })).status, 404);
  assert.equal((await other("POST", `/api/rooms/${room.id}/session`, {})).status, 404);
  assert.equal((await other("POST", "/api/owner/bookings/1/cancel")).status, 404);
  assert.equal((await other("GET", "/api/admin/places")).status, 401);
  const c = await customer("c@example.com");
  const { id } = ok(await c("POST", "/api/customer/conversations", { placeId }));
  ok(await c("POST", `/api/chat/${id}/messages`, { body: "سلام" }), 201);
  assert.equal((await other("GET", `/api/chat/${id}/messages`)).status, 403);
  assert.equal(ok(await owner("GET", "/api/owner/board")).unread, 1);
  assert.equal(ok(await owner("GET", `/api/chat/${id}/messages`)).length, 1);
  assert.equal(ok(await owner("GET", "/api/owner/board")).unread, 0);
});

test("chat keeps showing new messages past 200", async () => {
  const { id } = db.prepare("SELECT id FROM conversations").get();
  const add = db.prepare("INSERT INTO messages(conversation_id,sender_type,sender_id,body) VALUES(?,'owner',1,?)");
  for (let i = 0; i < 350; i++) add.run(id, "m" + i);
  assert.equal(ok(await owner("GET", `/api/chat/${id}/messages`)).at(-1).body, "m349");
});

test("password reset ends the old sessions", async () => {
  const visitor = client();
  const { devCode } = ok(await visitor("POST", "/api/owner/forgot", { email: "O@example.com" }));
  ok(await visitor("POST", "/api/owner/reset", { email: "o@example.com", code: devCode, password: "password-new" }));
  assert.equal((await owner("GET", "/api/me")).status, 401);
  assert.equal((await visitor("POST", "/api/login", { username: "arena", password: "password-1" })).status, 401);
  ok(await visitor("POST", "/api/login", { username: "o@example.com", password: "password-new" }));
  ok(await owner("POST", "/api/login", { username: "01000000001", password: "password-new" }));
  assert.equal(ok(await visitor("POST", "/api/owner/forgot", { email: "nobody@example.com" })).devCode, undefined);
});

test("signing in issues a new session id", async () => {
  const c = client();
  const first = (await c("POST", "/api/login", { username: "arena", password: "password-new" })).cookie;
  const second = (await c("POST", "/api/login", { username: "arena", password: "password-new" })).cookie;
  assert.notEqual(first, second);
});

test("Google sign-in accepts only Google's own, current token for this site", async () => {
  const part = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = (claims = {}, header = {}, key = googleKey.privateKey) => {
    const body = `${part({ alg: "RS256", kid: "k1", ...header })}.${part({ iss: "https://accounts.google.com", aud: "client-1", exp: Date.now() / 1000 + 600, email: "Sara@gmail.com", email_verified: true, given_name: "سارة", ...claims })}`;
    return `${body}.${crypto.sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
  };
  const c = client(), enter = credential => c("POST", "/api/customer/google", { credential });
  const forged = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  for (const [bad, status] of [[token({ aud: "other-site" }), 401], [token({ exp: 1 }), 401], [token({ iss: "https://evil.example" }), 401], [token({}, {}, forged), 401], [token({}, { alg: "none" }), 401],
    [token({}, { kid: "k9" }), 401], [token({ email: "x@example.com" }), 403], [token({ email_verified: false }), 403], ["junk", 400], [undefined, 400]]) assert.equal((await enter(bad)).status, status);
  const { customer: me } = ok(await enter(token()));
  assert.deepEqual([me.contact, me.name], ["sara@gmail.com", "سارة"]);
  assert.equal(ok(await (await customer("sara@gmail.com"))("GET", "/api/customer/me")).customer.id, me.id, "same account as the email code");
});

test("Cairo time: summer clock, nights past midnight and days off", () => {
  assert.equal(new Date(time.cairoToEpoch("2026-01-10", 12 * 60)).toISOString(), "2026-01-10T10:00:00.000Z");
  assert.equal(new Date(time.cairoToEpoch("2026-07-10", 12 * 60)).toISOString(), "2026-07-10T09:00:00.000Z");
  const place = { open_minute: 720, close_minute: 120, closed_days: "5" };
  assert.equal(time.currentBusinessDate(place, time.cairoToEpoch("2026-01-11", 60)), "2026-01-10");
  assert.equal(time.currentBusinessDate(place, time.cairoToEpoch("2026-01-11", 180)), null);
  assert.equal(time.openWindow(place, "2026-01-09"), null, "Friday off");
  const night = slots(place, { id: 9999 }, "2026-01-10", 1, time.cairoToEpoch("2026-01-11", 10));
  assert.deepEqual(night.map(s => s.start), [time.cairoToEpoch("2026-01-11", 30), time.cairoToEpoch("2026-01-11", 60)]);
});

test("menu, tournaments and export", async () => {
  ok(await owner("POST", "/api/owner/menu", { name: "شاي", price: 10 }), 201);
  assert.equal((await owner("POST", "/api/owner/menu", { name: "قهوة", price: "" })).status, 400);
  assert.equal(ok(await stranger("GET", `/api/places/${placeId}/menu`))[0].price, 10);

  const event = { title: "بطولة الجمعة", game: "FC", date: time.addDays(time.cairoDate(Date.now()), 5), time: "20:00", fee: 50, max_players: 2 };
  assert.equal((await owner("POST", "/api/owner/tournaments", { ...event, date: "2020-01-01" })).status, 400);
  ok(await owner("POST", "/api/owner/tournaments", event), 201);
  const [{ id }] = ok(await stranger("GET", "/api/tournaments")), who = { name: "لاعب", phone: "01011111111" };
  assert.equal((await stranger("POST", `/api/tournaments/${id}/join`, who)).status, 401);
  const [x, y, z] = [await customer("p1@example.com"), await customer("p2@example.com"), await customer("p3@example.com")];
  ok(await x("POST", `/api/tournaments/${id}/join`, who), 201);
  assert.equal((await x("POST", `/api/tournaments/${id}/join`, who)).status, 409, "twice");
  ok(await y("POST", `/api/tournaments/${id}/join`, who), 201);
  assert.equal((await z("POST", `/api/tournaments/${id}/join`, who)).status, 409, "full");
  ok(await y("POST", `/api/tournaments/${id}/leave`));
  ok(await z("POST", `/api/tournaments/${id}/join`, who), 201);
  const [seen] = ok(await x("GET", "/api/tournaments"));
  assert.deepEqual([seen.joined, seen.players, seen.list], [1, 2, undefined]);
  assert.equal(ok(await owner("GET", "/api/owner/tournaments"))[0].list.length, 2);

  db.prepare("UPDATE play_sessions SET room_name='=1+1'").run();
  const csv = ok(await owner("GET", "/api/owner/export.csv"));
  assert.match(csv, /"'=1\+1"/);
  assert.match(csv, /"75"$/);
  assert.equal((await stranger("GET", "/api/owner/export.csv")).status, 401);
});

test("accounts: stock, costs, counting and reports add up", async () => {
  const shop = client(), other = client(), today = time.businessDate();
  ok(await shop("POST", "/api/owner/register", { name: "Shop", type: "cafe", username: "shop", email: "shop@example.com", phone: "01000000021", password: "password-s" }), 201);
  ok(await other("POST", "/api/owner/register", { name: "Nosy", type: "cafe", username: "nosy", email: "nosy@example.com", phone: "01000000022", password: "password-n" }), 201);
  const add = async body => ok(await shop("POST", "/api/owner/menu", body), 201).id;
  const item = async id => ok(await shop("GET", "/api/owner/menu")).find(i => i.id === id);
  const cola = await add({ name: "كولا", price: 20, min_stock: 5 }), sugar = await add({ name: "سكر", for_sale: false, unit: "كيلو" });
  assert.equal((await shop("POST", "/api/owner/menu", { name: "كولا", price: 5 })).status, 409);
  const report = async (from = today, to = today) => ok(await shop("GET", `/api/owner/reports?from=${from}&to=${to}`));

  // 10 at 10 and then 10 at 14 average 12.
  ok(await shop("POST", "/api/owner/purchases", { item_id: cola, qty: 10, total: 100, supplier: "مورد" }), 201);
  ok(await shop("POST", "/api/owner/purchases", { item_id: cola, qty: 10, total: 140 }), 201);
  ok(await shop("POST", "/api/owner/purchases", { item_id: sugar, qty: 2.5, total: 75 }), 201);
  assert.deepEqual([(await item(cola)).stock, (await item(cola)).cost], [20, 12]);

  const lounge = ok(await shop("POST", "/api/rooms", { name: "ترابيزة", hourly_price: 60 }), 201);
  ok(await shop("POST", `/api/rooms/${lounge.id}/session`, {}), 201);
  const live = async () => ok(await shop("GET", "/api/owner/board")).rooms[0].session;
  const { id } = await live();
  ok(await shop("POST", `/api/sessions/${id}/items`, { item_id: cola, price: 20, qty: 3 }), 201);
  ok(await shop("POST", `/api/sessions/${id}/items`, { name: "كولا", price: 20, qty: 1 }), 201);
  assert.equal((await item(cola)).stock, 16, "a name typed by hand still finds the item");
  ok(await shop("DELETE", `/api/sessions/${id}/items/${(await live()).items[1].id}`));
  assert.equal((await item(cola)).stock, 17);
  assert.equal((await other("POST", "/api/owner/sales", { item_id: cola, price: 1 })).status, 404);
  assert.equal((await shop("POST", "/api/owner/sales", { item_id: sugar, price: 1 })).status, 400, "raw material");
  assert.equal((await report()).total.revenue, 0, "an open session is not income yet");
  db.prepare("UPDATE play_sessions SET started_at=? WHERE id=?").run(Date.now() - 60 * 60000 + 5000, id);
  ok(await shop("POST", `/api/sessions/${id}/end`, { total: 110 }));

  ok(await shop("POST", "/api/owner/sales", { item_id: cola, price: 20, qty: 2 }), 201);
  ok(await shop("POST", "/api/owner/sales", { name: "شيبسي", price: 10, qty: 1 }), 201);
  ok(await shop("POST", `/api/owner/menu/${cola}/take`, { kind: "waste", qty: 1 }));
  assert.equal((await shop("POST", `/api/owner/menu/${cola}/take`, { kind: "waste", qty: 99 })).status, 409);
  ok(await shop("POST", "/api/owner/counts", { lines: [{ id: cola, counted: 12 }, { id: sugar, counted: 2 }] }), 201);
  assert.equal((await shop("POST", "/api/owner/counts", { lines: [{ id: cola, counted: "" }] })).status, 400);
  ok(await shop("POST", "/api/owner/entries", { kind: "expense", category: "كهرباء", amount: 30 }), 201);
  ok(await shop("POST", "/api/owner/entries", { kind: "income", category: "أخرى", amount: 15 }), 201);
  ok(await shop("POST", "/api/owner/entries", { kind: "expense", category: "إيجار", amount: 500, date: time.addDays(today, -1) }), 201);
  for (const bad of [{ kind: "x", category: "أخرى", amount: 1 }, { kind: "expense", category: "x", amount: 1 }, { kind: "expense", category: "أخرى", amount: 0 }, { kind: "expense", category: "أخرى", amount: 1, date: time.addDays(today, 1) }]) assert.equal((await shop("POST", "/api/owner/entries", bad)).status, 400);

  const r = await report(), t = r.total;
  assert.deepEqual([t.play, t.buffet, t.other, t.discounts, t.revenue], [60, 110, 15, 10, 175]);
  assert.deepEqual([t.buffet_cost, t.waste, t.shortage, t.materials, t.expenses], [60, 12, 24, 15, 30]);
  assert.deepEqual([t.profit, t.purchases, t.cash, r.uncosted], [34, 315, -170, 1]);
  assert.deepEqual([r.items[0].name, r.items[0].qty, r.items[0].profit, r.stock_value], ["كولا", 5, 40, 204]);
  assert.equal(ok(await shop("GET", "/api/owner/board")).today.total, t.revenue, "the board agrees with the report");
  const week = await report(time.addDays(today, -6));
  assert.deepEqual([week.days.length, week.days.at(-2).expenses, week.total.expenses], [7, 500, 530]);
  assert.equal(week.days.reduce((n, d) => n + d.revenue, 0), week.total.revenue);
  assert.equal((await shop("GET", `/api/owner/reports?from=${today}&to=2020-01-01`)).status, 400);

  // Undoing a purchase takes back its quantity and its share of the cost.
  const [bought] = ok(await shop("GET", "/api/owner/purchases")).filter(p => p.item_name === "سكر");
  assert.equal((await other("DELETE", `/api/owner/purchases/${bought.id}`)).status, 404);
  ok(await shop("DELETE", `/api/owner/purchases/${bought.id}`));
  assert.equal((await item(sugar)).stock, -0.5);
  ok(await shop("DELETE", `/api/owner/sales/${ok(await shop("GET", "/api/owner/sales")).find(s => s.name === "كولا").id}`));
  assert.equal((await item(cola)).stock, 14);
  ok(await shop("DELETE", `/api/owner/menu/${cola}`));
  assert.equal((await report()).items[0].name, "كولا", "history outlives the item");
  assert.equal(ok(await other("GET", `/api/owner/reports?from=${today}&to=${today}`)).total.revenue, 0);
  for (const type of ["summary", "play", "sales", "costs", "stock"]) assert.match(ok(await shop("GET", `/api/owner/reports.csv?type=${type}&from=${today}&to=${today}`)), /^"/);
  assert.equal((await stranger("GET", "/api/owner/reports")).status, 401);
});

test("the admin page and the site don't sign each other out, and sessions outlive a restart", async () => {
  const both = client(), session = async () => ok(await both("GET", "/api/session"));
  const enter = ["POST", "/api/admin/login", { email: "admin@example.com", password: "admin-test-pass" }];
  const old = await both("POST", "/api/login", { username: "shop", password: "password-s" });
  ok(await both(...enter));
  assert.deepEqual(await session(), { role: "owner", admin: true });
  ok(await both("GET", "/api/owner/board"));
  ok(await both("POST", "/api/logout"));
  assert.deepEqual(await session(), { role: null, admin: true });
  ok(await both("POST", "/api/login", { username: "shop", password: "password-s" }));
  ok(await both("POST", "/api/admin/logout"));
  assert.deepEqual(await session(), { role: "owner", admin: false });

  const store = new (require("../src/session-store").SqliteStore)(), sid = decodeURIComponent(old.cookie.split("=")[1]).slice(2).split(".")[0];
  store.touch(sid, { cookie: {}, placeId: 1 });
  store.get(sid, (_error, found) => assert.equal(found, null, "an ended session doesn't come back"));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM web_sessions WHERE json_extract(sess,'$.placeId') IS NOT NULL").get().n > 0, true, "kept in the database, not in memory");
});

test("owners get few emails", () => {
  const mail = require("../src/mail"), { tellOwner, ownerSeen } = require("../src/notify"), real = mail.notify, sent = [];
  mail.notify = to => sent.push(to);
  try {
    const { id } = db.prepare("SELECT id FROM places WHERE username='shop'").get(), { id: fresh } = db.prepare("SELECT id FROM places WHERE username='nosy'").get();
    ownerSeen(id);
    tellOwner(id, "a", "b");
    assert.equal(sent.length, 0, "the dashboard is open");
    tellOwner(fresh, "a", "b"); tellOwner(fresh, "a", "b");
    assert.deepEqual(sent, ["nosy@example.com"], "one email for a run of requests");
  } finally { mail.notify = real; }
});

test("a business email is confirmed once, and signing in lasts", async () => {
  const again = client();
  const entered = await again("POST", "/api/login", { username: "arena", password: "password-new" });
  assert.ok(new Date(/Expires=([^;]+)/.exec(entered.headers.get("set-cookie"))[1]) - Date.now() > 80 * time.DAY);
  // The reset code earlier confirmed the account's own email, in another session.
  assert.equal(ok(await again("GET", "/api/business/application")).verifiedEmail, "o@example.com");
});

test("a taken phone or username gives a clear answer", async () => {
  const again = await client()("POST", "/api/owner/register", { name: "Copy", type: "cafe", username: "arena", email: "copy@example.com", phone: "01000000077", password: "password-9" });
  assert.equal(again.status, 409);
  assert.equal((await owner("PUT", "/api/place", { ...profile, phone: "01000000002" })).status, 409);
});

test("Gemini: runs in the background, recovers, and explains each failure", async () => {
  const [{ id }] = ok(await admin("GET", "/api/admin/business-applications")), calls = [];
  const good = { candidates: [{ content: { parts: [{ text: '{"score":80,"recommendation":"likely_legitimate","signals":["a"],"summary":"تمام"}' }] } }] };
  const answer = (status, body) => new Response(JSON.stringify(body), { status });
  const analyze = async (replies, body = {}) => {
    calls.length = 0;
    gemini = async (url, options) => { calls.push({ model: /models\/([^:]+)/.exec(url)[1], body: JSON.parse(options.body) }); return replies[Math.min(calls.length, replies.length) - 1](options); };
    ok(await admin("POST", `/api/admin/business-applications/${id}/analyze`, body), 202);
    for (;;) { const job = ok(await admin("GET", `/api/admin/business-applications/${id}/analysis`)); if (job.state !== "running") return job; await new Promise(done => setTimeout(done, 50)); }
  };
  const success = () => answer(200, good), failing = (status, error) => () => answer(status, { error });
  const offline = code => () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code } }); };
  const silent = options => new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason)));

  assert.equal((await analyze([success], form("photos", PNG, "photo.jpg"))).state, "done");
  assert.deepEqual([calls.length, calls[0].model, calls[0].body.contents[0].parts.length, calls[0].body.generationConfig.thinkingConfig.thinkingLevel], [1, "gemini-3.8-flash", 2, "low"]);
  const [row] = ok(await admin("GET", "/api/admin/business-applications"));
  assert.deepEqual([row.ai_score, row.status, row.analysis], [80, "approved", null]);

  assert.equal((await analyze([offline("ECONNRESET"), success])).state, "done", "retries a dropped connection");
  assert.equal((await analyze([failing(404, { message: "not found" }), success])).state, "done");
  assert.equal(calls[1].model, "gemini-3.6-flash", "falls back to another model");

  const reason = async replies => (await analyze(replies)).error;
  const [timeout, network, key, leaked, quota, model] = [await reason([silent]), await reason([offline("ENOTFOUND")]), await reason([failing(400, { message: "API key not valid." })]),
    await reason([failing(403, { message: "Your API key was reported as leaked." })]), await reason([failing(429, { message: "quota" })]), await reason([failing(404, { message: "x" }), failing(403, { message: "x" })])];
  assert.match(timeout, /اتأخر/); assert.match(network, /مش قادر يوصل/); assert.match(key, /غلط أو موقوف/); assert.match(leaked, /مفتاح جديد/); assert.match(quota, /حصة/); assert.match(model, /GEMINI_MODEL/);
});

test("search engines get readable pages, a sitemap and nothing private", async () => {
  ok(await owner("PUT", "/api/place", { ...profile, description: "</script><b>$& \"لعب\"" }));
  const visitor = client(), url = `/place/${placeId}`;
  const page = ok(await visitor("GET", url));
  assert.match(page, /<title>Arena، مركز بلايستيشن في مدينة نصر، القاهرة \| Pausa<\/title>/);
  assert.match(page, new RegExp(`rel="canonical" href="[^"]+${url}"`));
  assert.ok(!page.includes("</script><b>"), "owner text can't break out");
  const data = JSON.parse(/ld\+json">(.*?)<\/script>/.exec(page)[1]);
  assert.deepEqual([data.name, data.description], ["Arena", "</script><b>$& \"لعب\""]);
  assert.match(ok(await visitor("GET", "/")), new RegExp(`href="${url}"`));
  assert.match(ok(await visitor("GET", "/sitemap.xml")), new RegExp(`${url}</loc>`));
  assert.match(ok(await visitor("GET", "/robots.txt")), /Sitemap: http/);
  for (const path of ["/account", "/dashboard"]) assert.match(ok(await visitor("GET", path)), /content="noindex"/);
  assert.match(ok(await visitor("GET", "/place/999"), 404), /content="noindex"/);

  ok(await admin("PUT", `/api/admin/places/${placeId}`, { suspended: true }));
  assert.equal((await visitor("GET", url)).status, 404);
  assert.ok(!ok(await visitor("GET", "/sitemap.xml")).includes(url));
  ok(await admin("PUT", `/api/admin/places/${placeId}`, { suspended: false }));
});

test("customers' debts: from a session, a sale or by hand, paid in parts", async () => {
  const shop = client(), other = client(), today = time.businessDate();
  ok(await shop("POST", "/api/owner/register", { name: "Debts", type: "cafe", username: "debts", email: "debts@example.com", phone: "01000000031", password: "password-d" }), 201);
  ok(await other("POST", "/api/owner/register", { name: "Debts 2", type: "cafe", username: "debts2", email: "debts2@example.com", phone: "01000000032", password: "password-d" }), 201);
  const ledger = async () => ok(await shop("GET", "/api/owner/debts")), total = async () => ok(await shop("GET", `/api/owner/reports?from=${today}&to=${today}`)).total;
  const table = ok(await shop("POST", "/api/rooms", { name: "ترابيزة", hourly_price: 60 }), 201);
  ok(await shop("POST", `/api/rooms/${table.id}/session`, {}), 201);
  const { id } = ok(await shop("GET", "/api/owner/board")).rooms[0].session, end = body => shop("POST", `/api/sessions/${id}/end`, { total: 100, on_debt: true, ...body });
  for (const bad of [{ debt: 101, debt_name: "علي" }, { debt: "", debt_name: "علي" }, { debt: 0, debt_name: "علي" }, { debt: 50, debt_name: " " }, { debt: 50, debt_name: "علي", debt_phone: "12" }]) assert.equal((await end(bad)).status, 400);
  assert.equal(ok(await shop("GET", "/api/owner/board")).rooms[0].status, "occupied", "a refused debt leaves the session running");
  ok(await end({ debt: 70, debt_name: "علي  حسن", debt_phone: "01011111111" }));
  ok(await shop("POST", "/api/owner/sales", { name: "شاي", price: 10, qty: 2, on_debt: true, debt_name: "علي حسن" }), 201);
  ok(await shop("POST", "/api/owner/sales", { name: "شاي", price: 10, qty: 1 }), 201);
  ok(await shop("POST", "/api/owner/debts", { name: "منى", amount: 40.5, note: "من الدفتر" }), 201);
  const { total: owed, people: [ali, mona] } = await ledger();
  assert.deepEqual([owed, ali.name, ali.phone, ali.balance, mona.balance], [130.5, "علي حسن", "01011111111", 90, 40.5]);
  let t = await total();
  assert.deepEqual([t.revenue, t.debt_added, t.debt_paid, t.cash], [130, 90, 0, 40]);

  assert.equal((await shop("POST", `/api/owner/debts/${ali.id}/pay`, { amount: 91 })).status, 409);
  assert.equal((await shop("POST", `/api/owner/debts/${ali.id}/pay`, { amount: 0 })).status, 400);
  assert.equal(ok(await shop("POST", `/api/owner/debts/${ali.id}/pay`, { amount: 80 }), 201).left, 10);
  t = await total();
  assert.deepEqual([t.revenue, t.debt_paid, t.cash], [130, 80, 120], "a payment is money in, not new income");
  assert.equal(ok(await shop("GET", "/api/owner/board")).today.total, 130);

  // A sale that was already paid for can't vanish from under its payment.
  const sale = ok(await shop("GET", "/api/owner/sales")).at(-1), moves = ok(await shop("GET", `/api/owner/debts/${ali.id}`));
  assert.deepEqual(moves.map(m => m.kind), ["payment", "sale", "session"]);
  assert.equal((await shop("DELETE", `/api/owner/sales/${sale.id}`)).status, 409);
  assert.equal(ok(await shop("GET", "/api/owner/sales")).length, 2);
  ok(await shop("DELETE", `/api/owner/debts/moves/${moves[0].id}`));
  ok(await shop("DELETE", `/api/owner/sales/${sale.id}`));
  assert.equal((await ledger()).people[0].balance, 70);

  for (const [method, url] of [["GET", `/api/owner/debts/${ali.id}`], ["POST", `/api/owner/debts/${ali.id}/pay`], ["DELETE", `/api/owner/debts/moves/${moves[2].id}`]]) {
    assert.equal((await other(method, url, method === "POST" ? { amount: 1 } : undefined)).status, 404);
    assert.equal((await stranger(method, url, method === "POST" ? { amount: 1 } : undefined)).status, 401);
  }
  assert.deepEqual(ok(await other("GET", "/api/owner/debts")), { total: 0, people: [] });
  ok(await shop("DELETE", `/api/owner/debts/moves/${ok(await shop("GET", `/api/owner/debts/${mona.id}`))[0].id}`));
  assert.equal((await ledger()).people.length, 1, "a name with nothing on it goes away");
});

test("open pages hear about changes that concern them, and only those", async () => {
  const listen = async (watch, cookie = "") => {
    const abort = new AbortController(), res = await realFetch(`${base}/api/live?watch=${watch}`, { headers: { cookie }, signal: abort.signal });
    assert.match(res.headers.get("content-type"), /event-stream/);
    const seen = { text: "", stop: () => abort.abort() };
    (async () => { try { for await (const part of res.body) seen.text += Buffer.from(part); } catch { /* Stopped. */ } })();
    return seen;
  };
  const heard = async seen => { await new Promise(done => setTimeout(done, 60)); const n = seen.text.split("data: changed").length - 1; seen.text = ""; return n; };
  const other = client();
  ok(await other("POST", "/api/owner/register", { name: "Quiet", type: "cafe", username: "quiet", email: "quiet@example.com", phone: "01000000077", password: "password-1" }), 201);
  const fan = await customer("live@example.com");
  const cookieOf = async call => (await call("GET", "/api/session")).cookie;
  const page = await listen(placeId), elsewhere = await listen(placeId + 1000), mine = await listen("mine", await cookieOf(owner)), quiet = await listen("mine", await cookieOf(other)), hers = await listen("mine", await cookieOf(fan));
  const all = [page, elsewhere, mine, quiet, hers];
  try {
    await new Promise(done => setTimeout(done, 60));
    assert.match(page.text, /id: \d+\.\d+\.\d+\nevent: build\ndata: [a-f0-9]{12}/);
    ok(await fan("POST", "/api/customer/reviews", { placeId, name: "Mona", rating: 5 }), 201);
    assert.deepEqual(await Promise.all(all.map(heard)), [1, 0, 1, 0, 0]);
    // A chat reaches both sides and no public page.
    const { id } = ok(await fan("POST", "/api/customer/conversations", { placeId }));
    await Promise.all(all.map(heard));
    ok(await fan("POST", `/api/chat/${id}/messages`, { body: "hi" }), 201);
    assert.deepEqual(await Promise.all(all.map(heard)), [0, 0, 1, 0, 1]);
    // A refused write is not announced.
    assert.equal((await fan("POST", "/api/customer/reviews", { placeId, name: "Mona", rating: 9 })).status, 400);
    assert.deepEqual(await Promise.all(all.map(heard)), [0, 0, 0, 0, 0]);
  } finally { all.forEach(s => s.stop()); }
});

test("single and multi prices, a change of rate, more time and a move to another room", async () => {
  const a = ok(await owner("POST", "/api/rooms", { name: "مالتي", hourly_price: 60, multi_price: 90 }), 201), b = ok(await owner("POST", "/api/rooms", { name: "سنجل بس", hourly_price: 30, multi_price: "" }), 201);
  assert.deepEqual([a.multi_price, b.multi_price], [90, null]);
  assert.equal((await owner("POST", "/api/rooms", { name: "x", hourly_price: 1, multi_price: -5 })).status, 400);
  assert.equal(ok(await owner("PUT", `/api/rooms/${a.id}`, { controllers: 4 })).multi_price, 90, "an edit without the price keeps it");

  const guest = await customer("multi@example.com"), { days } = ok(await guest("GET", `/api/places/${placeId}/availability`)), date = days[3].date;
  const [first, , , later] = ok(await guest("GET", `/api/places/${placeId}/availability?room=${a.id}&date=${date}&hours=1`)).slots;
  const who = { placeId, date, hours: 1, name: "منى", phone: "01055555555", mode: "multi" };
  assert.equal(ok(await guest("POST", "/api/customer/bookings", { ...who, room: a.id, start: first.start }), 201).price, 90);
  assert.equal(ok(await guest("POST", "/api/customer/bookings", { ...who, room: b.id, start: later.start }), 201).price, 30, "no multi price in that room");

  ok(await owner("POST", `/api/rooms/${a.id}/session`, { mode: "multi", planned_minutes: 60 }), 201);
  const live = async id => ok(await owner("GET", "/api/owner/board")).rooms.find(r => r.id === id).session;
  const session = await live(a.id), url = `/api/sessions/${session.id}`, HOUR = 3600000;
  assert.deepEqual([session.mode, session.hourly_price], ["multi", 90]);
  const back = ms => db.prepare("UPDATE play_sessions SET started_at=started_at-@ms,rate_since=rate_since-@ms WHERE id=@id").run({ ms, id: session.id });
  const time = async () => ok(await owner("GET", `${url}/bill`)).time_amount, near = (n, want) => assert.ok(Math.abs(n - want) <= 3, `${n} is not about ${want}`);
  back(HOUR);
  ok(await owner("POST", `${url}/mode`, { mode: "single" }));
  near(await time(), 90);
  back(HOUR);
  near(await time(), 150);
  assert.equal((await owner("POST", `${url}/move`, { room_id: a.id })).status, 409);
  assert.equal((await stranger("POST", `${url}/move`, { room_id: b.id })).status, 401);
  ok(await owner("POST", `${url}/move`, { room_id: b.id }));
  assert.equal(await live(a.id), null);
  assert.equal((await owner("POST", `${url}/mode`, { mode: "multi" })).status, 400);
  back(HOUR);
  near(await time(), 180);

  ok(await owner("POST", `${url}/time`, { minutes: 30 }));
  assert.equal((await live(b.id)).planned_minutes, 90);
  assert.equal((await owner("POST", `${url}/time`, { minutes: 5 })).status, 400);
  ok(await owner("POST", `${url}/time`, { minutes: "" }));
  assert.equal((await live(b.id)).planned_minutes, null);
  assert.equal((await owner("POST", `${url}/time`, { minutes: 30 })).status, 409);
  ok(await owner("POST", `${url}/end`, {}));
  assert.deepEqual(ok(await owner("GET", "/api/owner/board")).rooms.filter(r => [a.id, b.id].includes(r.id)).map(r => r.status), ["available", "available"]);
});

test("an offer shows to visitors until its last day", async () => {
  const seen = async () => ok(await stranger("GET", `/api/places/${placeId}`)).offer, today = time.businessDate();
  ok(await owner("PUT", "/api/owner/offer", { offer: "ساعتين والتالتة هدية", offer_until: today }));
  assert.equal(await seen(), "ساعتين والتالتة هدية");
  assert.equal((await owner("PUT", "/api/owner/offer", { offer: "x", offer_until: time.addDays(today, -1) })).status, 400);
  db.prepare("UPDATE places SET offer_until=? WHERE id=?").run(time.addDays(today, -1), placeId);
  assert.equal(await seen(), "");
  assert.equal(ok(await owner("GET", "/api/me")).offer, "ساعتين والتالتة هدية", "the owner still sees it");
  ok(await owner("PUT", "/api/owner/offer", { offer: "" }));
  assert.equal(await seen(), "");
});

test("each visitor hears the news of a version that is meant for them", async () => {
  const { RELEASES } = require("../src/updates"), { version } = require("../package.json");
  assert.equal(RELEASES[0].version, version, "src/updates.js needs an entry for this version, even one with no items");
  const visitor = client(), fan = await customer("news@example.com"), real = [...RELEASES];
  const item = (who, text) => ({ for: who, text });
  RELEASES.splice(0, RELEASES.length, { version: "2.10.0", items: [item("owner", "o10"), item("customer", "c10")] }, { version: "2.9.1", items: [] }, { version: "2.9.0", items: [item("all", "a9")] });
  try {
    const news = async (call, since) => ok(await call("GET", `/api/updates?since=${since}`));
    assert.deepEqual(await news(owner, "2.8.0"), ["o10", "a9"]);
    assert.deepEqual(await news(fan, "2.9.0"), ["c10"], "2.10 comes after 2.9");
    assert.deepEqual(await news(visitor, "2.9.1"), ["c10"]);
    assert.deepEqual(await news(admin, "2.9.0"), ["o10", "c10"]);
    assert.deepEqual(await news(owner, "2.10.0"), []);
    assert.deepEqual([await news(owner, ""), await news(visitor, ""), await news(visitor, "x")], [["o10", "a9"], [], []], "the last two versions with news, for those signed in");
  } finally { RELEASES.splice(0, RELEASES.length, ...real); }
});

test("staff work the floor without seeing profit, and a shift says what is missing from the drawer", async () => {
  const shop = client(), sara = client(), omar = client(), today = time.businessDate();
  ok(await shop("POST", "/api/owner/register", { name: "Team", type: "cafe", username: "team", email: "team@example.com", phone: "01000000041", password: "password-t" }), 201);
  const hire = body => shop("POST", "/api/owner/staff", { name: "سارة", username: "Sara.t", password: "password-1", ...body });
  for (const [bad, status] of [[{ username: "0100000" }, 400], [{ password: "short" }, 400], [{ username: "team" }, 409], [{ username: "arena" }, 409]]) assert.equal((await hire(bad)).status, status);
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
  assert.equal((await owner("DELETE", `/api/owner/staff/${first.id}`)).status, 404, "another place's staff");
  ok(await shop("DELETE", `/api/owner/staff/${first.id}`));
  assert.equal((await sara("GET", "/api/me")).status, 401);
});

test("admin can hide and delete a place", async () => {
  ok(await admin("PUT", `/api/admin/places/${placeId}`, { suspended: true }));
  assert.equal((await stranger("GET", `/api/places/${placeId}`)).status, 404);
  ok(await admin("PUT", `/api/admin/places/${placeId}`, { suspended: false }));
  assert.equal(ok(await stranger("GET", "/api/places")).length, 1);
  ok(await admin("POST", "/api/admin/places", { name: "Direct", type: "cafe", username: "direct", phone: "01000000009", password: "password-3", approve: true }), 201);
  assert.equal(ok(await stranger("GET", "/api/places")).length, 2);
  ok(await admin("DELETE", `/api/admin/places/${placeId}`));
  assert.equal((await owner("GET", "/api/me")).status, 401);
});
