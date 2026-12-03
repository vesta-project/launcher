import type { NativeInstance } from "../instances/native-model";

export type InstallArchive = { kind: "file" | "url"; value: string };

export interface InstallationHost {
  createInstance(instance: NativeInstance): Promise<number>;
  queueInstance(instanceId: number): Promise<void>;
  installArchive(source: InstallArchive, instance: NativeInstance, metadata: unknown): Promise<number>;
  refreshInstances(): Promise<void>;
}

export class InstallationStartError extends Error {
  constructor(
    readonly instanceId: number,
    reason: unknown,
  ) {
    super(String(reason));
  }
}

export async function queueInstallation(
  host: InstallationHost,
  instance: NativeInstance,
  source?: InstallArchive,
  metadata?: unknown,
): Promise<number> {
  if (source) {
    const id = await host.installArchive(source, instance, metadata ?? null);
    await host.refreshInstances();
    return id;
  }

  const id = await host.createInstance(instance);
  try {
    await host.queueInstance(id);
  } catch (reason) {
    // Recover the saved instance on retry so creation does not run twice.
    throw new InstallationStartError(id, reason);
  } finally {
    await host.refreshInstances();
  }
  return id;
}
