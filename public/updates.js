/** Moves open pages to a new version of the site, with a message that says what is new. stayLive reports what the server runs.
 *  Someone who ignores the message moves by themselves: when they leave the page, or after a while. Never over unsaved work. */
const updates = (() => {
  const PATIENCE = 10 * 60000, LATER = 60 * 60000;
  let mine = null, latest = null; // { version, build } of this page and of the server
  let news = null, asking = false, deadline = 0, waitingCard = null;

  const pending = () => latest && latest.build !== mine.build;
  // Drafted forms come back after a reload. Other notes and chosen files don't.
  const unsaved = () => [...document.querySelectorAll("textarea")].some(t => t.value !== t.defaultValue && !drafted.has(t.form)) ||
    [...document.querySelectorAll("input[type=file]")].some(i => i.files.length);
  const busy = () => running > 0 || document.querySelector("dialog[open]") || document.activeElement?.matches("input,textarea,select") || unsaved();

  function close() { waitingCard = null; $("#update")?.remove(); }
  /** An open dialog makes everything around it unclickable, so the message waits until it closes. */
  function present() {
    if (!waitingCard || document.querySelector("dialog[open]")) return;
    const { title, version, items, buttons, wait } = waitingCard;
    close();
    const box = document.createElement("section");
    box.id = "update"; box.popover = "manual";
    box.setAttribute("role", "status"); box.setAttribute("aria-label", title);
    box.innerHTML = `<div class="row between"><span class="row app"><img src="/icon-pausa-192.png" alt="" width="20" height="20">Pausa</span><button class="shut" aria-label="إغلاق">✕</button></div>
      <div><h2>${esc(title)}</h2><p class="muted small">نسخة <bdi>${esc(version)}</bdi></p></div>
      <ul>${items.map(text => `<li>${esc(text)}</li>`).join("")}</ul><div class="actions"></div>`;
    for (const [label, action, look = ""] of buttons) {
      const button = document.createElement("button");
      button.className = `btn ${look}`; button.textContent = label; button.onclick = () => action(button);
      $(".actions", box).append(button);
    }
    $(".shut", box).onclick = () => buttons.at(-1)[1]();
    document.body.append(box);
    box.showPopover();
    if (wait) deadline = Date.now() + wait;
  }
  function show(card) { waitingCard = card; present(); }

  function offer() {
    const { version } = latest;
    show({ title: "تحديث جديد متاح", version, items: news, wait: PATIENCE, buttons: [
      ["حدّث دلوقتي", button => run(button, async () => {
        if (unsaved()) throw new Error("فيه صورة أو ملاحظة لسه ما اتحفظتش. احفظها الأول وبعدين حدّث.");
        button.textContent = "جاري التحديث...";
        try { await api("GET", "/api/health"); } catch (error) { button.textContent = "حدّث دلوقتي"; throw error; }
        visit.set("updated", version);
        location.reload();
      })],
      ["بعدين", () => { visit.set("updated", version); deadline = Date.now() + LATER; close(); }, "ghost"]
    ] });
  }

  /** The first report after a page opens: says what changed since this device was last here. */
  async function welcome() {
    const { version } = mine, told = visit.get("updated"), last = told || device.get("version");
    visit.set("updated", null); device.set("version", version);
    if (told === version) return toast(`Pausa اتحدّث لنسخة ${version}.`);
    if (last === version || device.get("version") !== version) return; // the second: this browser can't remember, so don't repeat it on every page
    const items = await api("GET", `/api/updates?since=${last || ""}`);
    if (items.length && !pending()) show({ title: "Pausa اتحدّث", version, items, buttons: [["تمام", close]] });
  }

  /** Runs on every report and every 30 seconds. */
  async function check() {
    if (!pending()) return;
    if (!news && !asking) {
      const about = latest;
      asking = true;
      try { const items = await api("GET", `/api/updates?since=${mine.version}`); if (about === latest) { news = items; if (items.length) offer(); } }
      catch { /* The next check asks again. */ } finally { asking = false; }
    }
    present();
    if (news && !waitingCard && Date.now() >= deadline && !busy()) location.reload();
  }

  document.addEventListener("close", () => setTimeout(present), true);
  document.addEventListener("visibilitychange", () => { if (document.hidden && pending() && news && !busy()) location.reload(); });
  return {
    check,
    report(version, build) {
      if (!mine) { mine = latest = { version, build }; return welcome().catch(() => {}); }
      if (build !== latest.build) {
        latest = { version, build }; news = null; deadline = 0;
        if ($("#update") || waitingCard) close();
      }
      return check();
    }
  };
})();
