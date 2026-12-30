let role = null;
let meta = { governorates: [], consoles: [], googleClientId: "", faq: [] };
let cleanup = null; // stops the timers of the page being left

const CONSOLE = type => type === "Other" ? "جهاز آخر" : type;
const consoleHtml = type => `<bdi>${esc(CONSOLE(type))}</bdi>`; // keeps "PS5" and the number after it in reading order
const padless = room => ["PC", "VR"].includes(room.console_type);
const MODES = { single: "سنجل", multi: "مالتي" };
const rateText = r => r.multi_price === null ? `${money(r.hourly_price)} للساعة` : `سنجل ${money(r.hourly_price)}، مالتي ${money(r.multi_price)} للساعة`;
const offerHtml = p => p.offer ? `<p class="offer"><strong>عرض:</strong> ${esc(p.offer)}${p.offer_until ? ` <span class="small">لحد ${cairo({ day: "numeric", month: "long" }).format(Date.parse(p.offer_until + "T12:00:00Z"))}</span>` : ""}</p>` : "";
const logoHtml = p => `<div class="logo">${p.logo ? `<img src="${esc(p.logo)}" alt="">` : esc((p.name || "?").charAt(0))}</div>`;
const devices = rooms => [...new Set(rooms.map(r => r.console_type))].map(consoleHtml).join("، ");
const ratingText = p => p.review_count ? `<span class="num">★ ${p.rating}</span> <span class="muted small">(${p.review_count})</span>` : `<span class="muted small">لسه من غير تقييم</span>`;
const replyHtml = (label, reply) => `<div class="reply"><p class="small muted">${label}</p><p>${esc(reply)}</p></div>`;
const minuteText = m => clock(Date.UTC(2026, 0, 1, 0, m) - 2 * 3600000); // January in Cairo is UTC+2
const WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
/** One line for each price that follows the clock. */
const ruleText = r => `${r.days.length === 7 ? "كل يوم" : r.days.map(d => WEEKDAYS[d]).join(" و")} ${r.from_minute === r.to_minute ? "طول اليوم" : `من ${minuteText(r.from_minute)} لـ ${minuteText(r.to_minute)}`}: ${r.percent < 0 ? `أرخص ${-r.percent}%` : `أعلى ${r.percent}%`}`;
const packageText = p => [p.hours ? `${hoursLabel(p.hours * 60)} لعب` : "لعب مفتوح", p.days && `صالحة ${p.days === 30 ? "شهر" : `${p.days} يوم`}`].filter(Boolean).join("، ");
const leftText = p => [p.left === null ? "لعب مفتوح" : p.left ? `فاضل ${hoursLabel(p.left)}` : "خلصت", p.expires_at && p.left !== 0 && `لحد ${cairo({ day: "numeric", month: "long" }).format(p.expires_at)}`].filter(Boolean).join("، ");
const loyaltyRule = hours => `كل ${hoursLabel(hours * 60)} لعب، ساعة هدية`;
function hoursText(p) {
  if (p.open_minute === null) return p.opening_hours || "";
  const hours = p.open_minute === p.close_minute ? "مفتوح 24 ساعة" : `من ${minuteText(p.open_minute)} لـ ${minuteText(p.close_minute)}`;
  const off = String(p.closed_days || "").split(",").filter(Boolean).map(d => WEEKDAYS[d]);
  return hours + (off.length ? `، إجازة ${off.join(" و")}` : "") + (p.opening_hours ? `. ${p.opening_hours}` : "");
}

/* Navigation */
function go(path, replace = false) {
  history[replace ? "replaceState" : "pushState"](null, "", path);
  scrollTo(0, 0);
  return render();
}
document.addEventListener("click", event => {
  const link = event.target.closest("a[data-go]");
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  go(link.getAttribute("href"));
});
addEventListener("popstate", () => render());

function renderNav() {
  $("#nav").innerHTML = role === "owner" ? `<a class="btn ghost" href="/dashboard" data-go>لوحة التحكم</a><button class="btn ghost" data-nav="logout">خروج</button>`
    : role === "customer" ? `<a class="btn ghost" href="/account" data-go>حجوزاتي ورسايلي</a><button class="btn ghost" data-nav="logout">خروج</button>`
    : `<button class="btn" data-nav="customer">دخول</button><button class="btn ghost" data-nav="owner">أصحاب الأماكن</button>`;
}
$("#nav").addEventListener("click", event => {
  const button = event.target.closest("[data-nav]"), action = button?.dataset.nav;
  if (action === "customer") customerLogin(() => location.pathname === "/" ? go("/account") : render());
  if (action === "owner") ownerLogin();
  if (action === "logout") run(button, async () => { if (role === "customer") await alerts.off().catch(() => {}); await api("POST", "/api/logout"); forgetVisitor(); role = null; await go("/"); });
});

let rendered = false;
async function render() {
  cleanup?.(); cleanup = null;
  renderNav();
  const path = location.pathname, view = $("#view");
  const place = /^\/place\/(\d+)$/.exec(path), table = /^\/t\/([\w-]+)$/.exec(path);
  $("#back").hidden = path === "/" || Boolean(table);
  $("#backing").hidden = !["/", "/tournaments"].includes(path); // elsewhere it would cover the booking buttons
  if (rendered || !view.children.length) view.innerHTML = `<p class="muted">جاري التحميل...</p>`; // the first page arrives filled in
  rendered = true;
  try {
    if (place) await placePage(view, place[1]);
    else if (table) await tablePage(view, table[1]);
    else if (path === "/tournaments") await tournamentsPage(view);
    else if (path === "/sponsors") await sponsorsPage(view);
    else if (path === "/jobs") jobsPage(view);
    else if (path === "/account") role === "customer" ? await accountPage(view) : go("/", true);
    else if (path === "/dashboard") role === "owner" ? await dashboardPage(view) : go("/", true);
    else await homePage(view);
  } catch (error) {
    if (error.status === 401) { role = null; return go("/", true); }
    view.innerHTML = `<div class="empty"><p>${esc(error.message)}</p><p><a href="/" data-go>كل الأماكن</a></p></div>`;
  }
}

