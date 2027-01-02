const fs = require("fs");
const path = require("path");
const { Database } = require("./sqlite");
const bcrypt = require("bcryptjs");
const config = require("./config");

for (const dir of [config.DATA_DIR, config.UPLOAD_DIR, config.EVIDENCE_DIR]) fs.mkdirSync(dir, { recursive: true });

const db = new Database(path.join(config.DATA_DIR, "playstation.db"));
db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
db.exec(`
CREATE TABLE IF NOT EXISTS places (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('playstation','cafe')),
 logo TEXT, username TEXT UNIQUE NOT NULL, email TEXT UNIQUE, phone TEXT UNIQUE, secondary_phone TEXT DEFAULT '',
 address TEXT DEFAULT '', description TEXT DEFAULT '', opening_hours TEXT DEFAULT '', maps_url TEXT DEFAULT '',
 social_url TEXT DEFAULT '', password_hash TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS rooms (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, name TEXT NOT NULL,
 hourly_price REAL NOT NULL CHECK(hourly_price>=0), status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','occupied')),
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_rooms_place ON rooms(place_id);
CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, email TEXT UNIQUE, password_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS customers (
 id INTEGER PRIMARY KEY, contact TEXT NOT NULL UNIQUE, contact_type TEXT NOT NULL CHECK(contact_type IN ('email','phone')),
 verified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS conversations (
 id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, place_id INTEGER NOT NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(customer_id, place_id),
 FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL, sender_type TEXT NOT NULL CHECK(sender_type IN ('customer','owner')),
 sender_id INTEGER NOT NULL, body TEXT NOT NULL, read_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id,id);
CREATE TABLE IF NOT EXISTS verification_codes (
 id INTEGER PRIMARY KEY, contact TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_verification_contact ON verification_codes(contact, created_at);
CREATE TABLE IF NOT EXISTS business_applications (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL UNIQUE, business_email TEXT NOT NULL,
 phone TEXT NOT NULL, address TEXT NOT NULL, maps_url TEXT DEFAULT '', social_url TEXT DEFAULT '',
 description TEXT DEFAULT '', evidence_json TEXT NOT NULL DEFAULT '[]', email_verified INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'pending_review' CHECK(status IN ('pending_review','needs_review','approved','rejected')),
 ai_score INTEGER, ai_result TEXT, admin_note TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS bookings (
 id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, place_id INTEGER NOT NULL, room_id INTEGER, room_name TEXT NOT NULL,
 customer_id INTEGER NOT NULL, customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL,
 start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, price REAL NOT NULL, note TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','rejected','cancelled','completed','no_show')),
 created_at INTEGER NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(room_id) REFERENCES rooms(id) ON DELETE SET NULL,
 FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_bookings_room ON bookings(room_id,start_at);
CREATE INDEX IF NOT EXISTS idx_bookings_place ON bookings(place_id,start_at);
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id,start_at);
CREATE TABLE IF NOT EXISTS play_sessions (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, room_id INTEGER, room_name TEXT NOT NULL, booking_id INTEGER,
 hourly_price REAL NOT NULL, planned_minutes INTEGER, started_at INTEGER NOT NULL, ended_at INTEGER,
 time_amount REAL, items_amount REAL, total REAL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(room_id) REFERENCES rooms(id) ON DELETE SET NULL,
 FOREIGN KEY(booking_id) REFERENCES bookings(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_session ON play_sessions(room_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_place ON play_sessions(place_id,ended_at);
CREATE TABLE IF NOT EXISTS session_items (
 id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL, name TEXT NOT NULL, price REAL NOT NULL, qty INTEGER NOT NULL,
 FOREIGN KEY(session_id) REFERENCES play_sessions(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS reviews (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, author TEXT NOT NULL,
 rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), comment TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
 UNIQUE(place_id,customer_id),
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS place_photos (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, url TEXT NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS menu_items (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, name TEXT NOT NULL, price REAL NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tournaments (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, title TEXT NOT NULL, game TEXT NOT NULL, starts_at INTEGER NOT NULL,
 fee REAL NOT NULL, prize TEXT NOT NULL DEFAULT '', max_players INTEGER NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tournament_players (
 id INTEGER PRIMARY KEY, tournament_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL,
 UNIQUE(tournament_id,customer_id),
 FOREIGN KEY(tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE,
 FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS stock_moves (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, item_id INTEGER, item_name TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('purchase','sale','return','count','waste','used')),
 qty REAL NOT NULL, unit_cost REAL, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(item_id) REFERENCES menu_items(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_moves_place ON stock_moves(place_id,at);
CREATE INDEX IF NOT EXISTS idx_moves_item ON stock_moves(item_id,id);
CREATE TABLE IF NOT EXISTS purchases (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, item_id INTEGER, item_name TEXT NOT NULL, supplier TEXT NOT NULL DEFAULT '',
 qty REAL NOT NULL, total REAL NOT NULL, on_date TEXT NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(item_id) REFERENCES menu_items(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_purchases_place ON purchases(place_id,on_date);
CREATE TABLE IF NOT EXISTS cash_entries (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('income','expense')),
 category TEXT NOT NULL, amount REAL NOT NULL, note TEXT NOT NULL DEFAULT '', on_date TEXT NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_entries_place ON cash_entries(place_id,on_date);
CREATE TABLE IF NOT EXISTS counter_sales (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, item_id INTEGER, name TEXT NOT NULL, price REAL NOT NULL, qty INTEGER NOT NULL,
 unit_cost REAL, stocked INTEGER NOT NULL DEFAULT 0, sold_at INTEGER NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(item_id) REFERENCES menu_items(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_counter_sales_place ON counter_sales(place_id,sold_at);
CREATE TABLE IF NOT EXISTS debt_people (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
 UNIQUE(place_id,name),
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS debt_moves (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, person_id INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('session','sale','manual','payment')),
 amount REAL NOT NULL CHECK(amount>0), note TEXT NOT NULL DEFAULT '', sale_id INTEGER, at INTEGER NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(person_id) REFERENCES debt_people(id) ON DELETE CASCADE,
 FOREIGN KEY(sale_id) REFERENCES counter_sales(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_debt_moves_person ON debt_moves(person_id,id);
CREATE INDEX IF NOT EXISTS idx_debt_moves_place ON debt_moves(place_id,at);
CREATE TABLE IF NOT EXISTS staff (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS shifts (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, staff_id INTEGER, name TEXT NOT NULL, opened_at INTEGER NOT NULL, opening REAL NOT NULL,
 closed_at INTEGER, closed_by TEXT, expected REAL, counted REAL, note TEXT NOT NULL DEFAULT '', summary TEXT,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(staff_id) REFERENCES staff(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_shift ON shifts(place_id) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS drawer_moves (
 id INTEGER PRIMARY KEY, shift_id INTEGER NOT NULL, amount REAL NOT NULL, note TEXT NOT NULL DEFAULT '', by_name TEXT NOT NULL, at INTEGER NOT NULL,
 FOREIGN KEY(shift_id) REFERENCES shifts(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS price_rules (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, name TEXT NOT NULL, days TEXT NOT NULL, from_minute INTEGER NOT NULL, to_minute INTEGER NOT NULL, percent INTEGER NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS loyalty_members (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, phone TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', customer_id INTEGER,
 UNIQUE(place_id,phone),
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS loyalty_moves (
 id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL, session_id INTEGER, kind TEXT NOT NULL CHECK(kind IN ('play','gift','manual')), minutes INTEGER NOT NULL, at INTEGER NOT NULL,
 FOREIGN KEY(member_id) REFERENCES loyalty_members(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_loyalty_moves ON loyalty_moves(member_id);
CREATE TABLE IF NOT EXISTS table_orders (
 id INTEGER PRIMARY KEY, key TEXT NOT NULL, place_id INTEGER NOT NULL, room_id INTEGER, room_name TEXT NOT NULL, items TEXT NOT NULL, total REAL NOT NULL, note TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')), created_at INTEGER NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(room_id) REFERENCES rooms(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_table_orders ON table_orders(place_id,status,created_at);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS push_devices (
 id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
 FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS favorites (
 customer_id INTEGER NOT NULL, place_id INTEGER NOT NULL, PRIMARY KEY(customer_id,place_id),
 FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS waitlist (
 id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, place_id INTEGER NOT NULL, room_id INTEGER NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, created_at INTEGER NOT NULL, notified_at INTEGER,
 UNIQUE(customer_id,room_id,start_at),
 FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(room_id) REFERENCES rooms(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS packages (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, name TEXT NOT NULL, price REAL NOT NULL, hours REAL, days INTEGER,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS package_sales (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, guest_name TEXT NOT NULL DEFAULT '', minutes INTEGER, price REAL NOT NULL,
 paid_by TEXT NOT NULL, by_name TEXT NOT NULL DEFAULT '', entry_id INTEGER, sold_at INTEGER NOT NULL, expires_at INTEGER,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_package_sales ON package_sales(place_id,phone);
CREATE TABLE IF NOT EXISTS coupons (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, code TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('percent','amount')), value REAL NOT NULL,
 until TEXT NOT NULL DEFAULT '', max_uses INTEGER, once INTEGER NOT NULL DEFAULT 0,
 UNIQUE(place_id,code),
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS faults (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, room_id INTEGER, room_name TEXT NOT NULL, title TEXT NOT NULL, out INTEGER NOT NULL DEFAULT 0,
 by_name TEXT NOT NULL, opened_at INTEGER NOT NULL, fixed_at INTEGER, fixed_by TEXT, fix_note TEXT NOT NULL DEFAULT '', cost REAL NOT NULL DEFAULT 0,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(room_id) REFERENCES rooms(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_faults ON faults(place_id,fixed_at);
CREATE TABLE IF NOT EXISTS upkeep (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, room_id INTEGER NOT NULL, name TEXT NOT NULL, every_days INTEGER NOT NULL DEFAULT 0, next_on TEXT NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(room_id) REFERENCES rooms(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS complaints (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', about TEXT NOT NULL, body TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','working','solved')), reply TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, answered_at INTEGER,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE,
 FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_complaints ON complaints(place_id,status);
CREATE TABLE IF NOT EXISTS stock_counts (
 id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL,
 FOREIGN KEY(place_id) REFERENCES places(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS stock_count_lines (
 id INTEGER PRIMARY KEY, count_id INTEGER NOT NULL, item_name TEXT NOT NULL, expected REAL, counted REAL NOT NULL, unit_cost REAL,
 FOREIGN KEY(count_id) REFERENCES stock_counts(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS sponsors (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, logo TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '', main INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS contact_requests (
 id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('job','sponsor')), name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
 subject TEXT NOT NULL DEFAULT '', area TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, link TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS web_sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires_at INTEGER NOT NULL);
`);

