import type { LinkedPack, PackRelease } from "../../../features/instances/versions";

export type ReleaseFilter = "stable" | "all";

/**
 * Releases shown in a pack's version list. "stable" hides beta and alpha builds, except the
 * installed one, which always stays visible. The search matches the label or Minecraft version.
 */
export function visibleReleases(pack: Pick<LinkedPack, "releases" | "installed">, filter: string, query: string): PackRelease[] {
  const needle = query.trim().toLowerCase();
  return pack.releases.filter(
    (item) =>
      (filter === "all" || item.channel === "release" || item.id === pack.installed) &&
      (!needle || item.label.toLowerCase().includes(needle) || item.minecraft.toLowerCase().includes(needle)),
  );
}
