const router = require("express").Router();
const db = require("../db");
const { appBaseUrl } = require("../config");
const { newToken, placeOf, screen } = require("../screen");
const { svgOf } = require("./table");
const { clean, fail, wrap, limit, owner } = require("../util");

router.get("/tv/:token", limit("tv", 120, 60000), wrap((req, res) => {
  const place = placeOf(req.params.token) || fail(404, "اللينك ده اتغيّر. هات الجديد من لوحة التحكم.");
  res.json({ ...screen(place), qr: svgOf(`${appBaseUrl}/place/${place.id}`) });
}));
router.get("/owner/screen", owner, (req, res) => {
  const { placeId } = req.session;
  db.prepare("UPDATE places SET screen_token=? WHERE id=? AND screen_token IS NULL").run(newToken(), placeId);
  const { screen_token, screen_note } = db.prepare("SELECT screen_token,screen_note FROM places WHERE id=?").get(placeId), url = `${appBaseUrl}/tv/${screen_token}`;
  res.json({ url, note: screen_note });
});
router.put("/owner/screen", owner, (req, res) => {
  db.prepare("UPDATE places SET screen_note=? WHERE id=?").run(clean(req.body.note).slice(0, 120), req.session.placeId);
  res.json({ success: true });
});
router.post("/owner/screen/renew", owner, (req, res) => {
  db.prepare("UPDATE places SET screen_token=? WHERE id=?").run(newToken(), req.session.placeId);
  res.json({ success: true });
});

module.exports = router;
