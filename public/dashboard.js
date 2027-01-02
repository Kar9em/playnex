const VERIFY = { pending_review: "قيد المراجعة", needs_review: "قيد المراجعة", approved: "موثّق وظاهر للعملاء", rejected: "الطلب اترفض" };
let dashboardTab = visit.get("tab") || "today";
function rememberTab(key) { dashboardTab = key; visit.set("tab", key); }

async function dashboardPage(view) {
  document.title = "لوحة التحكم | Pausa";
  let place = await api("GET", "/api/me"), board = await api("GET", "/api/owner/board"), clockGap = board.now - Date.now(), menu = await api("GET", "/api/owner/menu");
  const staff = Boolean(place.staff);
  const tabs = staff ? [["today", "النهارده"], ["bookings", "الحجوزات"], ["chats", "الرسايل"], ["shift", "الوردية"], ["care", "الصيانة"]] : [["today", "النهارده"], ["bookings", "الحجوزات"], ["chats", "الرسايل"], ["shift", "الوردية"], ["guests", "العملاء"], ["reviews", "التقييمات"], ["complaints", "الشكاوى"], ["care", "الصيانة"], ["stock", "البوفيه والمخزون"], ["qr", "QR الطلبات"], ["screen", "شاشة العرض"], ["perks", "الأسعار والولاء"], ["money", "الحسابات"], ["reports", "التقارير"], ["events", "البطولات"], ["history", "السجل"], ["staff", "الموظفين"], ["place", "بيانات المكان"], ["verify", "التوثيق"]];
  view.innerHTML = `<div class="stack"><div class="row between"><div class="who" id="who"></div><span id="verification"></span></div><div class="tabs" role="tablist" id="tabs"></div><div id="tab" class="stack"></div></div>`;
  const tab = $("#tab"), pending = () => board.bookings.filter(b => b.status === "pending" && b.start_at > board.now);
  const now = () => Date.now() + clockGap;
  const page = { paint, now, staff, rooms: () => board.rooms, current: () => dashboardTab, shift: () => board.shift, menu: () => menu, packages: () => board.packages, refreshMenu: async () => { menu = await api("GET", "/api/owner/menu"); }, reload: () => reload(), redraw: () => draw[dashboardTab]() };
  const accounts = accountPages(page), team = teamPages(page, accounts), perks = perkPages(page), care = carePages(page, accounts), guests = guestPages(page), calls = phoneBookings(page), special = specialDays(page, () => place, () => refreshMedia()), qr = qrPages(page, () => place);

  // The first drawing of a tab fills it, and later ones change only what is new in it.
  let painted = false;
  function paint(html) {
    if (painted) morph(tab, html); else tab.innerHTML = html;
    painted = true;
  }
  function drawHead() {
    $("#who").innerHTML = `${logoHtml(place)}<div><h1>${esc(place.name)}</h1>${staff ? `<p class="muted small">داخل باسم ${esc(place.staff.name)}</p>` : ""}</div>`;
    $("#verification").innerHTML = place.suspended ? `<span class="badge rejected">الإدارة وقفت ظهور المكان. تواصل معاها.</span>` : `<span class="badge ${place.verification || ""}">${VERIFY[place.verification] || "لسه مش ظاهر للعملاء"}</span>`;
    const counts = { today: board.orders.length, bookings: pending().length, chats: board.unread, stock: board.low_stock, care: board.care, complaints: board.complaints };
    morph($("#tabs"), tabs.map(([key, label]) => `<button class="chip" role="tab" data-tab="${key}" aria-selected="${dashboardTab === key}">${label}${counts[key] ? `<span class="count">${counts[key]}</span>` : ""}</button>`).join(""));
  }
  // A sound for new requests and messages, and once when a session runs past its time.
  let sound = localStorage.getItem("playnex-sound") !== "off";
  const alerted = new Set();
  function beep() {
    if (!sound) return;
    try {
      const audio = beep.audio ||= new AudioContext(), t = audio.currentTime;
      for (const [i, pitch] of [660, 880].entries()) {
        const tone = audio.createOscillator(), volume = audio.createGain();
        tone.frequency.value = pitch;
        volume.gain.setValueAtTime(.2, t + i * .18);
        volume.gain.exponentialRampToValueAtTime(.001, t + i * .18 + .17);
        tone.connect(volume).connect(audio.destination);
        tone.start(t + i * .18); tone.stop(t + i * .18 + .18);
      }
    } catch { /* No sound until the page has been clicked once. */ }
  }
  async function reload() {
    const fresh = await api("GET", "/api/owner/board"), known = new Set(board.bookings.map(b => b.id)), unread = board.unread, grumbles = board.complaints, ordered = new Set(board.orders.map(o => o.id));
    board = fresh;
    if (pending().some(b => !known.has(b.id))) { beep(); toast("طلب حجز جديد."); }
    else if (board.orders.some(o => !ordered.has(o.id))) { beep(); toast("طلب جديد من ترابيزة."); }
    else if (board.complaints > grumbles) { beep(); toast("شكوى جديدة من عميل."); }
    else if (board.unread > unread) { beep(); toast("رسالة جديدة من عميل."); }
    clockGap = board.now - Date.now();
    if (!$("#tabs")) return;
    drawHead();
    if (dashboardTab === "today") drawToday();
    if (dashboardTab === "bookings") drawBookings();
  }
  const act = (button, method, url, body) => run(button, async () => { const result = await api(method, url, body); await reload(); return result; });

  /* Daily board */
  const sessionBill = s => {
    const minutes = Math.max(1, Math.ceil((now() - s.started_at) / 60000));
    const current = s.rate_since === null ? minutes : Math.max(0, Math.ceil((now() - s.rate_since) / 60000));
    // The server sends the points where the price changes (src/pricing.js), so the clock here needs no price rules.
    const since = s.rate_since ?? s.started_at, end = since + current * 60000;
    const time = s.rates.reduce((sum, r, i, all) => sum + Math.max(0, Math.min(end, all[i + 1]?.at ?? end) - r.at) / 3600000 * r.price, 0);
    return Math.round(s.carried + time) + s.items.reduce((sum, i) => sum + i.price * i.qty, 0);
  };
  const duration = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, "0")).join(":"); };
  const nextBooking = r => board.bookings.find(b => b.room_id === r.id && b.status === "confirmed" && b.end_at > now() && b.id !== r.session?.booking_id);
  function roomCard(r) {
    const s = r.session, next = nextBooking(r);
    const nextLine = next ? `<p class="small muted">${next.start_at <= now() + 1800000 ? "حجز" : "الحجز الجاي"}: ${esc(next.customer_name)}، ${next.start_at - now() > 64800000 ? dayAndTime(next.start_at) : clock(next.start_at)}</p>` : "";
    const head = `<div class="row between"><h3>${esc(r.name)}</h3><span class="muted small">${consoleHtml(r.console_type)}، ${rateText(r)}</span></div>${r.now && !s ? `<p class="small"><strong>${esc(r.now.name)}:</strong> ${r.now.multi === null ? money(r.now.single) : `سنجل ${money(r.now.single)}، مالتي ${money(r.now.multi)}`} للساعة دلوقتي</p>` : ""}`;
    if (!s && r.out) return `<div class="room" data-room="${r.id}">${head}<p class="muted">خارج الخدمة: ${esc(r.out)}</p>${nextLine}<div><button class="btn ghost slim" data-tab="care">افتح الصيانة</button></div></div>`;
    if (!s) return `<div class="room" data-room="${r.id}">${head}<p class="${r.status}">${r.status === "available" ? "فاضية" : "مشغولة"}</p>${nextLine}<div class="row">
      ${next && next.start_at <= now() + 1800000 ? `<button class="btn slim" data-arrived="${next.id}">${esc(next.customer_name)} وصل، ابدأ</button>` : ""}<button class="btn slim ${next && next.start_at <= now() + 1800000 ? "ghost" : ""}" data-start>ابدأ جلسة</button>
      <button class="btn ghost slim" data-toggle="${r.status === "available" ? "occupied" : "available"}">${r.status === "available" ? "علّمها مشغولة" : "علّمها فاضية"}</button></div></div>`;
    return `<div class="room live" data-room="${r.id}" data-session="${s.id}">${head}<div class="timer num" data-since="${s.started_at}" data-planned="${s.planned_minutes || ""}"></div>
      <p class="small muted">${s.customer_name ? esc(s.customer_name) + "، " : ""}بدأت ${clock(s.started_at)}${s.planned_minutes ? `، تخلص ${clock(s.started_at + s.planned_minutes * 60000)}` : "، وقت مفتوح"}${r.multi_price !== null || s.mode === "multi" ? `، <strong>${MODES[s.mode]}</strong>` : ""}</p>
      ${s.items.length ? `<div class="small">${s.items.map(i => `<div class="row between"><span>${esc(i.name)}${i.qty > 1 ? ` × ${i.qty}` : ""}</span><span class="num">${money(i.price * i.qty)} <button class="link" data-remove-item="${i.id}" aria-label="شيل ${esc(i.name)}">شيل</button></span></div>`).join("")}</div>` : ""}${nextLine}
      <div class="row between"><strong class="num" data-bill></strong><div class="row"><button class="btn ghost slim" data-item>+ طلب</button><button class="btn slim" data-end>إنهاء وحساب</button></div></div>
      <div class="row small">${s.planned_minutes ? `<button class="link" data-more-time>زوّد الوقت</button>` : ""}${r.multi_price === null && s.mode === "single" ? "" : `<button class="link" data-mode="${s.mode === "multi" ? "single" : "multi"}">حوّلها ${MODES[s.mode === "multi" ? "single" : "multi"]}</button>`}${board.rooms.length > 1 ? `<button class="link" data-move>انقل لروم تانية</button>` : ""}</div></div>`;
  }
  function tick() {
    for (const el of document.querySelectorAll("[data-since]")) {
      const since = Number(el.dataset.since), planned = Number(el.dataset.planned) * 60000, card = el.closest(".room");
      el.textContent = duration(now() - since);
      const over = Boolean(planned) && now() > since + planned;
      card.classList.toggle("over", over);
      const alarm = `${card.dataset.session}/${el.dataset.planned}`; // more time means a new alarm
      if (over && !alerted.has(alarm)) { alerted.add(alarm); beep(); toast(`وقت ${$("h3", card).textContent} خلص.`); }
      $("[data-bill]", card).textContent = money(sessionBill(board.rooms.find(r => r.id === Number(card.dataset.room)).session));
    }
  }
  const orderCard = o => `<div class="row between" data-id="${o.id}"><div><p><strong>${esc(o.room_name)}</strong>، ${clock(o.created_at)}${board.rooms.find(r => r.id === o.room_id)?.session ? "" : ` <span class="badge pending">من غير جلسة، هيتسجل بيع كاش</span>`}</p><p>${o.items.map(i => `${esc(i.name)} × ${i.qty}`).join("، ")}</p>${o.note ? `<p class="muted small">${esc(o.note)}</p>` : ""}</div>
    <div class="row"><strong class="num">${money(o.total)}</strong><button class="btn good slim" data-order-act="accept" data-id="${o.id}">قبول</button><button class="btn ghost slim" data-order-act="reject" data-id="${o.id}">رفض</button></div></div>`;
  function drawToday() {
    const steps = [[place.logo, "اللوجو"], [place.open_minute !== null, "مواعيد الفتح والقفل"], [place.governorate, "المحافظة"], [board.rooms.length, "روم واحدة على الأقل"], [place.verification, "طلب التوثيق"]];
    paint(`${staff || place.verification === "approved" ? "" : `<section class="panel stack"><h2>عشان مكانك يظهر للعملاء</h2><ul class="steps">${steps.map(([done, label]) => `<li class="${done ? "done" : ""}">${label}</li>`).join("")}</ul></section>`}
      ${staff ? "" : `<div class="totals"><div><p class="muted small">إيراد النهارده</p><p class="price num">${money(board.today.total)}</p></div><div><p class="muted small">جلسات النهارده</p><p class="price num">${board.today.count}</p></div><div><p class="muted small">منها طلبات</p><p class="price num">${money(board.today.items)}</p></div><div><p class="muted small">آخر 7 أيام</p><p class="price num">${money(board.week.total)}</p></div></div>`}
      ${board.orders.length ? `<section class="panel stack" id="orders"><h2>طلبات من الترابيزات</h2><div class="lines">${board.orders.map(orderCard).join("")}</div></section>` : ""}
      <div class="row"><button class="btn ghost slim" data-counter>+ بيع من غير جلسة</button>${board.packages.length ? `<button class="btn ghost slim" data-sell-package>+ بيع باقة</button>` : ""}${board.shift ? `<span class="muted small">الوردية مفتوحة باسم ${esc(board.shift.name)} من ${clock(board.shift.opened_at)}</span>` : `<button class="btn ${staff ? "" : "ghost"} slim" data-open-shift>افتح وردية</button>`}</div><div class="board">${board.rooms.map(roomCard).join("")}</div>${board.rooms.length ? `<p class="muted small">يوم الحساب بيبدأ 6 الصبح، عشان سهرة الليل تفضل في نفس اليوم. <button class="link" data-sound>${sound ? "اقفل صوت التنبيهات" : "شغّل صوت التنبيهات"}</button></p>` : `<div class="empty">ضيف أول روم من «بيانات المكان».</div>`}`);
    tick();
  }

  /* Bookings */
  function bookingRow(b) {
    const started = b.start_at <= now();
    const live = board.rooms.some(r => r.session?.booking_id === b.id), friends = b.group_id ? board.bookings.filter(x => x.group_id === b.group_id && x.status === b.status).length : 1;
    const buttons = live ? `<span class="badge confirmed">بيلعب دلوقتي</span>` : b.status === "pending" ? (started ? `<span class="badge">الميعاد عدى من غير رد</span>` : `<button class="btn good slim" data-act="confirm">${friends > 1 ? "تأكيد الكل" : "تأكيد"}</button><button class="btn ghost slim" data-act="reject">${friends > 1 ? "رفض الكل" : "رفض"}</button>`)
      : `${started || b.start_at - now() < 1800000 ? `<button class="btn slim" data-act="start">وصل، ابدأ الجلسة</button>` : ""}${started ? `<button class="btn ghost slim" data-act="complete">تم من غير عدّاد</button><button class="btn ghost slim" data-act="no_show">ما حضرش</button>` : `<button class="btn ghost slim" data-act="cancel">إلغاء</button>`}`;
    const whatsapp = b.status === "confirmed" ? ` <a href="${esc(whatsappLink(b.customer_phone, `أهلاً ${b.customer_name}، حجزك في ${place.name} مؤكد: ${b.room_name}، ${dayAndTime(b.start_at)}. كود الحجز ${b.code}`))}" target="_blank" rel="noopener">واتساب</a>` : "";
    return `<div class="row between" data-booking="${b.id}"><div><p><strong>${esc(b.customer_name)}</strong> <a class="ltr" href="tel:${esc(b.customer_phone)}">${esc(b.customer_phone)}</a>${whatsapp}</p><p>${esc(b.room_name)}${b.mode === "multi" ? " (مالتي)" : ""}${b.by_place ? ` <span class="badge">بالتليفون</span>` : ""}${friends > 1 ? ` <span class="badge">حجز جماعي، ${friends} رومات</span>` : ""}، ${dayAndTime(b.start_at)} لحد ${clock(b.end_at)}</p><p class="muted small">${money(b.price)}، كود <span class="ltr">${esc(b.code)}</span>${b.note ? `، ${esc(b.note)}` : ""}</p></div><div class="row">${buttons}</div></div>`;
  }
  function drawBookings() {
    const waiting = pending(), rest = board.bookings.filter(b => b.status === "confirmed");
    paint(`<section class="panel stack"><h2>مستنية ردك</h2><div class="lines">${waiting.map(bookingRow).join("") || `<p class="muted">مفيش طلبات جديدة.</p>`}</div></section>
      <section class="panel stack"><div class="row between"><h2>حجوزات مؤكدة</h2><button class="btn slim" data-call>+ حجز بالتليفون</button></div><div class="lines">${rest.map(bookingRow).join("") || `<p class="muted">مفيش حجوزات مؤكدة جاية.</p>`}</div></section>`);
  }
  async function drawChats() {
    const list = await api("GET", "/api/owner/conversations");
    if (dashboardTab === "chats") paint(`<section class="panel">${threads(list.map(c => ({ ...c, title: c.customer_name })), "لسه مفيش رسايل من العملاء.")}</section>`);
  }
  async function drawHistory() {
    const { sessions, bookings } = await api("GET", "/api/owner/history");
    if (dashboardTab !== "history") return;
    paint(`<div class="split"><section class="panel stack"><div class="row between"><h2>آخر الجلسات</h2><a class="btn ghost slim" href="/api/owner/export.csv" download>تنزيل لـ Excel</a></div><div class="lines">${sessions.map(s => `<div class="row between"><div><strong>${esc(s.room_name)}</strong><p class="muted small">${dayAndTime(s.started_at)} لحد ${clock(s.ended_at)}${s.by_name ? `، حاسبها ${esc(s.by_name)}` : ""}</p></div><div class="row"><strong class="num">${money(s.total)}</strong><button class="btn ghost slim" data-receipt="${s.id}">فاتورة واتساب</button></div></div>`).join("") || `<p class="muted">لسه مفيش جلسات.</p>`}</div></section>
      <section class="panel stack"><h2>حجوزات سابقة</h2><div class="lines">${bookings.map(b => `<div class="row between"><div><strong>${esc(b.customer_name)}</strong><p class="muted small">${esc(b.room_name)}، ${dayAndTime(b.start_at)}</p></div><span class="badge ${b.status}">${b.status === "no_show" ? "ما حضرش" : BOOKING[b.status]}</span></div>`).join("") || `<p class="muted">لسه مفيش حجوزات سابقة.</p>`}</div></section></div>`);
  }

  async function drawEvents() {
    const list = await api("GET", "/api/owner/tournaments");
    if (dashboardTab !== "events") return;
    paint(`<section class="panel stack"><div class="row between"><h2>البطولات</h2><button class="btn slim" data-add-event>+ بطولة</button></div><div class="lines">${list.map(t => `<div class="stack" style="gap:4px"><div class="row between"><h3>${esc(t.title)}</h3><button class="btn ghost slim" data-delete-event="${t.id}" data-title="${esc(t.title)}">${t.starts_at > now() ? "إلغاء البطولة" : "حذف"}</button></div>
      <p><bdi>${esc(t.game)}</bdi>، ${dayAndTime(t.starts_at)}</p><p class="muted small">${t.players} من ${t.max_players} لاعب، ${t.fee ? `الاشتراك ${money(t.fee)}` : "مجانية"}${t.prize ? `، الجايزة: ${esc(t.prize)}` : ""}</p>
      ${t.list.length ? `<details><summary>المشتركين</summary>${t.list.map((p, i) => `<p>${i + 1}. ${esc(p.name)} <a class="ltr" href="tel:${esc(p.phone)}">${esc(p.phone)}</a></p>`).join("")}</details>` : ""}</div>`).join("") || `<p class="muted">اعمل أول بطولة، وهتظهر للعملاء في صفحة البطولات.</p>`}</div></section>`);
  }

  /* Place details */
  const timeValue = m => m === null ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const partsOf = p => JSON.stringify([p.rooms, p.photos, p.logo, p.offer, p.offer_until, p.located, p.special_days, p.outside]);
  let drawnParts;
  function drawPlace() {
    drawnParts = partsOf(place);
    const locked = place.verification === "approved", off = String(place.closed_days || "").split(",").filter(Boolean);
    tab.innerHTML = `<section class="panel stack"><div class="row between"><h2>الرومات</h2><button class="btn slim" data-add-room>+ روم</button></div>
        <div class="lines">${place.rooms.map(r => `<div class="row between" data-edit="${r.id}"><div><strong>${esc(r.name)}</strong><p class="muted small">${consoleHtml(r.console_type)}، ${r.console_type === "PC" ? "" : `${r.controllers} دراع، `}${rateText(r)}</p></div><div class="row"><button class="btn ghost slim" data-edit-room>تعديل</button><button class="btn ghost slim" data-delete-room>حذف</button></div></div>`).join("") || `<p class="muted">لسه مفيش رومات.</p>`}</div></section>
      <section class="panel stack"><div class="row between"><h2>عرض على صفحتك</h2><div class="row"><button class="btn slim" data-offer>${place.offer ? "تعديل" : "+ عرض"}</button>${place.offer ? `<button class="btn ghost slim" data-offer-off>شيل العرض</button>` : ""}</div></div>
        ${place.offer ? `${offerHtml(place)}${place.offer_until && place.offer_until < isoDay(now() - 6 * 3600000) ? `<p class="muted small">العرض ده خلص ومش ظاهر للعملاء.</p>` : ""}` : `<p class="muted">اكتب عرض زي «ساعتين والتالتة هدية»، وهيظهر للعملاء على كارت المكان وصفحته.</p>`}</section>
      ${special.html()}
      <section class="panel stack"><h2>الموقع على الخريطة</h2><p class="muted">${place.located ? "موقعك متحدد، ومكانك بيظهر للي بيدوّر على «الأقرب ليا»." : "لسه مش متحدد. وانت في المكان، افتح الصفحة من موبايلك ودوس الزرار، عشان تظهر للي بيدوّر على «الأقرب ليا»."}</p><div><button class="btn ${place.located ? "ghost" : ""} slim" data-locate>${place.located ? "حدّده تاني من هنا" : "أنا في المكان دلوقتي، حدّد موقعي"}</button></div></section>
      <section class="panel stack"><h2>الصور</h2><div class="row"><div class="logo">${place.logo ? `<img src="${esc(place.logo)}" alt="اللوجو">` : "؟"}</div><label class="field">اللوجو (لحد 2MB)<input type="file" id="logo" accept="image/png,image/jpeg,image/webp"></label></div>
        <div class="thumbs">${place.photos.map(x => `<figure><img src="${esc(x.url)}" alt=""><button class="link small" data-photo="${x.id}">حذف</button></figure>`).join("")}</div>
        <label class="field">ضيف صور للمكان (لحد 8 صور، 5MB للصورة)<input type="file" id="photos" multiple accept="image/png,image/jpeg,image/webp"></label></section>
      <form class="panel stack" id="profile"><h2>البيانات والمواعيد</h2><div class="fields">
        ${[{ name: "name", label: locked ? "الاسم (موثّق، يتغيّر من الإدارة)" : "الاسم", value: place.name, attrs: locked ? { readonly: "" } : {} }, { name: "phone", label: "التليفون", type: "tel", value: place.phone, attrs: { dir: "ltr" } }, { name: "secondary_phone", label: "تليفون تاني (اختياري)", type: "tel", required: false, value: place.secondary_phone, attrs: { dir: "ltr" } },
          { name: "governorate", label: "المحافظة", value: place.governorate, options: [["", "اختار"], ...meta.governorates.map(g => [g, g])] }, { name: "area", label: "المنطقة", value: place.area, required: false }, { name: "address", label: "العنوان", value: place.address, required: false },
          { name: "open_time", label: "بيفتح الساعة", type: "time", value: timeValue(place.open_minute) }, { name: "close_time", label: "بيقفل الساعة", type: "time", value: timeValue(place.close_minute) }, { name: "opening_hours", label: "ملاحظة على المواعيد (اختياري)", required: false, value: place.opening_hours }].map(fieldHtml).join("")}
        <div class="wide stack" style="gap:6px"><span class="muted small">أيام الإجازة. لو المكان 24 ساعة، اكتب نفس الساعة في الفتح والقفل.</span><div class="row">${WEEKDAYS.map((d, i) => `<label class="check"><input type="checkbox" name="closed_days" value="${i}" ${off.includes(String(i)) ? "checked" : ""}>${d}</label>`).join("")}</div></div>
        ${[{ name: "description", label: "وصف المكان", type: "textarea", required: false, wide: true, value: place.description, attrs: { maxlength: 1200 } }, { name: "maps_url", label: "رابط الخريطة", type: "url", required: false, value: place.maps_url, attrs: { dir: "ltr", placeholder: "https://" } }, { name: "social_url", label: "رابط السوشيال", type: "url", required: false, value: place.social_url, attrs: { dir: "ltr", placeholder: "https://" } }, { name: "booking_enabled", label: "استقبل حجوزات من الموقع", type: "checkbox", value: place.booking_enabled }].map(fieldHtml).join("")}
      </div><div><button class="btn">حفظ البيانات</button></div></form>
      <section class="panel stack"><h2>نسخة احتياطية</h2><p class="muted">كل المتسجل عن مكانك في ملف Excel واحد: الجلسات والحجوزات والحسابات والمخزون والشكك والعملاء. احتفظ بيه عندك، وفيه تليفونات عملاءك فمتبعتوش لحد.</p><div><a class="btn ghost slim" href="/api/owner/backup.xlsx" download>نزّل النسخة</a></div></section>`;
    const dropDraft = keepDraft($("#profile"), "profile");
    $("#profile").onsubmit = event => {
      event.preventDefault();
      const form = new FormData(event.target);
      run($("#profile .btn"), async () => {
        place = await api("PUT", "/api/place", { ...Object.fromEntries(form), closed_days: form.getAll("closed_days"), booking_enabled: form.has("booking_enabled") });
        dropDraft(); drawHead(); toast("البيانات اتحفظت.");
      });
    };
    const upload = (input, field, url) => input.onchange = () => run(input, async () => {
      const form = new FormData();
      for (const file of input.files) form.append(field, file);
      await api("POST", url, form);
      await refreshMedia();
    });
    upload($("#logo"), "logo", "/api/place/logo");
    upload($("#photos"), "photos", "/api/place/photos");
  }
  // Keeps whatever is typed in the details form but not saved yet.
  async function refreshMedia() {
    const typed = $("#profile"), handler = typed.onsubmit;
    place = await api("GET", "/api/me");
    drawHead(); drawPlace();
    $("#profile").replaceWith(typed);
    typed.onsubmit = handler;
  }
  function editRoom(room) {
    openForm({
      title: room ? "تعديل الروم" : "روم جديدة",
      fields: [{ name: "name", label: "اسم الروم", value: room?.name, attrs: { maxlength: 60 } }, { name: "hourly_price", label: "سعر الساعة (جنيه)", type: "number", value: room?.hourly_price, attrs: { min: 0, step: "any" } }, { name: "multi_price", label: "سعر ساعة المالتي (اختياري)", type: "number", required: false, value: room?.multi_price, attrs: { min: 0, step: "any" } },
        { name: "console_type", label: "الجهاز", value: room?.console_type, options: meta.consoles.map(c => [c, CONSOLE(c)]) }, { name: "controllers", label: "عدد الدراعات", type: "number", value: room?.controllers || 2, attrs: { min: 1, max: 8 } }],
      onSubmit: async values => { await api(room ? "PUT" : "POST", room ? `/api/rooms/${room.id}` : "/api/rooms", values); await refreshMedia(); }
    });
  }

  /* Verification */
  async function drawVerify() {
    const { application, verifiedEmail } = await api("GET", "/api/business/application");
    if (dashboardTab !== "verify") return;
    if (application && application.status !== "rejected") {
      tab.innerHTML = `<section class="panel stack"><h2>${VERIFY[application.status]}</h2><p class="muted">${application.status === "approved" ? "علامة التوثيق ظاهرة على صفحة مكانك." : "طلبك عند إدارة Pausa. هنبلغك على بريد الحساب لما يتراجع."}</p></section>`;
      return;
    }
    // The account's email is used as it is. It can only be corrected when its code doesn't arrive.
    const a = application || {}, usual = verifiedEmail || a.business_email || place.email;
    const emailField = { name: "business_email", label: "بريد المحل", type: "email", wide: true, value: usual, attrs: { dir: "ltr" } };
    tab.innerHTML = `<form class="panel stack" id="apply"><h2>طلب التوثيق</h2><p class="muted">الصور والبيانات دي للإدارة بس، ومش بتظهر للعملاء.</p>${application ? `<p class="error">الطلب السابق اترفض.${a.admin_note ? ` السبب: ${esc(a.admin_note)}` : ""} عدّل البيانات وقدّم تاني.</p>` : ""}${usual ? `<div id="mail" class="row"><span>البريد: <bdi>${esc(usual)}</bdi>${verifiedEmail ? ` <span class="verified">✓ متأكد</span>` : ""}</span><input type="hidden" name="business_email" value="${esc(usual)}"></div>` : ""}
      <div class="fields">${[...(usual ? [] : [emailField]), { name: "phone", label: "التليفون", type: "tel", value: a.phone || place.phone, attrs: { dir: "ltr" } }, { name: "address", label: "العنوان بالتفصيل", wide: true, value: a.address || place.address, attrs: { minlength: 5 } },
        { name: "maps_url", label: "رابط الخريطة (اختياري)", type: "url", required: false, value: a.maps_url || place.maps_url, attrs: { dir: "ltr" } }, { name: "social_url", label: "رابط السوشيال (اختياري)", type: "url", required: false, value: a.social_url || place.social_url, attrs: { dir: "ltr" } },
        { name: "description", label: "وصف مختصر", type: "textarea", wide: true, value: a.description || place.description, attrs: { minlength: 10, maxlength: 1200 } }, { name: "evidence", label: "صور حقيقية للمكان (لحد 5 صور، 5MB للصورة)", type: "file", wide: true, attrs: { multiple: "", accept: "image/png,image/jpeg,image/webp" } }].map(fieldHtml).join("")}</div>
      <div><button class="btn">إرسال الطلب</button></div></form>`;
    let confirmed = verifiedEmail;
    const form = $("#apply"), dropDraft = keepDraft(form, "apply");
    const wrongEmail = () => { if ($("#mail")) $("#mail").innerHTML = fieldHtml(emailField); form.elements.business_email.focus(); };
    const send = async () => {
      const body = new FormData(form), photos = body.getAll("evidence");
      body.delete("evidence");
      for (const photo of photos) body.append("evidence", await shrinkImage(photo), "photo.jpg");
      const { message } = await api("POST", "/api/business/apply", body); dropDraft(); toast(message); place = await api("GET", "/api/me"); drawHead(); await drawVerify(); };
    form.onsubmit = event => {
      event.preventDefault();
      const email = form.elements.business_email.value.trim().toLowerCase();
      run($(".btn", form), async () => {
        if (confirmed === email) return send();
        await askCode({
          kind: "business", email, title: "أكد بريد المحل", submit: "تأكيد وإرسال الطلب", wrongEmail, send: () => api("POST", "/api/business/request-email-code", { email }),
          onSubmit: async ({ code }) => { if (confirmed !== email) { await api("POST", "/api/business/verify-email-code", { email, code }); confirmed = email; } await send(); }
        });
      });
    };
  }

  const draw = { today: drawToday, bookings: drawBookings, chats: drawChats, qr: qr.drawQr, screen: qr.drawScreen, care: care.drawCare, complaints: care.drawComplaints, reviews: care.drawReviews, guests: guests.drawGuests, perks: perks.drawPerks, shift: team.drawShift, staff: team.drawStaff, stock: accounts.drawStock, money: accounts.drawMoney, reports: accounts.drawReports, events: drawEvents, history: drawHistory, place: drawPlace, verify: drawVerify };
  async function show(key) {
    if (!tabs.some(([known]) => known === key)) key = "today";
    rememberTab(key);
    drawHead();
    $("#tabs [aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (key === "place" || key === "today") place = await api("GET", "/api/me");
    painted = false;
    if (dashboardTab === key) await draw[key]();
  }
  /** Something changed, maybe from another device: brings the open tab up to date. */
  async function refresh() {
    const before = place, tabKey = dashboardTab;
    place = await api("GET", "/api/me");
    await reload();
    if (!tab.isConnected || dashboardTab !== tabKey) return;
    if (tabKey === "place") { if (drawnParts !== partsOf(place) && !tab.contains(document.activeElement)) await refreshMedia(); }
    else if (tabKey === "verify") { if (before.verification !== place.verification) await drawVerify(); }
    else if (!["today", "bookings"].includes(tabKey) && !document.activeElement?.closest("#range")) await draw[tabKey]();
  }

  view.firstChild.onclick = event => {
    const hit = selector => event.target.closest(selector);
    const button = hit("button");
    if (!button) return;
    const room = board.rooms.find(r => r.id === Number(hit("[data-room]")?.dataset.room)), d = button.dataset;
    if (d.tab) return run(null, () => show(d.tab));
    if (accounts.click(button) || team.click(button) || perks.click(button) || qr.click(button) || care.click(button) || guests.click(button) || calls.click(button) || special.click(button)) return;
    if (d.orderAct) return act(button, "POST", `/api/owner/orders/${d.id}/${d.orderAct}`).then(done => { if (done && d.orderAct === "accept") toast(done.on_session ? "الطلب نزل على حساب الجلسة." : "الطلب اتقبل واتسجل بيع كاش."); });
    if (d.chat) return openChat(Number(d.chat), "owner", d.title, () => { drawChats().catch(() => {}); reload().catch(() => {}); });
    if (d.act) {
      const id = hit("[data-booking]").dataset.booking, called = board.bookings.find(b => b.id === Number(id))?.by_place, go = () => act(button, "POST", `/api/owner/bookings/${id}/${d.act}`);
      if (!["reject", "cancel", "no_show"].includes(d.act)) return go();
      return openForm({ title: { reject: "ترفض طلب الحجز؟", cancel: "تلغي الحجز المؤكد؟", no_show: "العميل ما حضرش؟" }[d.act], text: { reject: "العميل هيشوف الرد في «حجوزاتي».", cancel: called ? "الحجز ده بالتليفون، فالموقع مش هيبلغ العميل. كلّمه انت." : "العميل هيوصله إيميل بالإلغاء.", no_show: "" }[d.act], submit: "أيوه", tone: "bad", onSubmit: async () => { await api("POST", `/api/owner/bookings/${id}/${d.act}`); await reload(); } });
    }
    if (d.arrived) return act(button, "POST", `/api/owner/bookings/${d.arrived}/start`);
    if (d.toggle) return act(button, "PUT", `/api/rooms/${room.id}`, { status: d.toggle });
    if ("start" in d) return openForm({
      title: `جلسة في ${room.name}`, submit: "ابدأ العدّاد", fields: [...(room.multi_price === null ? [] : [{ name: "mode", label: "نوع اللعب", wide: true, options: [["single", `سنجل، ${money(room.now?.single ?? room.hourly_price)} للساعة`], ["multi", `مالتي، ${money(room.now?.multi ?? room.multi_price)} للساعة`]] }]), { name: "planned_minutes", label: "المدة", wide: true, options: [["", "وقت مفتوح"], [30, "نص ساعة"], [60, "ساعة"], [90, "ساعة ونص"], [120, "ساعتين"], [180, "3 ساعات"], [240, "4 ساعات"]], required: false }],
      onSubmit: async values => { await api("POST", `/api/rooms/${room.id}/session`, values); await reload(); }
    });
    if (d.mode) return act(button, "POST", `/api/sessions/${room.session.id}/mode`, { mode: d.mode }).then(done => { if (done) toast(`${room.name} بقت ${MODES[d.mode]} من دلوقتي. اللي فات اتحسب بسعره.`); });
    if ("moreTime" in d) {
      const next = nextBooking(room);
      return openForm({
        title: `زوّد وقت ${room.name}`, submit: "زوّد", text: next ? `خد بالك: الروم عليها حجز لـ ${next.customer_name}، ${dayAndTime(next.start_at)}.` : "",
        fields: [{ name: "minutes", label: "هتزود قد إيه؟", wide: true, required: false, options: [[30, "نص ساعة"], [60, "ساعة"], [90, "ساعة ونص"], [120, "ساعتين"], ["", "خليها وقت مفتوح"]] }],
        onSubmit: async values => { await api("POST", `/api/sessions/${room.session.id}/time`, values); await reload(); }
      });
    }
    if ("move" in d) {
      const free = board.rooms.filter(r => !r.session && !r.out && r.status === "available");
      if (!free.length) return toast("مفيش روم فاضية دلوقتي.", true);
      return openForm({
        title: `انقل جلسة ${room.name}`, submit: "انقل", text: "الوقت والطلبات بيتنقلوا معاها. اللي فات بيتحسب بسعر الروم القديمة، والباقي بسعر الجديدة.",
        fields: [{ name: "room_id", label: "الروم الجديدة", wide: true, options: free.map(r => { const next = nextBooking(r); return [r.id, `${r.name}، ${rateText(r)}${next ? ` (محجوزة ${dayAndTime(next.start_at)})` : ""}`]; }) }],
        onSubmit: async values => { await api("POST", `/api/sessions/${room.session.id}/move`, values); await reload(); toast("الجلسة اتنقلت."); }
      });
    }
    if ("item" in d) return accounts.orderForm({ title: `طلب لـ ${room.name}`, submit: "ضيف للحساب", url: `/api/sessions/${room.session.id}/items` });
    if ("sound" in d) { sound = !sound; localStorage.setItem("playnex-sound", sound ? "on" : "off"); drawToday(); return beep(); }
    if ("addEvent" in d) return openForm({
      title: "بطولة جديدة", submit: "إعلان البطولة",
      fields: [{ name: "title", label: "اسم البطولة", wide: true, attrs: { minlength: 3, maxlength: 80 } }, { name: "game", label: "اللعبة", attrs: { maxlength: 60 } }, { name: "max_players", label: "عدد اللاعبين", type: "number", value: 16, attrs: { min: 2, max: 256 } }, { name: "date", label: "اليوم", type: "date" }, { name: "time", label: "الساعة", type: "time" },
        { name: "fee", label: "الاشتراك (0 لو مجاني)", type: "number", value: 0, attrs: { min: 0, step: "any" } }, { name: "prize", label: "الجايزة (اختياري)", required: false, attrs: { maxlength: 120 } }],
      onSubmit: async values => { await api("POST", "/api/owner/tournaments", values); await drawEvents(); }
    });
    if (d.deleteEvent) return openForm({ title: `تحذف ${d.title}؟`, text: "لو البطولة لسه جاية، المشتركين هيوصلهم إشعار بالإلغاء.", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/tournaments/${d.deleteEvent}`); await drawEvents(); } });
    if (d.removeItem) return act(button, "DELETE", `/api/sessions/${room.session.id}/items/${d.removeItem}`);
    if ("end" in d) return run(button, async () => {
      const bill = await api("GET", `/api/sessions/${room.session.id}/bill`), { session } = room;
      openForm({
        title: `حساب ${room.name}`, submit: "إنهاء الجلسة", draft: false,
        html: `<div class="lines"><div class="row between"><span>وقت اللعب، ${bill.minutes} دقيقة</span><span class="num">${money(bill.time_amount)}</span></div><div class="row between"><span>الطلبات</span><span class="num">${money(bill.items_amount)}</span></div></div>`,
        fields: [{ name: "total", label: "حساب الجلسة (عدّله لو فيه خصم)", type: "number", wide: true, value: bill.total, attrs: { min: 0, step: "any" } }, paidField, ...perks.guestFields(session), ...accounts.debtFields(true)],
        after: dialog => { perks.guestSetup(dialog, session, bill); accounts.debtSetup(dialog); },
        onSubmit: async values => { await api("POST", `/api/sessions/${session.id}/end`, perks.guestValues(values)); await reload(); if (values.guest_phone) await perks.receipt(session.id, place.name); toast(`${room.name} بقت فاضية.${values.on_debt ? " والحساب اتكتب في «الشكك»." : ""}`); }
      });
    });
    const edited = place.rooms.find(r => r.id === Number(hit("[data-edit]")?.dataset.edit));
    if ("offer" in d) return openForm({
      title: "عرض على صفحتك", submit: "نشر العرض", text: "بيظهر للعملاء على كارت المكان وصفحته.",
      fields: [{ name: "offer", label: "العرض", wide: true, value: place.offer, attrs: { maxlength: 140, placeholder: "ساعتين والتالتة هدية" } }, { name: "offer_until", label: "آخر يوم (اختياري)", type: "date", wide: true, required: false, value: place.offer_until, attrs: { min: isoDay(now() - 6 * 3600000) } }],
      onSubmit: async values => { await api("PUT", "/api/owner/offer", values); await refreshMedia(); toast("العرض ظاهر على صفحتك."); }
    });
    if ("offerOff" in d) return run(button, async () => { await api("PUT", "/api/owner/offer", { offer: "" }); await refreshMedia(); toast("العرض اتشال."); });
    if ("locate" in d) return run(button, async () => { await api("PUT", "/api/owner/location", await whereAmI()); await refreshMedia(); toast("موقع مكانك اتحفظ."); });
    if ("addRoom" in d) return editRoom();
    if ("editRoom" in d) return editRoom(edited);
    if ("deleteRoom" in d) return openForm({ title: `تحذف ${edited.name}؟`, submit: "حذف الروم", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/rooms/${edited.id}`); await refreshMedia(); } });
    if (d.receipt) return run(button, () => perks.receipt(d.receipt, place.name));
    if (d.photo) return run(button, async () => { await api("DELETE", `/api/place/photos/${d.photo}`); await refreshMedia(); });
  };
  await show(dashboardTab);
  if (!tab.isConnected) return;
  const timer = setInterval(tick, 1000), stop = stayLive("mine", refresh);
  cleanup = () => { clearInterval(timer); stop(); };
}
