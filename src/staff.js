// People an owner lets into the dashboard. They sign in from the same form as owners, so a username belongs to one or the other.
const db = require("./db");

const staffNamed = username => db.prepare("SELECT * FROM staff WHERE username=?").get(username);
const usernameTaken = (username, staffId = 0) => Boolean(db.prepare("SELECT 1 FROM places WHERE lower(username)=?").get(username) || db.prepare("SELECT 1 FROM staff WHERE username=? AND id<>?").get(username, staffId));

module.exports = { staffNamed, usernameTaken };
