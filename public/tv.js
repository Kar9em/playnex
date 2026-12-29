/* The place's TV page. Written in old JavaScript on purpose: many TVs carry a browser from 2018 and never update it. */
(function () {
  var token = location.pathname.split("/").pop(), data = null, gap = 0, slide = 0, build = "", source = null, drawnSlide = "";
  var byId = function (id) { return document.getElementById(id); };
  var esc = function (text) { return String(text === null || text === undefined ? "" : text).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var time = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" });
  var clock = function (ms) { return time.format(new Date(ms)); };

  function drawRooms() {
    var n = data.rooms.length, columns = n <= 3 ? 1 : n <= 8 ? 2 : n <= 15 ? 3 : 4;
    byId("rooms").style.gridTemplateColumns = "repeat(" + columns + ", minmax(0, 1fr))";
    byId("rooms").className = n > 8 ? "many" : "";
    byId("rooms").innerHTML = data.rooms.map(function (r) {
      var state = r.state === "free" ? "فاضية" : r.state === "care" ? "في الصيانة" : r.state === "booked" ? "محجوزة " + clock(r.until) : r.until ? "مشغولة لحد " + clock(r.until) : "مشغولة";
      return '<div class="room ' + r.state + '"><h2>' + esc(r.name) + (r.device ? ' <bdi class="device">' + esc(r.device) + "</bdi>" : "") + '</h2><p class="state">' + state + '</p><p class="price">' + (r.rate ? esc(r.rate) + ": " : "") + r.price + " جنيه للساعة" + (r.multi === null ? "" : "، مالتي " + r.multi) + "</p></div>";
    }).join("");
  }
  function drawSlide() {
    if (!data) return;
    var s = data.slides[slide % (data.slides.length || 1)], html = s ? "<h2>" + esc(s.title) + "</h2>" + s.lines.map(function (l) { return "<p>" + esc(l) + "</p>"; }).join("") : "<h2>نورتنا!</h2>";
    if (html !== drawnSlide) byId("slide").innerHTML = drawnSlide = html;
  }
  function problem(text) { byId("problem").hidden = !text; byId("problem").textContent = text; }
  function load() {
    return fetch("/api/tv/" + encodeURIComponent(token)).then(function (res) { return res.json().then(function (body) { return { ok: res.ok, status: res.status, body: body }; }); }).then(function (answer) {
      if (!answer.ok) { if (answer.status === 404) byId("rooms").innerHTML = ""; return problem(answer.body.error); }
      problem("");
      data = answer.body; gap = data.now - Date.now();
      document.title = data.place.name + " | Pausa";
      byId("place").innerHTML = (data.place.logo ? '<img src="' + esc(data.place.logo) + '" alt="">' : "") + "<h1>" + esc(data.place.name) + "</h1>";
      if (byId("book").hidden) { byId("qr").innerHTML = data.qr; byId("book").hidden = false; }
      drawRooms(); drawSlide(); tick();
    }).catch(function () { problem("النت فاصل. الشاشة هترجع لوحدها."); });
  }
  function tick() { byId("clock").textContent = clock(Date.now() + gap); }
  /* The signal that something changed. The page also asks by itself, in case the TV drops the connection. */
  function connect() {
    if (!window.EventSource || (source && source.readyState !== 2)) return;
    source = new EventSource("/api/live?watch=tv-" + encodeURIComponent(token));
    source.onmessage = function () { setTimeout(load, 300); };
    source.addEventListener("build", function (event) { if (build && build !== event.data) location.reload(); build = event.data; });
  }
  load(); connect();
  setInterval(function () { load(); connect(); }, 30000);
  setInterval(tick, 1000);
  setInterval(function () { slide++; drawSlide(); }, 9000);
  /* Keeps the TV or tablet from sleeping, where the browser can. */
  function awake() { if (navigator.wakeLock && !document.hidden) navigator.wakeLock.request("screen").catch(function () {}); }
  awake(); document.addEventListener("visibilitychange", awake);
  document.addEventListener("click", function () { var root = document.documentElement; if (root.requestFullscreen && !document.fullscreenElement) root.requestFullscreen().catch(function () {}); });
})();
