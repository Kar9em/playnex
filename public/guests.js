/* The place's customers by phone number: who comes most, who stopped coming, and who books and doesn't show up. dashboard.js opens this. */
function guestPages(page) {
  const AWAY = 30 * 86400000, SHOWN = 100;
  const VIEWS = [["last", "آخر زيارة"], ["most", "الأكتر زيارة"], ["away", "غابوا من شهر"], ["missed", "ما حضروش"]];
  const NONE = { last: "مفيش عميل بالاسم أو الرقم ده.", most: "مفيش عميل بالاسم أو الرقم ده.", away: "مفيش حد غايب من شهر.", missed: "مفيش حد حجز وما حضرش." };
  const date = cairo({ day: "numeric", month: "long", year: "numeric" });
  const times = (n, [one, two, few, many]) => n === 1 ? one : n === 2 ? two : `${n} ${n <= 10 ? few : many}`;
  const VISITS = ["زيارة واحدة", "زيارتين", "زيارات", "زيارة"];
  const digits = text => text.replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[\s()-]/g, "").replace(/^(\+|00)20(?=1)/, "0");
  let guests = [], view = "last", query = "";
  const away = g => g.last_at !== null && page.now() - g.last_at > AWAY;
  function row(g) {
    const phone = esc(g.phone), about = g.visits ? `${times(g.visits, VISITS)}، دفع ${money(g.spent)}، آخر مرة ${date.format(g.last_at)}` : "لسه ما جاش";
    return `<div class="row between" data-id="${phone}"><div><p><strong>${esc(g.name || "من غير اسم")}</strong> <a class="ltr" href="tel:${phone}">${phone}</a></p><p class="muted small">${about}</p>
      ${g.debt > 0 || g.no_shows ? `<p class="small">${g.debt > 0 ? `<span class="badge pending">عليه ${money(g.debt)}</span> ` : ""}${g.no_shows ? `<span class="badge rejected">حجز وما حضرش ${times(g.no_shows, ["مرة", "مرتين", "مرات", "مرة"])}</span>` : ""}</p>` : ""}</div>
      <a class="btn ghost slim" href="${esc(whatsappLink(g.phone, ""))}" target="_blank" rel="noopener">واتساب</a></div>`;
  }
  function draw() {
    if (!guests.length) return page.paint(`<section class="panel stack"><h2>العملاء</h2><p class="muted">لسه مفيش عملاء. اكتب تليفون العميل وانت بتنهي الجلسة، وهتلاقيه هنا بعدد زياراته وآخر مرة جه. اللي بيحجز من الموقع بيتسجل لوحده بعد ما ييجي.</p></section>`);
    const word = query.trim().toLowerCase(), number = digits(query);
    const found = guests.filter(g => (view === "away" ? away(g) : view === "missed" ? g.no_shows : true) && (!word || g.name.toLowerCase().includes(word) || (/^\+?\d+$/.test(number) && g.phone.includes(number))));
    if (view === "most") found.sort((a, b) => b.visits - a.visits || b.spent - a.spent);
    if (view === "missed") found.sort((a, b) => b.no_shows - a.no_shows);
    page.paint(`<div class="totals"><div><p class="muted small">عملاء متسجلين</p><p class="price num">${guests.length}</p></div><div><p class="muted small">جم أكتر من مرة</p><p class="price num">${guests.filter(g => g.visits > 1).length}</p></div><div><p class="muted small">غابوا من شهر</p><p class="price num">${guests.filter(away).length}</p></div></div>
      <section class="panel stack"><h2>العملاء</h2><p class="muted">بيتجمعوا برقم التليفون اللي بتكتبه وانت بتنهي الجلسة، ومن الحجوزات.</p>
        <input class="bare" type="search" id="guest-search" placeholder="الاسم أو التليفون" aria-label="الاسم أو التليفون" autocomplete="off">
        <div class="chips">${VIEWS.map(([key, label]) => `<button class="chip" data-guests="${key}" aria-pressed="${view === key}">${label}</button>`).join("")}</div>
        <div class="lines">${found.slice(0, SHOWN).map(row).join("") || `<p class="muted">${word ? NONE.last : NONE[view]}</p>`}</div>
        ${found.length > SHOWN ? `<p class="muted small">ظاهر أول ${SHOWN} من ${found.length}. دوّر بالاسم أو الرقم عشان توصل للباقي.</p>` : ""}</section>`);
    const search = $("#guest-search");
    if (search.value !== query) search.value = query;
    search.oninput = () => { query = search.value; draw(); };
  }
  async function drawGuests() {
    guests = await api("GET", "/api/owner/guests");
    if (page.current() === "guests") draw();
  }
  function click(button) {
    if (!button.dataset.guests) return false;
    view = button.dataset.guests;
    draw();
    return true;
  }
  return { drawGuests, click };
}
