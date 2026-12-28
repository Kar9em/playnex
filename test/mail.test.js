const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");

const seen = [];
let reply = { ok: true };
const server = http.createServer((req, res) => {
  // Google runs the script, then redirects to the page holding its answer.
  if (req.method === "POST") { let body = ""; req.on("data", c => body += c).on("end", () => { seen.push(JSON.parse(body)); res.writeHead(302, { Location: "/answer" }).end(); }); }
  else res.end(typeof reply === "string" ? reply : JSON.stringify(reply));
});
after(() => server.close());

test("the Gmail relay carries codes, and its failures are reported", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  Object.assign(process.env, { NODE_ENV: "production", SMTP_HOST: "smtp.invalid", MAIL_RELAY_URL: `http://127.0.0.1:${server.address().port}/`, MAIL_RELAY_SECRET: "s".repeat(40) });
  const mail = require("../src/mail");
  await mail.check();
  assert.equal(seen[0].check, true);
  const sent = await mail.deliverCode("a@example.com", "123456");
  assert.equal(sent.devCode, undefined);
  assert.deepEqual([seen[1].to, seen[1].secret, seen[1].text.includes("123456")], ["a@example.com", "s".repeat(40), true]);
  assert.equal(seen[1].name, "Pausa");
  assert.match(seen[1].html, /123456/);
  mail.notify("b@example.com", "حجز <1>", `رسالة من <b>${"س"}</b>`);
  while (seen.length < 3) await new Promise(done => setTimeout(done, 5));
  assert.match(seen[2].html, /&lt;1&gt;[\s\S]*&lt;b&gt;/);
  reply = { ok: false, error: "wrong secret" };
  await assert.rejects(mail.deliverCode("a@example.com", "123456"), /wrong secret/);
  reply = "<html>";
  await assert.rejects(mail.deliverCode("a@example.com", "123456"), /check its deployment/);
});
