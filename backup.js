const fs = require("fs");
const path = require("path");
const db = require("./db");
const { BACKUP_DIR } = require("./config");
const { cairoDate } = require("./time");

const KEEP = 7;
async function backup() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const file = path.join(BACKUP_DIR, `playnex-${cairoDate(Date.now())}.db`);
  await db.backup(file);
  const old = fs.readdirSync(BACKUP_DIR).filter(f => /^playnex-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -KEEP);
  for (const name of old) fs.unlinkSync(path.join(BACKUP_DIR, name));
  return file;
}
module.exports = backup;
