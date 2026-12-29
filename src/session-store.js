const session = require("express-session");
const db = require("./db");

const MAX_AGE = 90 * 24 * 60 * 60 * 1000;
const read = db.prepare("SELECT sess FROM web_sessions WHERE sid=? AND expires_at>?");
const write = db.prepare("INSERT INTO web_sessions(sid,sess,expires_at) VALUES(?,?,?) ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess,expires_at=excluded.expires_at");
const extend = db.prepare("UPDATE web_sessions SET expires_at=? WHERE sid=?");
const remove = db.prepare("DELETE FROM web_sessions WHERE sid=?");
const expiry = sess => sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + MAX_AGE;

class SqliteStore extends session.Store {
  get(sid, done) {
    try { const row = read.get(sid, Date.now()); done(null, row ? JSON.parse(row.sess) : null); } catch (error) { done(error); }
  }
  set(sid, sess, done = () => {}) {
    try { write.run(sid, JSON.stringify(sess), expiry(sess)); done(null); } catch (error) { done(error); }
  }
  // Only the expiry: a slow request must not write back a session that was changed or ended meanwhile.
  touch(sid, sess, done = () => {}) {
    try { extend.run(expiry(sess), sid); done(null); } catch (error) { done(error); }
  }
  destroy(sid, done = () => {}) {
    try { remove.run(sid); done(null); } catch (error) { done(error); }
  }
}

const purgeExpired = () => db.prepare("DELETE FROM web_sessions WHERE expires_at<?").run(Date.now());
const endOwnerSessions = placeId => db.prepare("DELETE FROM web_sessions WHERE json_extract(sess,'$.placeId')=?").run(placeId);
const endStaffSessions = staffId => db.prepare("DELETE FROM web_sessions WHERE json_extract(sess,'$.staffId')=?").run(staffId);

module.exports = { SqliteStore, MAX_AGE, purgeExpired, endOwnerSessions, endStaffSessions };
