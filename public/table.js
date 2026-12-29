/* The page behind a table's QR code: the menu, a basket and where each order stands. No sign-in. */
const ORDER = { pending: ["مستني رد المكان", "pending"], accepted: ["جاي لك", "confirmed"], rejected: ["المكان اعتذر عنه", "rejected"] };
async function tablePage(view, token) {
  const stored = "table-" + token, basket = new Map(visit.get(stored)?.basket || []);
  let keys = device.get(stored) || [];
  const load = () => api("GET", `/api/table/${encodeURIComponent(token)}?keys=${keys.join(",")}`);
  let data = await load();
  document.title = `${data.place.name}، ${data.room} | Pausa`;
  view.innerHTML = `<div class="stack narrow" style="margin-inline:auto"></div>`;
  const page = view.firstChild;
  function draw() {
    for (const id of basket.keys()) if (!data.menu.some(m => m.id === id && !m.out)) basket.delete(id);
    visit.set(stored, { basket: [...basket] });
    const total = data.menu.reduce((n, m) => n + m.price * (basket.get(m.id) || 0), 0), count = [...basket.values()].reduce((n, q) => n + q, 0);
    morph(page, `<div class="who">${logoHtml(data.place)}<div><h1>${esc(data.place.name)}</h1><p class="muted">${esc(data.room)}</p></div></div>
      ${data.orders.length ? `<section class="panel stack"><h2>طلباتك</h2><div class="lines">${data.orders.map(o => `<div class="row between" data-id="${o.key}"><span>${o.items.map(i => `${esc(i.name)}${i.qty > 1 ? ` × ${i.qty}` : ""}`).join("، ")}</span><span class="row"><span class="num">${money(o.total)}</span><span class="badge ${ORDER[o.status][1]}">${ORDER[o.status][0]}</span></span></div>`).join("")}</div></section>` : ""}
      <section class="panel stack"><h2>المنيو</h2><div class="lines">${data.menu.map(m => `<div class="row between" data-id="${m.id}"><div><strong>${esc(m.name)}</strong><p class="muted small num">${money(m.price)}</p></div>${m.out ? `<span class="badge">خلص</span>` : `<div class="row stepper">${basket.get(m.id) ? `<button class="btn ghost" data-less="${m.id}" aria-label="قلّل ${esc(m.name)}">−</button><strong class="num" aria-live="polite">${basket.get(m.id)}</strong>` : ""}<button class="btn ${basket.get(m.id) ? "ghost" : ""}" data-more="${m.id}" aria-label="زوّد ${esc(m.name)}">+</button></div>`}</div>`).join("") || `<p class="muted">المكان لسه ما ضافش منيو.</p>`}</div></section>
      ${count ? `<div class="basket panel row between"><strong class="num">${money(total)}</strong><button class="btn" data-order>ابعت الطلب</button></div>` : ""}`);
  }
  draw();
  page.onclick = ({ target }) => {
    const button = target.closest("button"), d = button?.dataset;
    if (!d) return;
    const id = Number(d.more || d.less);
    if (id) {
      const qty = Math.min(20, (basket.get(id) || 0) + (d.more ? 1 : -1));
      if (qty > 0) basket.set(id, qty); else basket.delete(id);
      draw();
      return $(`[data-${d.more || !qty ? "more" : "less"}="${id}"]`, page)?.focus();
    }
    if ("order" in d) openForm({
      title: "تأكيد الطلب", submit: "ابعت الطلب", text: `هيوصل على ${data.room}، والدفع في المكان.`,
      html: `<div class="lines">${data.menu.filter(m => basket.get(m.id)).map(m => sumLine(`${esc(m.name)} × ${basket.get(m.id)}`, m.price * basket.get(m.id))).join("")}</div>`,
      fields: [{ name: "note", label: "ملاحظة (اختياري)", wide: true, required: false, attrs: { maxlength: 200, placeholder: "سكر زيادة" } }],
      onSubmit: async ({ note }) => {
        const { key } = await api("POST", `/api/table/${encodeURIComponent(token)}/orders`, { note, items: [...basket].map(([id, qty]) => ({ id, qty })) });
        keys = [key, ...keys].slice(0, 20); device.set(stored, keys); basket.clear();
        data = await load(); draw(); scrollTo(0, 0); toast("طلبك وصل للمكان.");
      }
    });
  };
  if (page.isConnected) cleanup = stayLive(data.place.id, async () => { const before = data; data = await load(); if (!page.isConnected) return; draw(); if (data.orders.some(o => o.status === "accepted" && before.orders.find(b => b.key === o.key)?.status === "pending")) toast("المكان قبل طلبك، وجاي لك."); });
}