/* Directory */
/** Asks the device where it is. The position stays on this device, except for an owner who saves their place's. */
const whereAmI = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) return reject(new Error("المتصفح ده مش بيعرف يحدد الموقع."));
  navigator.geolocation.getCurrentPosition(({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
    ({ code }) => reject(new Error(code === 1 ? "اسمح للموقع إنه يعرف مكانك وحاول تاني." : "مقدرناش نحدد مكانك. افتح الـ GPS وحاول تاني.")), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
});
function kilometers(a, b) {
  const rad = Math.PI / 180, h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const distanceText = km => km < 1 ? `على بعد ${Math.max(50, Math.round(km * 20) * 50)} متر` : `على بعد ${km.toLocaleString(LOCALE, { maximumFractionDigits: km < 10 ? 1 : 0 })} كم`;
const filters = { q: "", type: "", governorate: "", console: "", sort: "new", has: [], free: false, ...visit.get("filters") };
async function homePage(view) {
  document.title = "Pausa | احجز روم بلايستيشن";
  const sponsors = () => api("GET", "/api/sponsors").catch(() => null); // the places show even if this fails
  let [places, backers] = await Promise.all([api("GET", "/api/places"), sponsors()]), here = visit.get("here"), liked = new Set(role === "customer" ? await api("GET", "/api/customer/favorites").catch(() => []) : []), onlyLiked = liked.size > 0 && Boolean(visit.get("liked"));
  if (filters.sort === "near" && !here) filters.sort = "new";
  const option = (value, label, key) => `<option value="${esc(value)}" ${filters[key] === value ? "selected" : ""}>${esc(label)}</option>`;
  view.innerHTML = `${heroHtml()}
    <form class="stack" id="filters">
      <div class="filters">
        <input class="bare" type="search" name="q" placeholder="اسم المكان أو المنطقة" aria-label="اسم المكان أو المنطقة" value="${esc(filters.q)}">
        <select class="bare" name="type" aria-label="نوع المكان">${option("", "كل الأنواع", "type")}${Object.entries(TYPES).map(([v, l]) => option(v, l, "type")).join("")}</select>
        <select class="bare" name="governorate" aria-label="المحافظة">${option("", "كل المحافظات", "governorate")}${meta.governorates.map(g => option(g, g, "governorate")).join("")}</select>
        <select class="bare" name="sort" aria-label="الترتيب">${option("new", "الأحدث", "sort")}${option("price", "الأرخص", "sort")}${option("rating", "الأعلى تقييماً", "sort")}${option("near", "الأقرب ليا", "sort")}</select>
      </div>
      <div class="chips" id="wants"></div>
      <p class="muted" id="count" role="status"></p>
    </form>
    <div class="grid" id="grid" style="margin-top:16px"></div>
    <div>${afterListHtml()}</div>
    <section class="stack backers" id="backers"></section>`;
  view.onclick = event => {
    if (event.target.closest("[data-add-place]")) ownerRegister();
    if (event.target.closest("[data-see]")) $("#filters").hidden ? $("#grid").scrollIntoView({ block: "center" }) : $("#filters").scrollIntoView();
  };
  const backersBox = $("#backers"), drawBackers = () => { backersBox.hidden = !backers?.length; if (backers?.length) morph(backersBox, sponsorsHtml(backers)); };
  backersBox.onclick = event => { if (event.target.closest("[data-sponsor-us]")) sponsorForm(); };
  drawBackers();
  const cheapest = p => p.rooms.length ? Math.min(...p.rooms.map(r => r.hourly_price)) : Infinity;
  /** The rooms that have everything asked for, in one room. */
  const fitting = p => p.rooms.filter(r => (!filters.console || r.console_type === filters.console) && filters.has.every(key => featuresOf(r).includes(key)) && (!filters.free || p.free_rooms?.includes(r.id)));
  // Only what some place offers, and what is already chosen, so no button leads to an empty list.
  function drawWants() {
    const rooms = places.flatMap(p => p.rooms), chip = (key, value, label, on) => `<button type="button" class="chip" data-want="${key}" data-value="${value}" aria-pressed="${on}">${label}</button>`;
    morph($("#wants"), [
      liked.size ? `<button type="button" class="chip" id="liked" aria-pressed="${onlyLiked}">♥ المفضلة بس</button>` : "",
      filters.free || places.some(p => p.free_rooms) ? chip("free", "", `<i class="dot"></i>فاضي دلوقتي`, filters.free) : "",
      ...meta.consoles.filter(c => c === filters.console || rooms.some(r => r.console_type === c)).map(c => chip("console", c, consoleHtml(c), filters.console === c)),
      ...Object.keys(FEATURES).filter(key => filters.has.includes(key) || rooms.some(r => featuresOf(r).includes(key))).map(key => chip("has", key, FEATURES[key], filters.has.includes(key)))
    ].join(""));
    $("#filters").hidden = !places.length;
  }
  const draw = () => {
    drawWants();
    const words = filters.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = places.filter(p => {
      const text = [p.name, p.governorate, p.area, p.address].join(" ").toLowerCase();
      return (!onlyLiked || liked.has(p.id)) && words.every(w => text.includes(w)) && (!filters.type || p.type === filters.type) && (!filters.governorate || p.governorate === filters.governorate) &&
        (!(filters.console || filters.has.length || filters.free) || fitting(p).length);
    });
    if (filters.sort === "price") list.sort((a, b) => cheapest(a) - cheapest(b));
    if (filters.sort === "rating") list.sort((a, b) => (b.rating || 0) - (a.rating || 0) || b.review_count - a.review_count);
    const far = p => here && p.lat !== null ? kilometers(here, p) : Infinity;
    if (filters.sort === "near") list.sort((a, b) => far(a) - far(b) || 0);
    $("#count").textContent = `عدد الأماكن: ${list.length}`;
    morph($("#grid"), list.map(p => `
      <a class="panel card" href="/place/${p.id}" data-go data-id="${p.id}">
        <div class="cover">${p.cover ? `<img src="${esc(p.cover)}" alt="" loading="lazy">` : roomArt(p)}${p.free_rooms ? `<span class="tag ${p.free_rooms.length ? "" : "none"}">${freeText(p.free_rooms.length)}</span>` : p.open_now === null ? "" : `<span class="tag ${p.open_now ? "" : "none"}">${p.open_now ? "مفتوح دلوقتي" : "مقفول دلوقتي"}</span>`}</div>
        <div class="who">${logoHtml(p)}<div><h3>${liked.has(p.id) ? `<span class="liked" aria-label="في المفضلة">♥</span> ` : ""}${esc(p.name)}</h3><p class="muted small">${TYPES[p.type]}${p.area || p.governorate ? ` في ${esc([p.area, p.governorate].filter(Boolean).join("، "))}` : ""}</p></div></div>
        <p class="small">${[p.rooms.length ? devices(p.rooms) : "لسه مفيش رومات", filters.sort === "near" && far(p) < Infinity ? distanceText(far(p)) : ""].filter(Boolean).join("، ")}</p>
        ${p.rooms.some(r => r.features) ? `<p class="has">${Object.keys(FEATURES).filter(key => p.rooms.some(r => featuresOf(r).includes(key))).map(key => `<span>${FEATURES[key]}</span>`).join("")}</p>` : ""}
        <div class="row between"><span>${p.rooms.length ? `من <strong class="num">${money(cheapest(p))}</strong> للساعة` : ""}</span><span>${ratingText(p)}</span></div>${offerHtml(p)}
      </a>`).join("") || (places.length ? `<div class="empty wide">مفيش مكان بالمواصفات دي. جرّب تشيل فلتر.</div>` : `<div class="empty wide stack"><h2>أول الأماكن في الطريق</h2><p>لسه مفيش أماكن موثّقة على Pausa.${role === "owner" ? "" : " عندك مكان؟ خلّيه أول واحد يظهر هنا."}</p>${role === "owner" ? "" : `<div><button class="btn" data-add-place>سجّل مكانك</button></div>`}</div>`));
  };
  const form = $("#filters");
  $("#wants").onclick = ({ target }) => {
    const chip = target.closest("button"); if (!chip) return;
    const { want, value } = chip.dataset;
    if (chip.id === "liked") { onlyLiked = !onlyLiked; visit.set("liked", onlyLiked); }
    if (want === "free") filters.free = !filters.free;
    if (want === "console") filters.console = filters.console === value ? "" : value;
    if (want === "has") filters.has = filters.has.includes(value) ? filters.has.filter(key => key !== value) : [...filters.has, value];
    visit.set("filters", filters); draw();
    $(chip.id ? "#liked" : `[data-want="${want}"][data-value="${value}"]`, $("#wants"))?.focus();
  };
  form.oninput = async () => {
    const sort = form.elements.sort, before = filters.sort;
    if (sort.value === "near" && !here) {
      sort.disabled = true;
      try { here = await whereAmI(); visit.set("here", here); } catch (error) { sort.value = before; toast(error.message, true); } finally { sort.disabled = false; }
    }
    for (const key of ["q", "type", "governorate", "sort"]) filters[key] = form.elements[key].value; visit.set("filters", filters); draw();
  };
  form.onsubmit = event => event.preventDefault();
  draw();
  cleanup = stayLive("public", async () => { const [fresh, now] = await Promise.all([api("GET", "/api/places"), sponsors()]); if (form.isConnected) { places = fresh; backers = now || backers; draw(); drawBackers(); } });
}

/* Place and booking */
async function placePage(view, id) {
  const load = () => Promise.all([api("GET", `/api/places/${id}`), api("GET", `/api/places/${id}/menu`), api("GET", "/api/tournaments"), role === "customer" ? api("GET", "/api/customer/favorites").then(ids => ids.includes(Number(id))) : false]);
  let data = await load(), booking;
  view.innerHTML = placeHtml(...data);
  const page = view.firstChild;
  async function drawBooking() {
    const section = $("#booking", page).cloneNode();
    booking = await bookingPanel(section, data[0]);
    $("#booking", page).replaceWith(section);
  }
  async function refresh() {
    let fresh;
    try { fresh = await load(); } catch (error) { if (error.status === 404 && page.isConnected) await render(); return; }
    if (!page.isConnected) return;
    const bookable = ([p]) => JSON.stringify([p.rooms, p.booking_enabled, p.open_minute, p.close_minute, p.closed_days, p.open_now, p.price_rules]);
    const same = bookable(fresh) === bookable(data);
    data = fresh;
    morph(view, placeHtml(...data));
    if (same) await booking?.(); else await drawBooking();
  }
  page.onclick = event => {
    const message = event.target.closest("#message");
    if (message) asCustomer(() => run(message, async () => openChat((await api("POST", "/api/customer/conversations", { placeId: data[0].id })).id, "customer", data[0].name)));
    else if (event.target.closest("#like")) asCustomer(() => run(event.target.closest("#like"), async () => { await api(data[3] ? "DELETE" : "PUT", `/api/customer/favorites/${data[0].id}`); toast(data[3] ? "اتشال من المفضلة." : "اتحفظ في المفضلة."); await refresh(); }));
    else if (event.target.closest("#complain")) asCustomer(async () => complaintForm(data[0], (await api("GET", "/api/customer/me")).customer));
    else if (event.target.closest("#rate")) asCustomer(() => rateForm(data[0].id, refresh));
    else if (event.target.closest("#events")) tournamentClicks(event);
  };
  await drawBooking();
  if (page.isConnected) cleanup = stayLive(id, refresh);
}
function placeHtml(p, menu, events, liked) {
  const here = events.filter(t => t.place_id === p.id);
  document.title = `${p.name}، ${TYPES[p.type]}${p.area || p.governorate ? ` في ${[p.area, p.governorate].filter(Boolean).join("، ")}` : ""} | Pausa`; // same as seo.js
  const phones = [p.phone, p.secondary_phone].filter(Boolean).map(n => `<a class="ltr" href="tel:${esc(n)}">${esc(n)}</a>`).join(" و ");
  const info = [
    [p.governorate, p.area, p.address].filter(Boolean).length && ["العنوان", esc([p.address, p.area, p.governorate].filter(Boolean).join("، ")) + (p.maps_url ? ` <a href="${esc(p.maps_url)}" target="_blank" rel="noopener">افتح الخريطة</a>` : "")],
    hoursText(p) && ["المواعيد", esc(hoursText(p))], phones && ["التليفون", phones],
    p.social_url && ["السوشيال", `<a href="${esc(p.social_url)}" target="_blank" rel="noopener">صفحة المكان</a>`]
  ].filter(Boolean);
  return `<div class="stack">
    <div class="row between">
      <div class="who">${logoHtml(p)}<div><h1>${esc(p.name)}</h1><p>${TYPES[p.type]} <span class="verified">✓ موثّق</span> ${p.open_now === null ? "" : p.open_now ? `<span class="available small">مفتوح دلوقتي</span>` : `<span class="occupied small">مقفول دلوقتي</span>`}</p></div></div>
      <div class="row">${ratingText(p)}${role === "owner" ? "" : `<button class="btn ghost slim" id="like" aria-pressed="${liked}">${liked ? `<span class="liked">♥</span> في المفضلة` : "♡ ضيف للمفضلة"}</button>`}</div>
    </div>
    ${offerHtml(p)}${p.loyalty_hours ? `<p class="loyal"><strong>نقط الولاء:</strong> ${loyaltyRule(p.loyalty_hours)}. قول رقم تليفونك وانت بتحاسب.</p>` : ""}
    ${p.free_rooms ? `<p class="freenow ${p.free_rooms.length ? "" : "none"}"><strong>${freeText(p.free_rooms.length)}</strong>${p.free_rooms.length ? `: ${p.rooms.filter(r => p.free_rooms.includes(r.id)).map(r => esc(r.name)).join("، ")}` : ""}</p>` : ""}
    ${p.photos.length ? `<div class="photos" tabindex="0" aria-label="صور المكان">${p.photos.map((x, i) => `<img src="${esc(x.url)}" alt="${esc(p.name)}، صورة ${i + 1}" loading="lazy">`).join("")}</div>` : ""}
    <div class="split">
      <section class="panel stack" id="booking" data-keep></section>
      <div class="stack">
        <section class="panel stack"><h2>عن المكان</h2>${p.description ? `<p>${esc(p.description)}</p>` : ""}
          <div class="lines">${info.map(([k, v]) => `<div><p class="muted small">${k}</p><p>${v}</p></div>`).join("")}</div>
          ${role === "owner" ? "" : `<button class="btn ghost" id="message">ابعت رسالة للمكان</button><button class="link small" id="complain">عندك شكوى؟</button>`}</section>
        ${here.length ? `<section class="panel stack" id="events"><h2>البطولات الجاية</h2><div class="lines">${here.map(t => tournamentHtml(t)).join("")}</div></section>` : ""}
        ${p.packages.length ? `<section class="panel stack"><h2>باقات واشتراكات</h2><div class="lines">${p.packages.map(k => `<div class="row between"><div><strong>${esc(k.name)}</strong><p class="muted small">${packageText(k)}</p></div><strong class="num">${money(k.price)}</strong></div>`).join("")}</div><p class="muted small">الشرا من المكان برقم تليفونك.</p></section>` : ""}
        ${menu.length ? `<section class="panel stack"><h2>المنيو</h2><div class="lines">${menu.map(m => `<div class="row between"><span>${esc(m.name)}</span><span class="num">${money(m.price)}</span></div>`).join("")}</div></section>` : ""}
        <section class="panel stack"><div class="row between"><h2>التقييمات</h2>${role === "owner" ? "" : `<button class="btn ghost slim" id="rate">قيّم المكان</button>`}</div><div class="lines">${p.reviews.map(r => `<div><p><strong>${esc(r.author)}</strong> <span class="num">★ ${r.rating}</span> ${r.visited ? `<span class="verified">✓ زيارة مؤكدة</span> ` : ""}<span class="muted small">${cairo({ day: "numeric", month: "long", year: "numeric" }).format(r.created_at)}</span></p>${r.comment ? `<p>${esc(r.comment)}</p>` : ""}${r.reply ? replyHtml("رد المكان", r.reply) : ""}</div>`).join("") || `<p class="muted">لسه مفيش تقييمات. كن أول واحد.</p>`}</div></section>
      </div>
    </div></div>`;
}

/** Fills box and returns what updates the free times, or nothing when the place can't be booked here. */
async function bookingPanel(box, p) {
  const roomLine = r => `<div class="row between"><div><strong>${esc(r.name)}</strong><p class="muted small">${consoleHtml(r.console_type)}${padless(r) ? "" : `، ${r.controllers === 1 ? "دراع واحد" : r.controllers === 2 ? "دراعين" : r.controllers + " دراعات"}`}</p>${r.features ? `<p class="has">${featuresOf(r).map(key => `<span>${FEATURES[key]}</span>`).join("")}</p>` : ""}</div><span class="num">${rateText(r)}</span></div>`;
  box.innerHTML = `<h2>الرومات</h2><div class="lines">${p.rooms.map(roomLine).join("") || `<p class="muted">المكان لسه ما ضافش رومات.</p>`}</div>${p.price_rules.length ? `<div class="small"><p class="muted">السعر بيتغير حسب الوقت:</p>${p.price_rules.map(r => `<p><strong>${esc(r.name)}</strong>، ${ruleText(r)}</p>`).join("")}</div>` : ""}`;
  if (!p.rooms.length || role === "owner") return;
  let days;
  try { ({ days } = await api("GET", `/api/places/${p.id}/availability`)); }
  catch (error) { box.insertAdjacentHTML("beforeend", `<p class="muted">${esc(error.message)}</p>`); return; }
  const open = days.filter(d => d.open);
  const state = { also: [], room: p.rooms[0].id, date: open[0]?.date, hours: 1, mode: "single", start: null }, saved = visit.get("pick-" + p.id);
  if (saved && p.rooms.some(r => r.id === saved.room) && open.some(d => d.date === saved.date)) Object.assign(state, saved, { also: saved.also || [] });
  const area = document.createElement("div");
  area.className = "stack";
  box.append(area);
  const dayName = date => date === days[0].date && p.open_now ? "النهارده" : cairo({ weekday: "short", day: "numeric", month: "short" }).format(Date.parse(date + "T12:00:00Z"));
  let request = 0;
  async function draw() {
    const mine = ++request;
    const chip = (key, value, label) => `<button type="button" class="chip" data-key="${key}" data-value="${esc(value)}" aria-pressed="${String(state[key]) === String(value)}">${esc(label)}</button>`;
    const { slots, together = [] } = await api("GET", `/api/places/${p.id}/availability?room=${state.room}&date=${state.date}&hours=${state.hours}${state.start && p.rooms.length > 1 ? `&start=${state.start}` : ""}`);
    if (mine !== request) return;
    if (!slots.some(s => s.start === state.start && s.free)) state.start = null;
    const others = state.start ? together : [];
    state.also = state.also.filter(id => others.some(r => r.id === id));
    const room = p.rooms.find(r => r.id === state.room);
    if (room.multi_price === null) state.mode = "single";
    const slot = slots.find(s => s.start === state.start);
    const cost = s => state.mode === "multi" ? s.multi ?? s.price : s.price;
    morph(area, `<h2>احجز ميعاد</h2>
      <div class="stack" style="gap:6px"><span class="muted small">الروم</span><div class="chips">${p.rooms.map(r => chip("room", r.id, r.name)).join("")}</div></div>
      ${room.multi_price === null ? "" : `<div class="stack" style="gap:6px"><span class="muted small">نوع اللعب</span><div class="chips">${chip("mode", "single", `سنجل، ${money(room.hourly_price)}`)}${chip("mode", "multi", `مالتي، ${money(room.multi_price)}`)}</div></div>`}
      <div class="stack" style="gap:6px"><span class="muted small">اليوم</span><div class="chips days">${open.map(d => chip("date", d.date, dayName(d.date))).join("")}</div></div>
      <div class="stack" style="gap:6px"><span class="muted small">المدة</span><div class="chips">${[[1, "ساعة"], [1.5, "ساعة ونص"], [2, "ساعتين"], [3, "3 ساعات"], [4, "4 ساعات"], [6, "6 ساعات"]].map(([h, l]) => chip("hours", h, l)).join("")}</div></div>
      <div class="stack" style="gap:6px"><span class="muted small">بداية الحجز</span><div class="chips">${slots.map(s => s.free ? chip("start", s.start, clock(s.start)) : `<button type="button" class="chip taken" data-wait="${s.start}" aria-label="${clock(s.start)} محجوز، بلغني لو فضي">${clock(s.start)}</button>`).join("") || `<p class="muted">مفيش مواعيد فاضلة بالمدة دي في اليوم ده.</p>`}</div>${slots.some(s => !s.free) ? `<p class="muted small">المشطوب محجوز. دوس عليه ونبلغك لو فضي.</p>` : ""}</div>
      ${others.length ? `<div class="stack" style="gap:6px"><span class="muted small">جايين شلة؟ زوّد رومات في نفس الميعاد</span><div class="chips">${others.map(r => `<button type="button" class="chip" data-also="${r.id}" aria-pressed="${state.also.includes(r.id)}">+ ${esc(r.name)}، ${money(cost(r))}</button>`).join("")}</div></div>` : ""}
      <div class="row between"><span class="price num">${slot ? money([slot, ...others.filter(r => state.also.includes(r.id))].reduce((n, s) => n + cost(s), 0)) : p.price_rules.length ? "" : money((state.mode === "multi" ? room.multi_price : room.hourly_price) * state.hours)}</span><button class="btn" data-book ${state.start ? "" : "disabled"}>${state.start ? "كمّل الحجز" : "اختار ميعاد"}</button></div>
      <p class="muted small">الدفع في المكان. الحجز بيتأكد لما المكان يوافق عليه.</p>`);
  }
  area.onclick = event => {
    const chip = event.target.closest("[data-key]"), book = event.target.closest("[data-book]");
    if (chip) {
      state[chip.dataset.key] = ["date", "mode"].includes(chip.dataset.key) ? chip.dataset.value : Number(chip.dataset.value);
      const { key, value } = chip.dataset;
      visit.set("pick-" + p.id, state);
      draw().then(() => $(`[data-key="${key}"][data-value="${value}"]`, area)?.focus()).catch(error => toast(error.message, true));
    }
    const more = event.target.closest("[data-also]");
    if (more) {
      const id = Number(more.dataset.also);
      state.also = state.also.includes(id) ? state.also.filter(x => x !== id) : [...state.also, id];
      visit.set("pick-" + p.id, state);
      draw().then(() => $(`[data-also="${id}"]`, area)?.focus()).catch(error => toast(error.message, true));
    }
    const pick = { ...state }; // the page may update itself behind the form
    const wait = event.target.closest("[data-wait]");
    if (wait) asCustomer(() => openForm({
      title: "نبلغك لو فضي؟", text: `${p.rooms.find(r => r.id === pick.room).name}، ${dayAndTime(Number(wait.dataset.wait))}. أول ما الميعاد يفضى هيوصلك خبر، واللي يحجز الأول ياخده.`, submit: "بلغوني",
      onSubmit: async () => { await api("POST", "/api/customer/waitlist", { placeId: p.id, room: pick.room, date: pick.date, hours: pick.hours, start: Number(wait.dataset.wait) }); toast("انت في قايمة الانتظار. هتلاقيها في «حجوزاتي»."); }
    }));
    if (book) asCustomer(async () => {
      const { customer } = await api("GET", "/api/customer/me");
      openForm({
        title: "تأكيد بيانات الحجز", text: `${[pick.room, ...pick.also].map(id => p.rooms.find(r => r.id === id).name).join(" و")}، ${dayAndTime(pick.start)}`, submit: "ابعت طلب الحجز",
        fields: [...contactFields(customer), ...(p.coupons ? [{ name: "coupon", label: `كود خصم (اختياري${pick.also.length ? "، على أول روم" : ""})`, required: false, attrs: { dir: "ltr", maxlength: 20, autocapitalize: "characters", autocomplete: "off" } }] : []), { name: "note", label: "ملاحظة للمكان (اختياري)", type: "textarea", required: false, wide: true, attrs: { maxlength: 300 } }],
        onSubmit: async values => {
          try { await api("POST", "/api/customer/bookings", { placeId: p.id, ...pick, ...values }); }
          catch (error) { if (error.status === 409) draw().catch(() => {}); throw error; }
          toast("طلب الحجز وصل للمكان. هتلاقي حالته هنا.");
          go("/account");
        }
      });
    });
  };
  if (!open.length) { area.innerHTML = `<p class="muted">المكان مقفول في الأيام الجاية.</p>`; return; }
  await draw();
  return async () => {
    const { start } = state;
    await draw();
    if (start && !state.start && !$("dialog[open]")) toast("الميعاد اللي كنت مختاره اتحجز. اختار ميعاد تاني.", true);
  };
}

/* Tournaments */
const tournamentHtml = (t, showPlace = false) => `<div class="stack" style="gap:4px"><div class="row between"><h3>${esc(t.title)}</h3><span class="badge ${t.players < t.max_players ? "confirmed" : "cancelled"}">${t.players < t.max_players ? `${t.players} من ${t.max_players} لاعب` : "كملت"}</span></div>
  <p><bdi>${esc(t.game)}</bdi>، ${dayAndTime(t.starts_at)}</p>${showPlace ? `<p><a href="/place/${t.place_id}" data-go>${esc(t.place_name)}</a> <span class="muted small">${esc([t.area, t.governorate].filter(Boolean).join("، "))}</span></p>` : ""}
  <div class="row between"><span class="muted small">${t.fee ? `الاشتراك ${money(t.fee)}` : "الاشتراك مجاني"}${t.prize ? `، الجايزة: ${esc(t.prize)}` : ""}</span>
  ${role === "owner" ? "" : t.joined ? `<button class="btn ghost slim" data-leave="${t.id}">إلغاء اشتراكي</button>` : t.players < t.max_players ? `<button class="btn slim" data-join="${t.id}" data-title="${esc(t.title)}">اشترك</button>` : ""}</div></div>`;
async function tournamentsPage(view) {
  document.title = "البطولات | Pausa";
  view.innerHTML = `<section class="lead"><h1>البطولات الجاية</h1></section><div class="grid"></div>`;
  const grid = $(".grid", view);
  async function refresh() {
    const list = await api("GET", "/api/tournaments");
    morph(grid, list.map(t => `<div class="panel">${tournamentHtml(t, true)}</div>`).join("") || `<div class="empty wide">لسه مفيش بطولات معلنة.</div>`);
  }
  await refresh();
  grid.onclick = tournamentClicks;
  if (grid.isConnected) cleanup = stayLive("public", refresh);
}
function tournamentClicks(event) {
  const join = event.target.closest("[data-join]"), leave = event.target.closest("[data-leave]");
  if (leave) run(leave, async () => { await api("POST", `/api/tournaments/${leave.dataset.leave}/leave`); toast("اشتراكك اتلغى."); await render(); });
  if (join) asCustomer(async () => {
    const { customer } = await api("GET", "/api/customer/me");
    openForm({
      title: `اشترك في ${join.dataset.title}`, text: "الدفع في المكان.", submit: "تأكيد الاشتراك", fields: contactFields(customer),
      onSubmit: async values => { await api("POST", `/api/tournaments/${join.dataset.join}/join`, values); toast("اشتراكك اتسجل."); await render(); }
    });
  });
}
const contactFields = c => [{ name: "name", label: "الاسم", value: c.name, attrs: { autocomplete: "name", minlength: 2 } }, { name: "phone", label: "رقم التليفون", type: "tel", value: c.phone, attrs: { autocomplete: "tel", dir: "ltr" } }];

/* Customer sign-in */
/** Takes on a sign-in made in another tab, so nobody who is already signed in is asked for an email. */
async function alreadyIn() {
  const session = await api("GET", "/api/session").catch(() => null);
  if (role || !session?.role) return Boolean(role);
  role = session.role;
  document.querySelectorAll("dialog").forEach(d => d.close());
  renderNav();
  return true;
}
document.addEventListener("visibilitychange", async () => { if (!document.hidden && !role && rendered && await alreadyIn()) await render(); });
function asCustomer(next) {
  if (role === "customer") return Promise.resolve(next()).catch(error => toast(error.message, true));
  customerLogin(next);
}
async function rateForm(placeId, done) {
  const { customer } = await api("GET", "/api/customer/me");
  openForm({
    title: "قيّم المكان", text: "ليك تقييم واحد لكل مكان. لو قيّمته قبل كده، الجديد هيحل محل القديم.", submit: "نشر التقييم",
    fields: [{ name: "name", label: "اسمك (الاسم الأول بس هو اللي بيظهر)", wide: true, value: customer.name, attrs: { autocomplete: "name", minlength: 2 } },
      { name: "rating", label: "التقييم", wide: true, options: [[5, "★★★★★ ممتاز"], [4, "★★★★ كويس جداً"], [3, "★★★ كويس"], [2, "★★ ضعيف"], [1, "★ وحش"]] }, { name: "comment", label: "رأيك (اختياري)", type: "textarea", required: false, wide: true, attrs: { maxlength: 600 } }],
    onSubmit: async values => { await api("POST", "/api/customer/reviews", { placeId, ...values }); toast("تقييمك اتنشر."); await done(); }
  });
}
const codeField = { name: "code", label: "الرمز (6 أرقام)", wide: true, attrs: { inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, pattern: "[0-9]{6}", dir: "ltr" } };
/** Emails a code and asks for it. After a refresh, a code sent in the last few minutes still works, so none is sent again. */
async function askCode({ kind, email, send, title, submit, fields = [codeField], resume, onSubmit, wrongEmail }) {
  const last = visit.get("sent-" + kind), waiting = last?.email === email && Date.now() - last.at < 270000;
  const request = async () => {
    const sent = await send();
    visit.set("sent-" + kind, { email, at: Date.now() });
    device.set("email", email);
    return sent.devCode ? `${sent.message}: ${sent.devCode}` : sent.message;
  };
  openForm({
    title, submit, fields, resume, text: waiting ? `اكتب الرمز اللي بعتناه على ${email}.` : await request(),
    html: `<div><button type="button" class="link" data-resend>ابعت رمز جديد</button>${wrongEmail ? ` <button type="button" class="link" data-wrong>البريد مكتوب غلط؟</button>` : ""}</div>`,
    after: dialog => {
      if (wrongEmail) $("[data-wrong]", dialog).onclick = () => { dialog.close(); wrongEmail(); };
      $("[data-resend]", dialog).onclick = event => run(event.target, async () => { $("p.muted", dialog).textContent = await request(); });
    },
    onSubmit: async values => { await onSubmit(values); visit.set("sent-" + kind, null); }
  });
}
const customerIn = async next => { role = "customer"; renderNav(); await next(); };
const customerCode = (contact, next) => askCode({
  kind: "customer", email: contact, title: "اكتب الرمز", submit: "دخول", resume: { form: "customerCode", email: contact },
  send: () => api("POST", "/api/customer/request-code", { contact }),
  onSubmit: async ({ code }) => { await api("POST", "/api/customer/verify-code", { contact, code }); await customerIn(next); }
});
async function customerLogin(next) {
  if (await alreadyIn()) return role === "customer" ? run(null, async () => next()) : render();
  if ($("dialog[open]")) return; // a second click while the check ran
  openForm({
    title: "دخول", text: "هنبعتلك رمز على بريدك. من غير كلمة مرور.", submit: "ابعت الرمز", resume: { form: "customerLogin" },
    html: meta.googleClientId ? `<div data-google style="min-height:44px"></div><p class="muted small">أو بالبريد الإلكتروني</p>` : "",
    fields: [{ name: "contact", label: "البريد الإلكتروني", type: "email", wide: true, value: device.get("email"), attrs: { autocomplete: "email", dir: "ltr" } }],
    onSubmit: ({ contact }) => customerCode(contact.trim().toLowerCase(), next),
    after: dialog => {
      const slot = $("[data-google]", dialog);
      if (slot) googleButton(slot, credential => run(null, async () => { await api("POST", "/api/customer/google", { credential }); dialog.close(); await customerIn(next); }));
    }
  });
}
let googleScript, googleDone;
function googleButton(slot, done) {
  googleDone = done;
  googleScript ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.onload = () => { google.accounts.id.initialize({ client_id: meta.googleClientId, callback: r => googleDone(r.credential) }); resolve(); };
    script.onerror = () => { googleScript = null; reject(); };
    document.head.append(script);
  });
  googleScript.then(() => google.accounts.id.renderButton(slot, { theme: "filled_blue", size: "large", text: "signin_with", locale: "ar", width: Math.min(400, slot.clientWidth) }),
    () => { slot.textContent = "زر جوجل مش متاح دلوقتي. استخدم بريدك."; });
}

