// Notifications on a customer's phone or computer (Web Push). The browser's own service delivers them, free and without an account.
const webpush = require("web-push");
const db = require("./db");
const { appBaseUrl } = require("./config");
const { clean, fail } = require("./util");

// Made once and kept with the data: a new pair would silence every device already subscribed.
let stored = db.prepare("SELECT value FROM settings WHERE key='vapid'").get()?.value;
if (!stored) db.prepare("INSERT INTO settings(key,value) VALUES('vapid',?)").run(stored = JSON.stringify(webpush.generateVAPIDKeys()));
const { publicKey, privateKey } = JSON.parse(stored);
const subject = appBaseUrl.startsWith("https:") ? appBaseUrl : "https://playnex-production.up.railway.app";

/** The server sends requests to this address, so only the browsers' own services are accepted. */
const SERVICES = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*push\.apple\.com)$/;
function subscribe(customerId, input) {
  const endpoint = clean(input?.endpoint), p256dh = clean(input?.keys?.p256dh), auth = clean(input?.keys?.auth);
  let url;
  try { url = new URL(endpoint); } catch { fail(400, "تعذر تشغيل الإشعارات على الجهاز ده."); }
  if (url.protocol !== "https:" || url.port || !SERVICES.test(url.hostname) || endpoint.length > 1000 || !/^[\w-]{80,100}={0,2}$/.test(p256dh) || !/^[\w-]{20,30}={0,2}$/.test(auth)) fail(400, "تعذر تشغيل الإشعارات على الجهاز ده.");
  db.prepare("INSERT INTO push_devices(customer_id,endpoint,p256dh,auth) VALUES(?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET customer_id=excluded.customer_id,p256dh=excluded.p256dh,auth=excluded.auth").run(customerId, endpoint, p256dh, auth);
  db.prepare("DELETE FROM push_devices WHERE customer_id=@id AND id NOT IN (SELECT id FROM push_devices WHERE customer_id=@id ORDER BY id DESC LIMIT 10)").run({ id: customerId });
}
const unsubscribe = (customerId, endpoint) => db.prepare("DELETE FROM push_devices WHERE customer_id=? AND endpoint=?").run(customerId, clean(endpoint));

async function deliver(device, payload) {
  const { endpoint, method, headers, body } = webpush.generateRequestDetails({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, { vapidDetails: { subject, publicKey, privateKey }, TTL: 3600, urgency: "high" });
  delete headers["Content-Length"]; // fetch counts it
  return (await fetch(endpoint, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(15000) })).status;
}
/** Sends in the background to all of a customer's devices, and says whether there are any. */
function push(customerId, title, body, url = "/account") {
  const devices = db.prepare("SELECT * FROM push_devices WHERE customer_id=?").all(customerId);
  for (const d of devices) {
    deliver(d, JSON.stringify({ title, body, url })).then(status => {
      if ([404, 410].includes(status)) db.prepare("DELETE FROM push_devices WHERE id=?").run(d.id); // the browser dropped it
      else if (status >= 400) console.error("Push:", status);
    }).catch(error => console.error("Push:", error.message));
  }
  return devices.length > 0;
}

module.exports = { publicKey, subscribe, unsubscribe, push };
