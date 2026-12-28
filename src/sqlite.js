// SQLite as built into Node, so installing never needs a compiler or an extra download.
let sqlite;
try { sqlite = require("node:sqlite"); } catch { /* handled below */ }
if (!sqlite?.backup) {
  console.error(`2a3det Dera3at needs Node.js 22.16 or newer. This is ${process.version}. Get the LTS version from https://nodejs.org`);
  process.exit(1);
}

class Database {
  constructor(file) { this.raw = new sqlite.DatabaseSync(file); }
  exec(sql) { this.raw.exec(sql); }
  close() { this.raw.close(); }
  backup(file) { return sqlite.backup(this.raw, file); }
  prepare(sql) {
    const statement = this.raw.prepare(sql);
    statement.setAllowUnknownNamedParameters(true);
    return statement;
  }
  /** Wraps fn in a transaction that rolls back if it throws. immediate() takes the write lock before reading. */
  transaction(fn) {
    const using = begin => (...args) => {
      this.raw.exec(begin);
      try {
        const result = fn(...args);
        this.raw.exec("COMMIT");
        return result;
      } catch (error) {
        if (this.raw.isTransaction) this.raw.exec("ROLLBACK");
        throw error;
      }
    };
    return Object.assign(using("BEGIN"), { immediate: using("BEGIN IMMEDIATE") });
  }
}

// SQLITE_CONSTRAINT_UNIQUE
const isDuplicate = error => error?.errcode === 2067;

module.exports = { Database, isDuplicate };
