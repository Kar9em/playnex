const router = require("express").Router();
const { listPlaces, listedPlace, placeDetails, GOVERNORATES, CONSOLES } = require("../places");
const { bookableDays, slots, readRequest, together } = require("../bookings");
const { CLIENT_ID } = require("../google");
const faq = require("../faq");
const { fail, wrap } = require("../util");

router.get("/meta", (_req, res) => res.json({ governorates: GOVERNORATES, consoles: CONSOLES, googleClientId: CLIENT_ID, faq }));
router.get("/places", (_req, res) => res.json(listPlaces()));
router.get("/places/:id", wrap((req, res) => res.json(placeDetails(req.params.id) || fail(404, "المكان غير موجود."))));
router.get("/places/:id/availability", wrap((req, res) => {
  const place = listedPlace(req.params.id) || fail(404, "المكان غير موجود.");
  if (!place.booking_enabled) fail(409, "المكان ده مش بيستقبل حجوزات من الموقع دلوقتي.");
  if (place.open_minute === null) fail(409, "المكان لسه ما حددش مواعيد الحجز. كلّمه مباشرة.");
  const days = bookableDays(place);
  if (!req.query.date) return res.json({ days, slots: [] });
  const { room, date, hours } = readRequest(place, req.query);
  res.json({ days, slots: slots(place, room, date, hours), ...(req.query.start ? { together: together(place, req.query) } : {}) });
}));

module.exports = router;
