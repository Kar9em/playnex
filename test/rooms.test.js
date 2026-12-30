const test = require("node:test");
const assert = require("node:assert/strict");
const { place, client, ok } = require("./site");

test("rooms list what they have, and only known things", async () => {
  const owner = await place("features"), guest = client();
  const room = ok(await owner("POST", "/api/rooms", { name: "VIP", console_type: "VR", controllers: 1, hourly_price: 90, features: ["netflix", "private", "<b>"] }), 201);
  assert.equal(room.features, "private,netflix");
  assert.equal(ok(await owner("PUT", `/api/rooms/${room.id}`, { hourly_price: 95 })).features, "private,netflix", "kept when not sent");
  assert.equal(ok(await guest("GET", `/api/places/${owner.id}`)).rooms[0].features, "private,netflix");
  assert.equal(ok(await owner("PUT", `/api/rooms/${room.id}`, { features: [] })).features, "");
  assert.equal((await owner("GET", "/api/owner/backup.xlsx")).status, 200);
});

test("visitors see free rooms only where the owner shows them", async () => {
  const owner = await place("freenow"), guest = client();
  const add = async name => ok(await owner("POST", "/api/rooms", { name, console_type: "PS5", controllers: 2, hourly_price: 50 }), 201).id;
  const one = await add("1"), two = await add("2");
  const seen = async () => [ok(await guest("GET", `/api/places/${owner.id}`)), ok(await guest("GET", "/api/places")).find(p => p.id === owner.id)].map(p => { assert.ok(p.rooms.every(r => !("status" in r))); return p.free_rooms; });
  assert.deepEqual(await seen(), [null, null]);
  const me = ok(await owner("GET", "/api/me"));
  ok(await owner("PUT", "/api/place", { name: me.name, phone: me.phone, open_time: "00:00", close_time: "00:00", closed_days: [], booking_enabled: true, show_free: true }));
  assert.deepEqual(await seen(), [[one, two], [one, two]]);
  const started = await owner("POST", `/api/rooms/${one}/session`, {});
  assert.ok(started.status < 300, JSON.stringify(started.data));
  assert.deepEqual(await seen(), [[two], [two]]);
  ok(await owner("POST", "/api/owner/faults", { room: two, title: "عطل", out: true }), 201);
  assert.deepEqual(await seen(), [[], []]);
});

test("the home page carries its questions for visitors and search engines", async () => {
  const guest = client(), { faq } = ok(await guest("GET", "/api/meta")), home = ok(await guest("GET", "/"));
  assert.ok(faq.length && faq.every(f => home.includes(f.q)) && home.includes('"FAQPage"'));
});
