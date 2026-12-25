const db = require("./db");
const { hash, newCode, fail } = require("./util");
const { deliverCode } = require("./mail");

const LIFETIME = 5 * 60000;

/** purpose keeps a code sent for one thing (sign-in, password reset, business email) from working for another. */
async function sendCode(purpose, contact) {
  const key = purpose + contact;
  const recent = db.prepare("SELECT created_at FROM verification_codes WHERE contact=? ORDER BY id DESC LIMIT 1").get(key);
  if (recent && Date.now() - recent.created_at < 60000) fail(429, "انتظر دقيقة قبل طلب رمز جديد.");
  const code = newCode(), now = Date.now();
  const id = db.prepare("INSERT INTO verification_codes(contact,code_hash,expires_at,created_at) VALUES(?,?,?,?)").run(key, hash(code), now + LIFETIME, now).lastInsertRowid;
  try {
    return await deliverCode(contact, code);
  } catch (error) {
    // Without this the person would wait a minute for a code that never left.
    db.prepare("DELETE FROM verification_codes WHERE id=?").run(id);
    console.error("Code delivery:", error.message);
    fail(503, "تعذر إرسال البريد دلوقتي. حاول بعد شوية.");
  }
}

function checkCode(purpose, contact, code) {
  if (!/^\d{6}$/.test(code)) fail(400, "اكتب الرمز المكوّن من 6 أرقام.");
  const row = db.prepare("SELECT * FROM verification_codes WHERE contact=? AND used_at IS NULL ORDER BY id DESC LIMIT 1").get(purpose + contact);
  if (!row || row.expires_at < Date.now()) fail(400, "الرمز منتهي أو غير موجود. اطلب رمزاً جديداً.");
  if (row.attempts >= 5) fail(429, "تم تجاوز عدد المحاولات. اطلب رمزاً جديداً.");
  if (row.code_hash !== hash(code)) {
    db.prepare("UPDATE verification_codes SET attempts=attempts+1 WHERE id=?").run(row.id);
    fail(400, "رمز التحقق غير صحيح.");
  }
  db.prepare("UPDATE verification_codes SET used_at=? WHERE id=?").run(Date.now(), row.id);
}

module.exports = { sendCode, checkCode };
