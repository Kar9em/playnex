/* A booking the place writes down for someone who called, so nobody takes the same time from the site. dashboard.js opens this. */
function phoneBookings(page) {
  const dayName = cairo({ weekday: "long", day: "numeric", month: "long" });
  const LENGTHS = Array.from({ length: 15 }, (_, i) => 1 + i / 2);
  async function open() {
    const rooms = page.rooms();
    if (!rooms.length) return toast(page.staff ? "لسه مفيش رومات في المكان." : "ضيف أول روم من «بيانات المكان».", true);
    const { days } = await api("GET", "/api/owner/slots");
    if (!days.length) return toast("المكان مقفول الأسبوعين الجايين. راجع «أيام بمواعيد خاصة» في «بيانات المكان».", true);
    openForm({
      title: "حجز بالتليفون", submit: "سجّل الحجز", draft: false, text: "الميعاد بيتقفل على الموقع أول ما تسجله.",
      fields: [{ name: "name", label: "اسم العميل", attrs: { minlength: 2, maxlength: 60, autocomplete: "off" } }, { name: "phone", label: "تليفونه", type: "tel", attrs: { dir: "ltr", autocomplete: "off" } },
        { name: "room", label: "الروم", options: rooms.map(r => [r.id, r.out ? `${r.name} (خارج الخدمة)` : r.name]), value: rooms.find(r => !r.out)?.id }, { name: "mode", label: "نوع اللعب", options: Object.entries(MODES) },
        { name: "date", label: "اليوم", options: days.map(d => [d, dayName.format(new Date(`${d}T12:00:00Z`))]) }, { name: "hours", label: "المدة", options: LENGTHS.map(h => [h, hoursLabel(h * 60)]) },
        { name: "start", label: "من الساعة", wide: true, options: [] }, { name: "note", label: "ملاحظة (اختياري)", wide: true, required: false, attrs: { maxlength: 300 } }],
      after: setup,
      onSubmit: async values => { await api("POST", "/api/owner/bookings", values); await page.reload(); toast("الحجز اتسجل. تقدر تبعتله التأكيد من «واتساب» اللي جنب رقمه."); }
    });
  }
  /** Keeps the list of free times in step with the room, day, length and mode. */
  function setup(dialog) {
    const field = name => $(`[name=${name}]`, dialog), start = field("start"), button = $(".btn", dialog);
    let asked = 0, list = [];
    const show = () => {
      const multi = field("mode").value === "multi" && !field("mode").disabled, chosen = start.value, free = list.filter(s => s.free);
      start.innerHTML = free.map(s => `<option value="${s.start}">${clock(s.start)}، ${money(multi ? s.multi : s.price)}</option>`).join("") || `<option value="">مفيش ميعاد فاضي بالمدة دي</option>`;
      if (free.some(s => String(s.start) === chosen)) start.value = chosen;
      button.disabled = !free.length;
    };
    const load = async () => {
      const mine = ++asked, mode = field("mode"), room = page.rooms().find(r => r.id === Number(field("room").value));
      mode.disabled = !room || room.multi_price === null;
      mode.closest("label").hidden = mode.disabled;
      button.disabled = true;
      $(".error", dialog).textContent = "";
      try {
        const { slots } = await api("GET", `/api/owner/slots?${new URLSearchParams({ room: field("room").value, date: field("date").value, hours: field("hours").value })}`);
        if (mine !== asked) return;
        list = slots;
      } catch (error) {
        if (mine !== asked) return;
        list = [];
        $(".error", dialog).textContent = error.message;
      }
      show();
    };
    for (const name of ["room", "date", "hours"]) field(name).addEventListener("change", load);
    field("mode").addEventListener("change", show);
    load();
  }
  function click(button) {
    if (!("call" in button.dataset)) return false;
    run(button, open);
    return true;
  }
  return { click };
}