// Databases created by earlier versions gain the newer columns here; nothing is dropped.
function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(c => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
for (const column of ["email", "phone"]) ensureColumn("places", column, "TEXT");
for (const column of ["secondary_phone", "address", "description", "opening_hours", "maps_url", "social_url", "governorate", "area", "closed_days"]) {
  ensureColumn("places", column, "TEXT DEFAULT ''");
}
ensureColumn("places", "open_minute", "INTEGER");
ensureColumn("places", "close_minute", "INTEGER");
// Dates with their own hours, as JSON: [{from,to,open,close,label}]. open and close are empty when the place is closed. Read by src/time.js.
ensureColumn("places", "special_days", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("places", "booking_enabled", "INTEGER NOT NULL DEFAULT 1");
ensureColumn("places", "suspended", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("places", "verified_email", "TEXT DEFAULT ''"); // confirmed by a code, so it is asked for once
ensureColumn("rooms", "console_type", "TEXT DEFAULT 'PS5'");
ensureColumn("rooms", "controllers", "INTEGER NOT NULL DEFAULT 2");
// Two players and a full team often pay different rates. Empty: the room has one price.
ensureColumn("rooms", "multi_price", "REAL");
ensureColumn("rooms", "qr_token", "TEXT"); // the secret in the table's QR link; empty until the owner opens the codes
// What the owner answers under a rating. A rating changed after that keeps the answer, and the owner is told.
ensureColumn("reviews", "reply", "TEXT NOT NULL DEFAULT ''");
ensureColumn("reviews", "replied_at", "INTEGER");
ensureColumn("bookings", "reminded", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("places", "lat", "REAL"); // set by the owner standing at the place; empty: taken from the map link when it has them
ensureColumn("places", "lng", "REAL");
ensureColumn("bookings", "mode", "TEXT NOT NULL DEFAULT 'single'");
ensureColumn("play_sessions", "mode", "TEXT NOT NULL DEFAULT 'single'");
// When the rate changes mid-session, carried keeps what was played before rate_since. Empty: one rate since the start.
ensureColumn("play_sessions", "carried", "REAL NOT NULL DEFAULT 0");
ensureColumn("play_sessions", "rate_since", "INTEGER");
ensureColumn("places", "offer", "TEXT NOT NULL DEFAULT ''");
ensureColumn("places", "offer_until", "TEXT NOT NULL DEFAULT ''"); // the last business day it shows; empty: until removed
// What a shift's drawer needs: how it was paid, how much went on the ledger, who did it, and which entries came out of the drawer.
for (const table of ["play_sessions", "counter_sales", "debt_moves"]) {
  ensureColumn(table, "paid_by", "TEXT NOT NULL DEFAULT 'cash'");
  ensureColumn(table, "by_name", "TEXT NOT NULL DEFAULT ''");
}
ensureColumn("play_sessions", "debt", "REAL NOT NULL DEFAULT 0");
ensureColumn("counter_sales", "debt", "REAL NOT NULL DEFAULT 0");
for (const table of ["cash_entries", "purchases"]) ensureColumn(table, "shift_id", "INTEGER REFERENCES shifts(id) ON DELETE SET NULL");
ensureColumn("play_sessions", "rules", "TEXT"); // the price rules as they were at the start, so editing them never changes a running bill
ensureColumn("play_sessions", "guest_phone", "TEXT NOT NULL DEFAULT ''");
ensureColumn("play_sessions", "gift", "REAL NOT NULL DEFAULT 0"); // what a free loyalty hour took off
// The secret in the TV screen's link, and the owner's message on it.
ensureColumn("places", "screen_token", "TEXT");
ensureColumn("places", "screen_note", "TEXT NOT NULL DEFAULT ''");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_places_screen ON places(screen_token)");
// Bookings made together share a group.
ensureColumn("bookings", "group_id", "TEXT");
ensureColumn("bookings", "by_place", "INTEGER NOT NULL DEFAULT 0"); // written down by the place for someone who called; it has no customer account
// How much of the play time a package covered, and what a coupon took off.
ensureColumn("play_sessions", "package_sale_id", "INTEGER REFERENCES package_sales(id) ON DELETE SET NULL");
ensureColumn("play_sessions", "package_minutes", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("play_sessions", "package_value", "REAL NOT NULL DEFAULT 0");
ensureColumn("play_sessions", "coupon_id", "INTEGER REFERENCES coupons(id) ON DELETE SET NULL");
ensureColumn("play_sessions", "coupon_off", "REAL NOT NULL DEFAULT 0");
ensureColumn("bookings", "coupon_id", "INTEGER REFERENCES coupons(id) ON DELETE SET NULL");
ensureColumn("bookings", "coupon_phone", "TEXT NOT NULL DEFAULT ''");
ensureColumn("places", "loyalty_hours", "INTEGER NOT NULL DEFAULT 0"); // 0: no loyalty hours
ensureColumn("customers", "name", "TEXT DEFAULT ''");
ensureColumn("customers", "phone", "TEXT DEFAULT ''");
ensureColumn("admins", "email", "TEXT");
ensureColumn("business_applications", "decision_token_hash", "TEXT");
ensureColumn("business_applications", "decision_token_expires", "INTEGER");
// stock is empty until the item is first bought or counted; cost is empty while unknown. Items not for sale are raw materials.
ensureColumn("menu_items", "stock", "REAL");
ensureColumn("menu_items", "cost", "REAL");
ensureColumn("menu_items", "min_stock", "REAL NOT NULL DEFAULT 0");
ensureColumn("menu_items", "unit", "TEXT NOT NULL DEFAULT ''");
ensureColumn("menu_items", "for_sale", "INTEGER NOT NULL DEFAULT 1");
ensureColumn("session_items", "item_id", "INTEGER REFERENCES menu_items(id) ON DELETE SET NULL");
ensureColumn("session_items", "unit_cost", "REAL");
ensureColumn("session_items", "stocked", "INTEGER NOT NULL DEFAULT 0");

// Earlier versions kept evidence photos under public/, where anyone with the link could open them.
const legacyEvidence = path.join(config.UPLOAD_DIR, "business");
if (fs.existsSync(legacyEvidence)) {
  for (const file of fs.readdirSync(legacyEvidence)) {
    fs.copyFileSync(path.join(legacyEvidence, file), path.join(config.EVIDENCE_DIR, file));
    fs.unlinkSync(path.join(legacyEvidence, file));
  }
  fs.rmdirSync(legacyEvidence);
}

if (config.adminPassword) {
  if (!config.adminEmail) throw new Error("ADMIN_EMAIL is required.");
  const matches = db.prepare("SELECT id,password_hash FROM admins WHERE username=? OR lower(email)=?").all(config.adminUsername, config.adminEmail);
  if (matches.length > 1) throw new Error("Multiple admin accounts match the configured credentials.");
  const hash = matches[0] && bcrypt.compareSync(config.adminPassword, matches[0].password_hash)
    ? matches[0].password_hash
    : bcrypt.hashSync(config.adminPassword, 12);
  if (matches.length) db.prepare("UPDATE admins SET username=?,email=?,password_hash=? WHERE id=?").run(config.adminUsername, config.adminEmail, hash, matches[0].id);
  else db.prepare("INSERT INTO admins(username,email,password_hash) VALUES(?,?,?)").run(config.adminUsername, config.adminEmail, hash);
}

module.exports = db;