/* Customer account */
const BOOKING = { pending: "مستني موافقة المكان", confirmed: "مؤكد", rejected: "المكان رفض الطلب", cancelled: "اتلغى", completed: "تم", no_show: "ما حضرتش" };
async function accountPage(view) {
  document.title = "حجوزاتي | Pausa";
  const { customer } = await api("GET", "/api/customer/me");
  view.innerHTML = `<div class="split"><section class="panel stack"><div><h1>حجوزاتي</h1><p class="muted small">داخل بـ <bdi>${esc(customer.contact)}</bdi></p></div><div class="lines" id="bookings"></div></section><div class="stack"><section class="panel stack" id="alerts"></section><section class="panel stack" id="waiting" hidden></section><section class="panel stack" id="loyalty" hidden></section><section class="panel stack" id="complaints" hidden></section><section class="panel stack"><h2>رسايلي</h2><div id="chats"></div></section></div></div>`;
  let last = "";
  async function refresh() {
    const [bookings, chats, { points: loyalty, packages }, waiting, complaints] = await Promise.all([api("GET", "/api/customer/bookings"), api("GET", "/api/customer/conversations"), api("GET", "/api/customer/loyalty"), api("GET", "/api/customer/waitlist"), api("GET", "/api/complaints")]);
    const now = JSON.stringify([bookings, chats, loyalty, packages, waiting, complaints]);
    if (now === last || !$("#bookings")) return;
    last = now;
    const groupOf = b => b.group_id ? bookings.filter(x => x.group_id === b.group_id && ["pending", "confirmed"].includes(x.status)).length : 1;
    morph($("#bookings"), bookings.map(b => {
      const missed = b.status === "pending" && b.start_at < Date.now();
      return `<div class="stack" style="gap:4px"><div class="row between"><a href="/place/${b.place_id}" data-go><strong>${esc(b.place_name)}</strong></a><span class="badge ${missed ? "" : b.status}">${missed ? "المكان ما ردش" : BOOKING[b.status]}</span></div>
      <p>${esc(b.room_name)}${b.mode === "multi" ? " (مالتي)" : ""}، ${dayAndTime(b.start_at)} لحد ${clock(b.end_at)}</p>
      <div class="row between"><span class="muted small">كود <span class="ltr">${esc(b.code)}</span>، ${money(b.price)}</span>
      ${["pending", "confirmed"].includes(b.status) && b.start_at > Date.now() ? `<button class="btn ghost slim" data-cancel="${b.id}" ${groupOf(b) > 1 ? "data-group" : ""}>إلغاء الحجز</button>` : ""}${b.can_review ? `<button class="btn slim" data-review="${b.place_id}">قيّم المكان</button>` : ""}</div></div>`;
    }).join("") || `<p class="muted">لسه ما حجزتش. <a href="/" data-go>شوف الأماكن</a></p>`);
    $("#waiting").hidden = !waiting.length;
    morph($("#waiting"), `<h2>قايمة الانتظار</h2><div class="lines">${waiting.map(w => `<div class="row between" data-id="${w.id}"><div><a href="/place/${w.place_id}" data-go><strong>${esc(w.place_name)}</strong></a><p class="small">${esc(w.room_name)}، ${dayAndTime(w.start_at)}</p>${w.notified_at ? `<p class="small available">فضي، وبلغناك. احجزه لو لسه متاح.</p>` : ""}</div><button class="btn ghost slim" data-unwait="${w.id}">شيل</button></div>`).join("")}</div>`);
    $("#complaints").hidden = !complaints.length;
    morph($("#complaints"), `<h2>شكاويّ</h2><div class="lines">${complaints.map(c => `<div data-id="${c.id}"><div class="row between"><strong>${esc(c.place_name)}، ${esc(c.about)}</strong><span class="badge ${COMPLAINT[c.status][1]}">${c.status === "new" ? "وصلت للمكان" : COMPLAINT[c.status][0]}</span></div><p class="muted small">${esc(c.body)}</p>${c.reply ? `<p>رد المكان: ${esc(c.reply)}</p>` : ""}</div>`).join("")}</div>`);
    $("#loyalty").hidden = !loyalty.length && !packages.length;
    morph($("#loyalty"), `<h2>رصيدي في الأماكن</h2><div class="lines">${packages.map(k => `<div><a href="/place/${k.place_id}" data-go><strong>${esc(k.place_name)}</strong></a><p class="muted small">${esc(k.name)}: ${leftText(k)}.</p></div>`).join("")}${loyalty.map(l => `<div><div class="row between"><a href="/place/${l.place_id}" data-go><strong>${esc(l.place_name)}</strong></a>${l.gifts ? `<span class="badge confirmed">ليك ${hoursLabel(l.gifts * 60)} هدية</span>` : ""}</div>
      <p class="muted small">نقط الولاء: ${hoursLabel(l.minutes)}، و${loyaltyRule(l.hours)}.</p></div>`).join("")}</div>`);
    morph($("#chats"), threads(chats.map(c => ({ ...c, title: c.place_name })), "لسه مفيش رسايل."));
  }
  alerts.panel($("#alerts")).catch(() => {});
  await refresh();
  view.firstChild.onclick = event => {
    const unwait = event.target.closest("[data-unwait]");
    if (unwait) run(unwait, async () => { await api("DELETE", `/api/customer/waitlist/${unwait.dataset.unwait}`); await refresh(); });
    const cancel = event.target.closest("[data-cancel]"), review = event.target.closest("[data-review]"), chat = event.target.closest("[data-chat]");
    if (cancel) openForm({ title: "تلغي الحجز؟", text: "الميعاد هيرجع متاح لغيرك.", submit: "إلغاء الحجز", tone: "bad", fields: "group" in cancel.dataset ? [{ name: "all", label: "الغي كل الرومات اللي حجزتها مع بعض", type: "checkbox" }] : [], onSubmit: async values => { await api("POST", `/api/customer/bookings/${cancel.dataset.cancel}/cancel`, values); await refresh(); } });
    if (review) rateForm(Number(review.dataset.review), refresh).catch(error => toast(error.message, true));
    if (chat) openChat(Number(chat.dataset.chat), "customer", chat.dataset.title, refresh);
  };
  cleanup = stayLive("mine", refresh);
}

