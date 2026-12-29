// A site on its own temporary database, shared by the test files. Node runs the files side by side.
const { before, after } = require("node:test");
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

module.exports = { dir, db, time, slots, PNG, googleKey, realFetch, client, form, ok, customer, base: () => base, setGemini: reply => { gemini = reply; } };
