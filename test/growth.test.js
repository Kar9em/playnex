const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { PNG, client, form, ok, dir, base } = require("./site");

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