/* Chat, for both sides */
const threads = (list, empty) => list.map(c => `<button class="thread" data-chat="${c.id}" data-title="${esc(c.title)}"><strong>${esc(c.title)}${c.unread ? `<span class="count">${c.unread}</span>` : ""}</strong><span class="muted small">${esc(c.last_message || "لسه مفيش رسايل")}</span></button>`).join("") || `<p class="muted">${empty}</p>`;
async function openChat(id, side, title, onClose) {
  const dialog = document.createElement("dialog");
  dialog.innerHTML = `<div class="stack"><div class="row between"><h2>${esc(title)}</h2><button class="btn ghost slim" data-dismiss>قفل</button></div><div class="messages" aria-live="polite" tabindex="0"></div>
    <form class="compose"><input class="bare" name="body" maxlength="2000" placeholder="اكتب رسالتك" aria-label="اكتب رسالتك" autocomplete="off" required><button class="btn">إرسال</button></form></div>`;
  document.body.append(dialog);
  const box = $(".messages", dialog), form = $("form", dialog);
  let last = "";
  async function refresh() {
    const messages = await api("GET", `/api/chat/${id}/messages`), now = JSON.stringify(messages);
    if (now === last) return;
    const atEnd = !last || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    last = now;
    box.innerHTML = messages.map(m => `<div class="message ${m.sender_type === side ? "mine" : ""}">${esc(m.body)}<small>${cairo({ day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(m.created_at.replace(" ", "T") + "Z"))}</small></div>`).join("") || `<p class="muted">ابدأ بأول رسالة.</p>`;
    if (atEnd) box.scrollTop = box.scrollHeight;
  }
  const timer = setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 2500);
  dialog.addEventListener("close", () => { clearInterval(timer); dialog.remove(); onClose?.(); });
  $("[data-dismiss]", dialog).onclick = () => dialog.close();
  form.onsubmit = event => {
    event.preventDefault();
    const body = form.elements.body.value.trim();
    if (body) run($(".btn", form), async () => { await api("POST", `/api/chat/${id}/messages`, { body }); form.elements.body.value = ""; await refresh(); box.scrollTop = box.scrollHeight; });
  };
  dialog.showModal();
  form.elements.body.focus();
  await refresh().catch(error => toast(error.message, true));
}

