const db = require("./db");

/** The sponsors people see, the official one first. */
const listSponsors = () => db.prepare("SELECT id,name,logo,url,about,main FROM sponsors WHERE hidden=0 ORDER BY main DESC,id").all();

module.exports = { listSponsors };
