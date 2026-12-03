# Vesta Server integration

A **Host** is a remote machine running Vesta Server. A **server** is a Minecraft service managed by that Host. The desktop app can link to a Host, manage its servers and install or link a local instance for play.

| Responsibility | Implementation |
| --- | --- |
| Host linking, device access, server creation and removal, Host storage | [Host client](../../crates/vesta-host-client), [native Host commands](../../vesta-launcher/src-tauri/src/commands/hosts.rs), [frontend Host API](../../apps/desktop-solid/src/features/servers/native-hosts.ts) |
| Per-server sessions, snapshots, console and lifecycle operations | [Server client](../../crates/vesta-server-client), [native adapters](../../vesta-launcher/src-tauri/src/servers), [frontend command bindings](../../apps/desktop-solid/src/features/servers/native.ts) |
| Server screens, state and permission gates | [Pages](../../apps/desktop-solid/src/pages/servers), [models and native bindings](../../apps/desktop-solid/src/features/servers), [capabilities](../../apps/desktop-solid/src/features/servers/capabilities.ts) |

The clients handle the remote protocol. The native adapters manage profile-scoped state and share connections across windows. Device keys and sessions stay native. The Host owns its server lifecycle, permissions and mutations. Gate each action on its own capability. An accepted operation has a separate result, which the launcher tracks through operation updates.

## Modpacks and play

The **server modpack** is the optional pack linked to the server installation. The **client pack** is a separate option for players. The Host can offer the server modpack or a custom pack. The launcher uses the [pack sync adapter](../../apps/desktop-solid/src/features/servers/native-pack-sync.ts) and its [native implementation](../../vesta-launcher/src-tauri/src/servers/pack_sync.rs) to prepare or update the player's local instance. See the [pack workspace](../../apps/desktop-solid/src/features/servers/PACK.md) and [sync contract](../../apps/desktop-solid/src/features/servers/PACK-SYNC.md) for details.

## Contracts and checks

- [Server client architecture decision](../adr/0011-server-client-crate-and-native-host-adapters.md)
- [Native management](../development/server-manage-native.md), [file operations](../development/server-files-native.md), [automation](../development/server-automation-native.md) and [operation details](../development/server-operation-details.md)
- [World, software and file-transfer UI contract](SERVER_HOSTING_UI.md)
- [Server performance checks](../development/server-performance.md) and [opt-in test-agent setup](../development/server-client-followup.md)
