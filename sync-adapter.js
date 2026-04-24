export async function initSyncAdapter({
  getRegistration,
  getSyncConfig,
  getQueue,
  clearQueue,
  onStatus
}) {
  const registration = await getRegistration();
  if (!registration) return;

  navigator.serviceWorker.addEventListener("message", async (event) => {
    if (event.data?.type === "SYNC_DONE") {
      await clearQueue();
      onStatus(`Synced ${event.data.synced ?? 0} change(s)`);
    }
    if (event.data?.type === "SYNC_FAILED") {
      onStatus("Sync failed; changes remain queued");
    }
  });

  if (navigator.onLine) {
    await syncNow({
      registration,
      getSyncConfig,
      getQueue
    });
  }

  if ("sync" in registration) {
    try {
      await registration.sync.register("quantivo-sync");
    } catch (error) {
      console.warn("Background sync registration failed:", error);
    }
  }
}

export async function syncNow({
  registration,
  getSyncConfig,
  getQueue
}) {
  if (!registration || !navigator.onLine) return;
  const syncConfig = await getSyncConfig();
  if (!syncConfig?.enabled || !syncConfig.endpoint) return;
  const queue = await getQueue();
  if (!queue.length) return;
  registration.active?.postMessage({
    type: "SYNC_QUEUE",
    queue,
    config: syncConfig
  });
}
