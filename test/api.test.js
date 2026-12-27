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
  assert.equal((await a("POST", "/api/customer/reviews", { placeId, rating: 5 })).status, 403);
  ok(await owner("POST", `/api/owner/bookings/${first.id}/start`));
  assert.equal((await owner("POST", `/api/rooms/${room.id}/session`, {})).status, 409);
  assert.equal(ok(await stranger("GET", `/api/places/${placeId}`)).rooms[0].status, "occupied");

  const { session } = ok(await owner("GET", "/api/owner/board")).rooms[0];
  ok(await owner("POST", `/api/sessions/${session.id}/items`, { name: "شاي", price: 10, qty: 2 }), 201);
  db.prepare("UPDATE play_sessions SET started_at=? WHERE id=?").run(Date.now() - 90 * 60000 + 5000, session.id);
  assert.deepEqual(ok(await owner("GET", `/api/sessions/${session.id}/bill`)), { minutes: 90, time_amount: 60, items_amount: 20, total: 80 });
  assert.equal(ok(await owner("POST", `/api/sessions/${session.id}/end`, { total: 75 })).total, 75);
  assert.equal(ok(await owner("GET", "/api/owner/board")).today.total, 75);

  ok(await a("POST", "/api/customer/reviews", { placeId, rating: 4, comment: "<b>حلو</b>" }), 201);
  assert.equal((await b("POST", "/api/customer/reviews", { placeId, rating: 1 })).status, 403);
  assert.equal(ok(await stranger("GET", "/api/places"))[0].rating, 4);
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
