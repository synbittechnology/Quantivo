const CACHE_VERSION = "quantivo-v2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./sync-adapter.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((networkResponse) => {
          const clone = networkResponse.clone();
          caches.open(CACHE_VERSION).then((cache) => {
            // Cache static assets and same-origin GET responses safely.
            if (request.url.startsWith(self.location.origin)) {
              cache.put(request, clone);
            }
          });
          return networkResponse;
        })
        .catch(() => caches.match("./index.html"));
    })
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SYNC_QUEUE") {
    event.waitUntil(syncQueue(event.data.queue || [], event.data.config || {}));
  }
});

self.addEventListener("sync", (event) => {
  if (event.tag === "quantivo-sync") {
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => client.postMessage({ type: "SYNC_REQUESTED" }));
      })
    );
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients[0];
      if (existing) {
        existing.focus();
        return existing.navigate("./index.html");
      }
      return self.clients.openWindow("./index.html");
    })
  );
});

async function syncQueue(queue, config) {
  if (!queue.length || !config.endpoint) {
    notifyClients({ type: "SYNC_DONE", synced: 0 });
    return;
  }
  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.apiKey ? { Authorization: config.apiKey } : {})
      },
      body: JSON.stringify({
        source: "quantivo-pwa",
        changes: queue
      })
    });
    if (!response.ok) throw new Error(`Sync failed: ${response.status}`);
    notifyClients({ type: "SYNC_DONE", synced: queue.length });
  } catch (_error) {
    notifyClients({ type: "SYNC_FAILED" });
  }
}

async function notifyClients(message) {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  clients.forEach((client) => client.postMessage(message));
}
