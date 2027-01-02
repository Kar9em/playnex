/* Dates when the place is closed or keeps other hours, in the place's details. dashboard.js draws and opens this. */
function specialDays(page, place, redraw) {
  const today = () => isoDay(page.now() - 6 * 3600000);
  function html() {
    const { special_days: days, outside, open_minute: open } = place();
    return `<section class="panel stack"><div class="row between"><h2>أيام بمواعيد خاصة</h2>${open === null ? "" : `<button class="btn slim" data-special>+ يوم أو فترة</button>`}</div>
      ${open === null ? `<p class="muted">حدد مواعيد الفتح والقفل من «البيانات والمواعيد» تحت الأول.</p>` : days.length ? `<div class="lines">${days.map(d => `<div class="row between" data-id="${d.from}"><p>${esc(specialText(d))}</p><button class="btn ghost slim" data-drop-special="${d.from}">حذف</button></div>`).join("")}</div>` : `<p class="muted">هتقفل في العيد، أو مواعيدك هتتغير في رمضان؟ سجّلها من دلوقتي، والحجز على الموقع يمشي عليها.</p>`}
      ${outside.length ? `<div class="stack" style="gap:6px"><p class="error">${outside.length === 1 ? "حجز جاي بقى" : "حجوزات جاية بقت"} بره مواعيدك، ولسه ما اتلغتش. كلّم العميل، أو الغي من «الحجوزات»:</p>${outside.map(b => `<p class="small">${esc(b.customer_name)}، ${esc(b.room_name)}، ${dayAndTime(b.start_at)}</p>`).join("")}<div><button class="btn ghost slim" data-tab="bookings">افتح الحجوزات</button></div></div>` : ""}</section>`;
  }
  function setup(dialog) {
    const state = $("[name=state]", dialog), times = ["open_time", "close_time"].map(name => $(`[name=${name}]`, dialog)), from = $("[name=from]", dialog), to = $("[name=to]", dialog);
    const show = () => { for (const el of times) { el.disabled = state.value !== "hours"; el.closest("label").hidden = el.disabled; } };
    const limit = () => { to.min = from.value || today(); };
    state.addEventListener("change", show);
    from.addEventListener("change", limit);
    show(); limit();
  }
  function click(button) {
    const d = button.dataset;
    if ("special" in d) openForm({
      title: "يوم أو فترة بمواعيد خاصة", text: "بتظهر للعملاء على صفحتك، ومواعيدك العادية بترجع لوحدها بعدها. لو فترة، إجازتك الأسبوعية بتفضل زي ما هي.",
      fields: [{ name: "label", label: "المناسبة (اختياري)", wide: true, required: false, attrs: { maxlength: 40, placeholder: "رمضان" } }, { name: "from", label: "اليوم", type: "date", attrs: { min: today() } }, { name: "to", label: "لحد يوم (لو فترة)", type: "date", required: false },
        { name: "state", label: "المكان", wide: true, options: [["closed", "مقفول"], ["hours", "مفتوح بمواعيد مختلفة"]] }, { name: "open_time", label: "بيفتح الساعة", type: "time" }, { name: "close_time", label: "بيقفل الساعة", type: "time" }],
      after: setup,
      onSubmit: async values => { await api("POST", "/api/owner/special-days", values); await redraw(); toast(place().outside.length ? "اتحفظت. فيه حجوزات بره المواعيد، راجعها." : "اتحفظت، وظاهرة للعملاء على صفحتك."); }
    });
    else if (d.dropSpecial) openForm({ title: "تحذف المواعيد دي؟", text: "المكان هيرجع لمواعيده العادية في الأيام دي.", submit: "حذف", tone: "bad", onSubmit: async () => { await api("DELETE", `/api/owner/special-days/${d.dropSpecial}`); await redraw(); } });
    else return false;
    return true;
  }
  return { html, click };
}