/* The owner's sheet of codes, made to be printed. dashboard.js opens it. */
function qrPages(page, place) {
  async function drawQr() {
    const rooms = await api("GET", "/api/owner/qr");
    if (page.current() !== "qr") return;
    page.paint(`<section class="panel stack no-print"><h2>الطلب من الترابيزة</h2><p class="muted">اطبع الكود وحطه على كل ترابيزة أو روم. العميل بيمسحه بكاميرا الموبايل، ويطلب من المنيو، والطلب يظهرلك في «النهارده» وتقبله بضغطة. لو فيه جلسة شغالة بينزل على حسابها، ولو مفيش بيتسجل بيع كاش.</p>
      ${page.menu().some(m => m.for_sale) ? "" : `<p class="error">المنيو فاضي. ضيف أصناف من «البوفيه والمخزون» الأول.</p>`}
      <div class="row">${rooms.length ? `<button class="btn" data-print-qr>اطبع الأكواد</button><button class="btn ghost" data-renew-qr>غيّر الأكواد</button>` : `<p class="muted">ضيف أول روم من «بيانات المكان».</p>`}</div></section>
      <div class="qr-sheet">${rooms.map(r => `<figure class="qr" data-id="${r.id}">${place().logo ? `<img src="${esc(place().logo)}" alt="">` : ""}<h3>${esc(place().name)}</h3><a href="${esc(r.url)}" target="_blank" rel="noopener" aria-label="افتح صفحة ${esc(r.name)}">${r.svg}</a><figcaption><strong>${esc(r.name)}</strong><span>امسح الكود واطلب من المنيو</span></figcaption></figure>`).join("")}</div>`);
  }
  async function drawScreen() {
    const { url, note } = await api("GET", "/api/owner/screen");
    if (page.current() !== "screen") return;
    page.paint(`<section class="panel stack"><h2>شاشة العرض</h2><p class="muted">افتح اللينك ده من متصفح التلفزيون في مكانك. بيعرض الرومات الفاضية والمشغولة، والأسعار، وعرضك وباقاتك وبطولاتك، وكود يحجزوا بيه من الموبايل، وبيتحدّث لوحده. أسامي العملاء مش بتظهر.</p>
        <p><a class="ltr" href="${esc(url)}" target="_blank" rel="noopener"><strong>${esc(url.replace(/^https?:\/\//, ""))}</strong></a></p>
        <div class="row"><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">افتح الشاشة</a><button class="btn ghost" data-renew-screen>غيّر اللينك</button></div>
        <p class="muted small">في الشاشة نفسها، دوس مرة عشان تملا التلفزيون. لو التلفزيون من غير متصفح، وصّل لابتوب أو أي جهاز أندرويد.</p></section>
      <section class="panel stack"><div class="row between"><h2>رسالتك على الشاشة</h2><button class="btn slim" data-screen-note="${esc(note)}">${note ? "تعديل" : "+ رسالة"}</button></div><p class="${note ? "" : "muted"}">${note ? esc(note) : "مثلاً: ماتش النهارده 9 مساءً، احجز مكانك."}</p></section>`);
  }
  function click(button) {
    if ("renewScreen" in button.dataset) openForm({ title: "تغيّر لينك الشاشة؟", text: "الشاشة المفتوحة دلوقتي هتقف لحد ما تفتح اللينك الجديد.", submit: "غيّره", tone: "bad", onSubmit: async () => { await api("POST", "/api/owner/screen/renew"); await drawScreen(); } });
    else if ("screenNote" in button.dataset) openForm({ title: "رسالتك على الشاشة", submit: "حفظ", draft: false, fields: [{ name: "note", label: "الرسالة (سيبها فاضية عشان تشيلها)", wide: true, required: false, value: button.dataset.screenNote, attrs: { maxlength: 120 } }], onSubmit: async values => { await api("PUT", "/api/owner/screen", values); await drawScreen(); toast("ظهرت على الشاشة."); } });
    else if ("printQr" in button.dataset) print();
    else if ("renewQr" in button.dataset) openForm({ title: "تغيّر كل الأكواد؟", text: "الأكواد المطبوعة هتبطل، وهتحتاج تطبع الجديدة.", submit: "غيّرها", tone: "bad", onSubmit: async () => { await api("POST", "/api/owner/qr/renew"); await drawQr(); } });
    else return false;
    return true;
  }
  return { drawQr, drawScreen, click };
}
