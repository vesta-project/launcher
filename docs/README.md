# Vesta Launcher documentation

## Start here

- [Developer setup](development/DEVELOPMENT.md)
- [Repository layout and architecture](architecture/ARCHITECTURE.md)
- [Targeted checks](development/TESTS.md)
- [Contributing](development/CONTRIBUTING.md)

## Implementation

| Area | Where to look |
| --- | --- |
| Desktop UI | [Frontend](development/FRONTEND.md), [startup](architecture/STARTUP_PROCESS.md), [theming](features/THEMING.md), [tray](features/TRAY.md), [localization](development/LOCALIZATION.md) |
| Instances and launch | [Instance management](features/INSTANCE_MANAGEMENT.md), [launcher import](features/LAUNCHER_IMPORT.md), [launch process](launch/launch_process.md), [Java](launch/jre_and_java.md), [sandbox decision](adr/0010-instance-os-sandbox-vesta-sandbox-crate.md) |
| Installation and resources | [Installer implementation](installation/INSTALLER_IMPLEMENTATION.md), [resources](features/RESOURCES.md), [modpack updates](features/MODPACK_UPDATING.md), [file drops](features/FILE_DROP.md) |
| Vesta Server | [Hosts, server management and packs](architecture/SERVERS.md) |
| Persistence | [Database and migrations](development/DATABASE_GUIDE.md), [migration guide](development/MIGRATION_GUIDE.md), [cache and mirrors](schemas/CACHE_MIRRORS.md) |

See the [domain glossary](../CONTEXT.md) for shared terminology and the [ADRs](adr/README.md) for decisions and their rationale. [Privacy policy](legal/PRIVACY_POLICY.md).
