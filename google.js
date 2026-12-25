const crypto = require("crypto");
const { fail } = require("./util");

const CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || "").trim();
const KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
let keys = [], keysUntil = 0;

async function keyFor(kid) {
  // An unknown key id usually means Google has rotated its keys.
  if (Date.now() > keysUntil || !keys.some(k => k.kid === kid)) {
    const response = await fetch(KEYS_URL, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Google keys answered ${response.status}`);
    keys = (await response.json()).keys;
    keysUntil = Date.now() + 3600000;
  }
  return keys.find(k => k.kid === kid);
}

const decode = part => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

/** Checks the ID token as Google documents it: signature, issuer, audience, expiry. Returns the person's email and name. */
async function verify(credential) {
  const parts = String(credential || "").split(".");
  let header, claims;
  try { header = decode(parts[0]); claims = decode(parts[1]); } catch { fail(400, "الدخول بجوجل ما كملش. حاول تاني."); }
  let key;
  try { key = await keyFor(header.kid); } catch (error) { console.error("Google sign-in:", error.message); fail(503, "تعذر الاتصال بجوجل. استخدم رمز البريد."); }
  const signed = parts.length === 3 && header.alg === "RS256" && key && crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`),
    crypto.createPublicKey({ key, format: "jwk" }), Buffer.from(parts[2], "base64url"));
  if (!signed || !["accounts.google.com", "https://accounts.google.com"].includes(claims.iss) || claims.aud !== CLIENT_ID || !(claims.exp * 1000 > Date.now())) {
    fail(401, "الدخول بجوجل ما كملش. حاول تاني.");
  }
  const email = String(claims.email || "").toLowerCase();
  // For other addresses Google may have checked ownership long ago, so those people prove it with a code.
  if (!claims.email_verified || !(email.endsWith("@gmail.com") || claims.hd)) fail(403, "البريد ده مش Gmail. ادخل برمز البريد بدل كده.");
  return { email, name: String(claims.given_name || claims.name || "").trim().slice(0, 60) };
}

module.exports = { CLIENT_ID, verify };
