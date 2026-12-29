/* Notifications on this device, for customers. The browser asks for permission only after a click here. */
const alerts = (() => {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const current = async () => supported ? (await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription()) || null : null;
  const bytes = text => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

  async function on() {
    if (await Notification.requestPermission() !== "granted") throw new Error("المتصفح مانع الإشعارات. اسمح بيها من إعدادات الموقع وحاول تاني.");
    const { key } = await api("GET", "/api/customer/push");
    await navigator.serviceWorker.register("/sw.js");
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }).catch(() => { throw new Error("الجهاز ده مقدرش يشغّل الإشعارات. جرّب من Chrome أو Edge."); });
    await api("POST", "/api/customer/push", subscription.toJSON());
  }
  /** Also runs on signing out, so the next person on this device doesn't get this one's news. */
  async function off() {
    const subscription = await current();
    if (!subscription) return;
    await api("POST", "/api/customer/push/remove", { endpoint: subscription.endpoint }).catch(() => {});
    await subscription.unsubscribe();
  }
  /** Fills a panel that says whether they are on here, with the button that changes it. */
  async function panel(box) {
    const active = supported && Notification.permission === "granted" && Boolean(await current().catch(() => null));
    box.innerHTML = `<h2>الإشعارات</h2><p class="muted">${active ? "شغالة على الجهاز ده." : !supported ? apple ? "على الآيفون: من زرار المشاركة في Safari اختار «إضافة إلى الشاشة الرئيسية»، وافتح Pausa من هناك وشغّلها." : "المتصفح ده مش بيدعم الإشعارات. جرّب Chrome." : "يوصلك إشعار لما المكان يوافق على حجزك، وقبل ميعادك بساعة، ولما ميعاد مستنيه يفضى."}</p>
      ${supported ? `<div><button class="btn ${active ? "ghost slim" : ""}">${active ? "اقفلها" : "شغّل الإشعارات"}</button></div>` : ""}`;
    const button = $("button", box);
    if (button) button.onclick = () => run(button, async () => { await (active ? off() : on()); await panel(box); toast(active ? "الإشعارات اتقفلت على الجهاز ده." : "الإشعارات شغالة."); });
  }
  return { panel, off };
})();
