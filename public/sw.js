self.addEventListener("push", (e) => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(d.title || "CityPulse", { body: d.body, tag: d.tag, icon: "/icon.svg", data: { url: d.url || "/" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((cs) => { const c = cs[0]; return c ? c.navigate(url).then((w) => w && w.focus()) : self.clients.openWindow(url); }));
});
