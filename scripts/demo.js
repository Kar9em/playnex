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
const { addDays, businessDate } = require("../src/time");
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
const has = db.prepare("UPDATE rooms SET features=? WHERE id=?");
["private,ac,screen,netflix", "private,ac", "ac", "", "ac", "", "private,ac,screen,bein", "", "ac"].forEach((features, i) => has.run(features, roomIds[i]));
db.prepare("UPDATE places SET show_free=1 WHERE id IN (1,3)").run();
db.prepare("INSERT INTO rooms(place_id,name,console_type,controllers,hourly_price,features) VALUES(3,'روم VR','VR',1,120,'private,ac'),(2,'ركن الـ PC','PC',1,30,'')").run();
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
for (const place of [1, 2]) db.prepare("INSERT INTO reviews(place_id,customer_id,author,rating,comment,created_at) VALUES(?,?,'عميل',4,'تقييم تجريبي.',?)").run(place, customer, now);

const today = businessDate(now);
const item = db.prepare("INSERT INTO menu_items(place_id,name,price,cost,stock,min_stock,unit,for_sale) VALUES(1,?,?,?,?,?,?,?)");
for (const row of [["شاي", 15, 4, null, 0, "", 1], ["قهوة", 25, 8, null, 0, "", 1], ["بيبسي", 20, 12, 30, 10, "علبة", 1], ["شيبسي", 15, 9, 4, 6, "كيس", 1], ["ساندوتش", 40, null, null, 0, "", 1], ["سكر", 0, 32, 3.5, 1, "كيلو", 0]]) item.run(...row);
const played = db.prepare("INSERT INTO play_sessions(place_id,room_id,room_name,hourly_price,started_at,ended_at,time_amount,items_amount,total) VALUES(1,?,?,60,?,?,?,?,?)");
const ordered = db.prepare("INSERT INTO session_items(session_id,item_id,name,price,qty,unit_cost,stocked) VALUES(?,?,?,?,?,?,0)");
const entry = db.prepare("INSERT INTO cash_entries(place_id,kind,category,amount,note,on_date) VALUES(1,?,?,?,?,?)");
for (let day = 0; day < 20; day++) for (let n = 0; n < 2 + day % 3; n++) {
  const end = now - day * 24 * HOUR - (n * 2 + 1) * HOUR, hours = 1 + n % 3, room = n % 4, food = 20 * (1 + n % 2);
  const id = played.run(roomIds[room], places[0][7][room][0], end - hours * HOUR, end, hours * 60, food, hours * 60 + food).lastInsertRowid;
  ordered.run(id, 3, "بيبسي", 20, 1 + n % 2, 12);
}
// Customers known by their number: a regular, one who stopped coming, and one who missed a booking.
const guestAt = db.prepare("INSERT INTO play_sessions(place_id,room_id,room_name,hourly_price,started_at,ended_at,time_amount,items_amount,total,guest_phone) VALUES(1,?,'روم 2',80,?,?,160,0,160,?)");
for (const [phone, name, days] of [["01000000021", "عميل دايم", [1, 4, 8, 15, 22]], ["01000000022", "عميل غايب", [45, 52]]]) {
  for (const day of days) guestAt.run(roomIds[1], now - day * 24 * HOUR, now - day * 24 * HOUR + 2 * HOUR, phone);
  db.prepare("INSERT INTO loyalty_members(place_id,phone,name) VALUES(1,?,?)").run(phone, name);
}
book(roomIds[1], "عميل تجريبي", nextHour - 96 * HOUR, "no_show");
for (const [kind, category, amount, note, days] of [["expense", "إيجار", 3000, "", 15], ["expense", "كهرباء", 450, "", 6], ["expense", "مرتبات", 800, "وردية الأسبوع", 2], ["income", "اشتراكات بطولات", 400, "بطولة تجريبية", 3]]) entry.run(kind, category, amount, note, addDays(today, -days));
for (const [id, name, qty, total, days] of [[3, "بيبسي", 48, 576, 9], [4, "شيبسي", 24, 216, 4], [6, "سكر", 5, 160, 4]]) db.prepare("INSERT INTO purchases(place_id,item_id,item_name,supplier,qty,total,on_date) VALUES(1,?,?,'مورّد تجريبي',?,?,?)").run(id, name, qty, total, addDays(today, -days));
db.prepare("INSERT INTO tournaments(place_id,title,game,starts_at,fee,prize,max_players) VALUES(1,'بطولة تجريبية','لعبة كورة',?,50,'جايزة تجريبية',16)").run(nextHour + 72 * HOUR);
db.prepare("INSERT INTO staff(place_id,name,username,password_hash,created_at) VALUES(1,'موظف تجريبي','staff',?,?)").run(password, now);
db.prepare("INSERT INTO packages(place_id,name,price,hours,days) VALUES(1,'باقة 5 ساعات',250,5,60),(1,'اشتراك شهري',900,NULL,30)").run();
db.prepare("INSERT INTO package_sales(place_id,name,phone,guest_name,minutes,price,paid_by,entry_id,sold_at,expires_at) VALUES(1,'باقة 5 ساعات','01000000000','عميل تجريبي',300,250,'cash',?,?,?)").run(entry.run("income", "كروت وعضويات", 250, "باقة 5 ساعات", today).lastInsertRowid, now, now + 60 * 24 * HOUR);
db.prepare("INSERT INTO coupons(place_id,code,kind,value,once) VALUES(1,'DEMO20','percent',20,1)").run();
db.prepare("INSERT INTO faults(place_id,room_id,room_name,title,out,by_name,opened_at) VALUES(1,?,'الصالة','الدراع التاني مش بيشحن',1,'موظف تجريبي',?)").run(roomIds[3], now - 5 * HOUR);
db.prepare("INSERT INTO upkeep(place_id,room_id,name,every_days,next_on) VALUES(1,?,'تنضيف من التراب',90,?)").run(roomIds[0], today);
db.prepare("INSERT INTO complaints(place_id,customer_id,name,about,body,created_at) VALUES(1,?,'عميل تجريبي','النضافة','شكوى تجريبية: الدراعات محتاجة تنضيف.',?)").run(customer, now - 2 * HOUR);

console.log("Demo data only. Password for every account: demo-1234\n  owner: demo   staff: staff   admin: admin@demo.test   customer: customer@demo.test (the code shows on screen)");
require("../server");