/* Owner sign-in */
const newPassword = { name: "password", label: "كلمة المرور (8 أحرف على الأقل)", type: "password", attrs: { minlength: 8, autocomplete: "new-password", dir: "ltr" } };
const ownerIn = async (tab = "today") => { role = "owner"; rememberTab(tab); await go("/dashboard"); };
/** Asks to sign in again right where the person is, instead of failing every click. */
signedOut = () => {
  const was = role;
  if (!was) return;
  role = null;
  document.querySelectorAll("dialog").forEach(d => d.close());
  renderNav();
  if (was === "owner") ownerLogin("جلستك انتهت. ادخل تاني وهترجع لنفس الصفحة.", dashboardTab); else customerLogin(() => render());
};
async function ownerLogin(text = "", tab = "today") {
  if (await alreadyIn()) return role === "owner" ? ownerIn(tab) : render();
  if ($("dialog[open]")) return;
  openForm({
    title: "دخول أصحاب الأماكن", text, submit: "دخول", resume: { form: "ownerLogin" },
    fields: [{ name: "username", label: "اسم المستخدم أو البريد أو التليفون", wide: true, value: device.get("owner") || device.get("email"), attrs: { autocomplete: "username", dir: "ltr" } }, { name: "password", label: "كلمة المرور", type: "password", wide: true, attrs: { autocomplete: "current-password", dir: "ltr" } }],
    html: `<div class="row between"><button type="button" class="link" data-register>سجّل مكان جديد</button><button type="button" class="link" data-forgot>نسيت كلمة المرور</button></div>`,
    onSubmit: async values => { await api("POST", "/api/login", values); device.set("owner", values.username.trim()); await ownerIn(tab); },
    after: dialog => {
      $($("[name=username]", dialog).value ? "[name=password]" : "[name=username]", dialog).focus();
      $("[data-register]", dialog).onclick = () => { dialog.close(); ownerRegister(); };
      $("[data-forgot]", dialog).onclick = () => { dialog.close(); ownerForgot(); };
    }
  });
}
function ownerRegister() {
  openForm({
    title: "سجّل مكانك على Pausa", text: "بعد التسجيل ضيف الرومات والأسعار والمواعيد، وقدّم طلب التوثيق عشان تظهر للعملاء.", submit: "إنشاء الحساب", resume: { form: "ownerRegister" },
    fields: [{ name: "name", label: "اسم المكان", attrs: { minlength: 2 } }, { name: "type", label: "نوع المكان", options: Object.entries(TYPES) }, { name: "username", label: "اسم المستخدم", attrs: { minlength: 3, autocomplete: "username", dir: "ltr" } },
      { name: "email", label: "البريد الإلكتروني", type: "email", value: device.get("email"), attrs: { autocomplete: "email", dir: "ltr" } }, { name: "phone", label: "رقم التليفون", type: "tel", attrs: { autocomplete: "tel", dir: "ltr" } }, newPassword],
    onSubmit: async values => { await api("POST", "/api/owner/register", values); device.set("email", values.email.trim().toLowerCase()); device.set("owner", values.username.trim()); await ownerIn(); }
  });
}
const ownerReset = email => askCode({
  kind: "reset", email, title: "كلمة مرور جديدة", submit: "تغيير كلمة المرور", resume: { form: "ownerReset", email },
  send: () => api("POST", "/api/owner/forgot", { email }), fields: [{ ...codeField, wide: false }, newPassword],
  onSubmit: async values => { toast((await api("POST", "/api/owner/reset", { email, ...values })).message); ownerLogin(); }
});
function ownerForgot() {
  openForm({
    title: "نسيت كلمة المرور", submit: "ابعت الرمز", resume: { form: "ownerForgot" }, fields: [{ name: "email", label: "بريد حساب المكان", type: "email", wide: true, value: device.get("email"), attrs: { autocomplete: "email", dir: "ltr" } }],
    onSubmit: ({ email }) => ownerReset(email.trim().toLowerCase())
  });
}
/** Opens the sign-in form that a refresh interrupted. */
function resumeForm() {
  const open = visit.get("open"), next = () => location.pathname === "/" ? go("/account") : render();
  if (!open || role) return visit.set("open", null);
  const forms = { customerLogin: () => customerLogin(next), customerCode: () => customerCode(open.email, next), ownerLogin: () => ownerLogin(), ownerRegister, ownerForgot, ownerReset: () => ownerReset(open.email) };
  if (Object.hasOwn(forms, open.form)) return forms[open.form]();
}

/** A dropped connection must not look like being signed out. */
async function whoAmI() {
  for (let wait = 500; ; wait *= 2) {
    try { return await api("GET", "/api/session"); } catch (error) { if (wait > 4000) throw error; }
    await new Promise(done => setTimeout(done, wait));
  }
}
addEventListener("DOMContentLoaded", async () => {
  let session;
  try { [session, meta] = await Promise.all([whoAmI(), api("GET", "/api/meta").catch(() => meta)]); }
  catch (error) { $("#view").innerHTML = `<div class="empty"><p>${esc(error.message)}</p><p><a href="">حاول تاني</a></p></div>`; return; }
  role = session.role;
  await render();
  await run(null, async () => resumeForm());
});

/* Install as an app. Chrome and Edge announce when it is possible; other browsers do it from their own menu. */
let installPrompt = null;
addEventListener("beforeinstallprompt", event => { event.preventDefault(); installPrompt = event; $("#install").hidden = false; });
addEventListener("appinstalled", () => { $("#install").hidden = true; toast("تطبيق Pausa اتثبّت على جهازك."); });
$("#install").onclick = async () => { await installPrompt?.prompt(); installPrompt = null; $("#install").hidden = true; };
