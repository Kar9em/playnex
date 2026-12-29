// Only shows notifications. It stores no pages, so the site is always the current one.
self.addEventListener("push", event => {
  const { title = "Pausa", body = "", url = "/account" } = event.data?.json() || {};
  event.waitUntil(self.registration.showNotification(title, { body, dir: "rtl", lang: "ar", icon: "/icon-pausa-192.png", badge: "/favicon-48.png", data: { url } }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/account", self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window" }).then(async pages => {
    const page = pages.find(p => p.url === url) || pages[0];
    if (!page) return self.clients.openWindow(url);
    await page.focus();
    if (page.url !== url) await page.navigate(url).catch(() => self.clients.openWindow(url));
  }));
});
