const db = require("./db");
const mail = require("./mail");

function tellCustomer(id, subject, text) {
  const { contact, contact_type } = db.prepare("SELECT contact,contact_type FROM customers WHERE id=?").get(id);
  if (contact_type === "email") mail.notify(contact, subject, text);
}
module.exports = { tellCustomer };
