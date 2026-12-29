const db = require("./db");
const mail = require("./mail");
const { push } = require("./push");

/** An email, and a notification on the devices that have them on. */
function tellCustomer(id, subject, text, url) {
  push(id, subject.replace(" على Pausa", ""), text, url);
  const { contact, contact_type } = db.prepare("SELECT contact,contact_type FROM customers WHERE id=?").get(id);
  if (contact_type === "email") mail.notify(contact, subject, text);
}
// Emails to owners are kept few: none while the dashboard is open, since it shows and sounds every request, and at most one in three hours.
const QUIET = 3 * 3600000, WATCHING = 5 * 60000;
const seen = new Map(), told = new Map();
const ownerSeen = placeId => { seen.set(placeId, Date.now()); told.delete(placeId); };
function tellOwner(placeId, subject, text) {
  const now = Date.now();
  if (now - (seen.get(placeId) || 0) < WATCHING || now - (told.get(placeId) || 0) < QUIET) return;
  told.set(placeId, now);
  mail.notify(db.prepare("SELECT email FROM places WHERE id=?").get(placeId)?.email, subject, text);
}

module.exports = { ownerSeen, tellOwner, tellCustomer };
