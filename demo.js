// Runs the site with sample data in its own folder. Nothing here touches the real database.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const dir = path.join(__dirname, "..", "data-demo");
fs.rmSync(dir, { recursive: true, force: true });
Object.assign(process.env, {
  NODE_ENV: "development", DATA_DIR: dir, UPLOAD_DIR: path.join(dir, "uploads"), PORT: process.env.PORT || "3000", SESSION_SECRET: crypto.randomBytes(48).toString("hex"),
  DEV_SHOW_OTP: "true", ADMIN_USERNAME: "admin", ADMIN_EMAIL: "admin@demo.test", ADMIN_PASSWORD: "demo-1234", SMTP_HOST: "", MAIL_RELAY_URL: "", GEMINI_API_KEY: "", GOOGLE_CLIENT_ID: "", APP_BASE_URL: ""
});
const db = require("../src/db");
const password = require("bcryptjs").hashSync("demo-1234", 10);
const HOUR = 3600000, now = Date.now();

const places = [
  ["مكان تجريبي 1", "playstation", "demo", "القاهرة", "مدينة نصر", 720, 120, [["روم 1", "PS5", 2, 60], ["روم 2", "PS5", 4, 80], ["روم 3", "PS4", 2, 40], ["الصالة", "PS4", 4, 35]]],
  ["مكان تجريبي 2", "cafe", "demo2", "الجيزة", "الدقي", 0, 0, [["ترابيزة 1", "PS5", 2, 50], ["ترابيزة 2", "PS4", 2, 35]]],
  ["مكان تجريبي 3", "playstation", "demo3", "الإسكندرية", "سموحة", 600, 60, [["VIP", "PS5", 4, 100], ["روم 2", "PS3", 2, 20], ["روم 3", "PS4", 2, 45]]]
];
const roomIds = [];
places.forEach(([name, type, username, governorate, area, open, close, rooms], i) => {
  const id = db.prepare("INSERT INTO places(name,type,username,email,phone,password_hash,governorate,area,address,description,open_minute,close_minute) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(name, type, username, `${username}@demo.test`, `0100000000${i}`, password, governorate, area, "عنوان تجريبي", "بيانات تجريبية لعرض شكل الموقع.", open, close).lastInsertRowid;
  for (const [room, device, controllers, price] of rooms) roomIds.push(db.prepare("INSERT INTO rooms(place_id,name,console_type,controllers,hourly_price) VALUES(?,?,?,?,?)").run(id, room, device, controllers, price).lastInsertRowid);
  db.prepare("INSERT INTO business_applications(place_id,business_email,phone,address,status) VALUES(?,?,?,?,'approved')").run(id, `${username}@demo.test`, "", "");
});
const customer = db.prepare("INSERT INTO customers(contact,contact_type,name,phone) VALUES('customer@demo.test','email','عميل تجريبي','01000000000')").run().lastInsertRowid;
const nextHour = Math.ceil(now / HOUR) * HOUR;
const book = (room, name, start, status) => db.prepare("INSERT INTO bookings(code,place_id,room_id,room_name,customer_id,customer_name,customer_phone,start_at,end_at,price,status,created_at) VALUES(?,1,?,?,?,?,'01000000000',?,?,120,?,?)")
  .run(crypto.randomBytes(4).toString("hex").toUpperCase(), room, `روم ${room}`, customer, name, start, start + 2 * HOUR, status, now);
book(roomIds[1], "عميل تجريبي", nextHour + HOUR, "confirmed");
book(roomIds[2], "عميل تجريبي", nextHour + 24 * HOUR, "pending");
book(roomIds[0], "عميل تجريبي", nextHour - 48 * HOUR, "completed");
const live = db.prepare("INSERT INTO play_sessions(place_id,room_id,room_name,hourly_price,planned_minutes,started_at) VALUES(1,?,'روم 1',60,120,?)").run(roomIds[0], now - 47 * 60000).lastInsertRowid;
db.prepare("INSERT INTO session_items(session_id,name,price,qty) VALUES(?,'شاي',15,2)").run(live);
db.prepare("UPDATE rooms SET status='occupied' WHERE id=?").run(roomIds[0]);
db.prepare("INSERT INTO reviews(place_id,customer_id,author,rating,comment,created_at) VALUES(2,?,'عميل',4,'تقييم تجريبي.',?)").run(customer, now);

for (const [name, price] of [["شاي", 15], ["قهوة", 25], ["بيبسي", 20]]) db.prepare("INSERT INTO menu_items(place_id,name,price) VALUES(1,?,?)").run(name, price);
db.prepare("INSERT INTO tournaments(place_id,title,game,starts_at,fee,prize,max_players) VALUES(1,'بطولة تجريبية','لعبة كورة',?,50,'جايزة تجريبية',16)").run(nextHour + 72 * HOUR);

console.log("Demo data only. Password for every account: demo-1234\n  owner: demo   admin: admin@demo.test   customer: customer@demo.test (the code shows on screen)");
require("../server");
