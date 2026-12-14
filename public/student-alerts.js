// No personal details on shared devices or lock screens. The portal rechecks
// the signed-in account and fetches its inbox when the notification is opened.
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
    event.waitUntil(self.registration.showNotification("Recruvia", {
        body: "You have new placement updates. Open the Notification Centre to review them.",
        tag: "recruvia-inbox",
    }));
});

self.addEventListener("notificationclick", event => {
    event.notification.close();
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        const dashboard = windows.find(client => new URL(client.url).pathname === "/student");
        if (dashboard) {
            await dashboard.focus();
            dashboard.postMessage("open-notifications");
        } else {
            await self.clients.openWindow("/student#notifications");
        }
    })());
});
