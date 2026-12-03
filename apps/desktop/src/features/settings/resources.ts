import { runBackgroundActivity } from '../activity/activity-store';
import { t } from '../../localization';
import { listen } from "@tauri-apps/api/event";
import { route } from "../../app/router";
import { createEffect, onSettled } from "solid-js";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { notificationSubscriptions } from "./notifications";
import { shortcutCatalog } from "./shortcuts";
import { settingsSync } from "./sync";
import { cachedResource } from "./cached-resource";
import { javaFixture, type JavaInventory } from "./java-model";
import { storageFixture, storageSnapshotFromHost, type StorageSnapshot } from "./storage-model";

const native = typeof window !== "undefined" && isTauri();

/**
 * Data behind the Settings pages. Each resource shows its last known value immediately and
 * refreshes in the background; the ones that describe this machine (Java, storage) are
 * mirrored to localStorage so the first open after launch is instant too.
 */
export const javaInventory = cachedResource<JavaInventory>({
  key: "java-inventory",
  persist: true,
  staleTimeMs: 120_000,
  fallback: { requirements: [], detected: [], managed: [], global: [] },
  load: async () => {
    if (!native) return javaFixture;
    return runBackgroundActivity(t('activity.java-check'), async () => {
      const [requirements, detected, managed, global] = await Promise.all([
        invoke<JavaInventory["requirements"]>("get_required_java_versions"),
        invoke<JavaInventory["detected"]>("detect_java"),
        invoke<JavaInventory["managed"]>("get_managed_javas"),
        invoke<JavaInventory["global"]>("get_global_java_paths"),
      ]);
      return { requirements, detected, managed, global };
    }, { failTitle: t('activity.failed-java-check'), retry: () => void javaInventory.refresh(true) });
  },
});

export const storageUsage = cachedResource<StorageSnapshot>({
  key: "storage-usage",
  persist: true,
  staleTimeMs: 60_000,
  fallback: {
    ...storageFixture,
    totalBytes: 0,
    categories: [],
    instances: [],
    instancesTotalBytes: 0,
    artifactCacheUsageBytes: 0,
  },
  load: async (force) =>
    native
      ? storageSnapshotFromHost(await invoke<StorageSnapshot>("get_storage_snapshot", { forceRefresh: force }))
      : storageFixture,
});

export const systemMemory = cachedResource<number>({
  key: "system-memory",
  persist: true,
  staleTimeMs: 3_600_000,
  fallback: 16384,
  load: async () => (native ? invoke<number>("get_system_memory_mb") : 16384),
});

function prefetchLightSettings() {
  void systemMemory.refresh();
  void notificationSubscriptions.refresh();
  void shortcutCatalog.refresh();
  void settingsSync.refresh();
}
/**
 * Warms Settings resources on page/hover intent, sharing their normal caches.
 * Host-wide Java and storage scans are deliberately excluded from startup prefetch.
 */
export function prefetchSettings() {
  if (typeof window === "undefined") return;
  void javaInventory.refresh();
  void storageUsage.refresh();
  prefetchLightSettings();
}

/** Warm cheap settings while idle, with owner cleanup; defer scans until intent. */
export function prefetchSettingsWhenIdle() {
  onSettled(() => {
    if (typeof window === "undefined") return;
    // Browser idleness does not mean the host CPU/disk is idle. Java detection
    // and storage scans wait for Settings intent instead of racing startup work.
    if (window.requestIdleCallback) {
      const handle = window.requestIdleCallback(prefetchLightSettings);
      return () => window.cancelIdleCallback(handle);
    }
    const timer = window.setTimeout(prefetchLightSettings, 800);
    return () => window.clearTimeout(timer);
  });
}

/** Subscribe once in the shell; native mutations retire stale snapshots without polling. */
export function useSettingsResourceSync() {
  // Re-entering Settings revalidates stale data without dropping visible snapshots.
  createEffect(() => route().page, (page) => {
    if (page === 'settings') prefetchSettings();
  });
  if (!native) return;
  onSettled(() => {
    let disposed = false;
    const stops: (() => void)[] = [];
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    for (const [event, resource] of [
      ["java-paths-updated", javaInventory],
      ["storage-snapshot-invalidated", storageUsage],
    ] as const) {
      void listen(event, () => {
        clearTimeout(timers.get(event));
        timers.set(
          event,
          setTimeout(() => {
            if (!disposed) void resource.refresh(true);
          }, 50),
        );
      })
        .then((stop) => {
          if (disposed) stop();
          else stops.push(stop);
        })
        .catch(() => console.error(`Unable to subscribe to ${event}`));
    }
    return () => {
      disposed = true;
      for (const timer of timers.values()) clearTimeout(timer);
      for (const stop of stops) stop();
    };
  });
}
