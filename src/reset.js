// One-time clean start that Ahmed asked for on 2026-12-27: everything goes except the admin account.
// A full copy stays in backups/before-reset on the private volume. The "done" file there keeps it from running twice.
const fs = require("fs");
const path = require("path");
const db = require("./db");
const { BACKUP_DIR, UPLOAD_DIR, EVIDENCE_DIR } = require("./config");

const COPY = path.join(BACKUP_DIR, "before-reset"), DONE = path.join(COPY, "done");
const KEEP = ["admins", "web_sessions"];

function moveFiles(from, to) {
  fs.mkdirSync(to, { recursive: true });
  const files = fs.readdirSync(from, { withFileTypes: true }).filter(f => f.isFile() && f.name !== ".gitkeep");
  for (const { name } of files) { fs.copyFileSync(path.join(from, name), path.join(to, name)); fs.unlinkSync(path.join(from, name)); }
  return files.length;
}

async function reset() {
  if (fs.existsSync(DONE)) return false;
  fs.mkdirSync(COPY, { recursive: true });
  const copy = path.join(COPY, "playstation.db");
  if (!fs.existsSync(copy)) { await db.backup(copy + ".part"); fs.renameSync(copy + ".part", copy); }

  const count = table => db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(t => t.name).filter(t => !KEEP.includes(t));
  const before = Object.fromEntries(tables.map(t => [t, count(t)]).filter(([, n]) => n)), admins = count("admins");
  db.transaction(() => {
    for (const table of tables) db.exec(`DELETE FROM "${table}"`);
    // Whoever is signed in as admin stays so, but not as an owner or customer that no longer exists.
    db.exec("DELETE FROM web_sessions WHERE json_extract(sess,'$.adminId') IS NULL; UPDATE web_sessions SET sess=json_remove(sess,'$.placeId','$.customerId')");
    if (count("admins") !== admins || tables.some(count)) throw new Error("Reset did not come out as expected, so nothing was deleted.");
  }).immediate();
  const images = moveFiles(UPLOAD_DIR, path.join(COPY, "uploads")) + moveFiles(EVIDENCE_DIR, path.join(COPY, "evidence"));
  fs.writeFileSync(DONE, new Date().toISOString());
  console.log("Reset done. Removed:", JSON.stringify({ ...before, images }), "Admins kept:", admins);
  return true;
}
module.exports = reset;
