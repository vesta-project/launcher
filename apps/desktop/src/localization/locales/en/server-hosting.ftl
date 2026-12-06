## World

server-hosting-world = World
server-hosting-world-help = The world Minecraft loads on this server.
server-hosting-seed = Seed
server-hosting-stop-first = Stop the server first.
server-hosting-uncertain = We couldn't confirm the last attempt. Trying again won't make a second change.
server-hosting-try-again = Try again

## Software

server-hosting-software = Software
server-hosting-software-help = What runs this server. Switching keeps the world, settings, mods and plugins where they are.
server-hosting-software-unavailable = Software changes aren't available on this server.
server-hosting-recovery-banner = The last software change didn't finish. Restore the previous software before starting the server.
server-hosting-current-software = Current software
server-hosting-original-setup = Server installation
server-hosting-previous-installation = Previous installation
server-hosting-java = Java
server-hosting-java-version = Java { $version }
server-hosting-java-needs = Needs Java { $version }
server-hosting-change = Change software
server-hosting-restore-previous = Restore…
server-hosting-change-pick-description = Choose the software and versions, then review the change.
server-hosting-software-label = Software
server-hosting-version-label = Minecraft version
server-hosting-version-placeholder = Choose a version
server-hosting-no-versions = No versions are available for this software right now.
server-hosting-preparing = Preparing the review…
server-hosting-review = Review
server-hosting-review-again = Review again
server-hosting-review-expires = { $count ->
    [one] This review expires in { $count } second.
   *[other] This review expires in { $count } seconds.
}
server-hosting-review-expired = This review expired. Review again to continue.
server-hosting-back = Back
server-hosting-apply = Apply
server-hosting-backup-first = Make a backup first. A world opened with a newer version may not open with an older one.
server-hosting-acknowledge = I've read these notes
server-hosting-switch-accepted = Software change started
server-hosting-job-queued = Waiting to start…
server-hosting-job-staging = Downloading and checking files…
server-hosting-job-activating = Switching software…
server-hosting-job-succeeded = Software changed.
server-hosting-job-succeeded-now = Now running { $name }. Start the server when you're ready.
server-hosting-job-succeeded-warning-now = Installed { $name } with a warning. Start the server when you're ready.
server-hosting-job-failed = The software change didn't finish.
server-hosting-job-recovery = The software change was interrupted. Restore the previous software before starting the server.
server-hosting-restore-title = Restore { $name }?
server-hosting-restore-launch-title = Recover the saved launch configuration?
server-hosting-saved-launch = Saved launch configuration
server-hosting-recover-launch = Recover…
server-hosting-recover-launch-action = Recover configuration
server-hosting-recover-launch-banner = The last change was interrupted. Recover the saved launch configuration before starting Minecraft.
server-hosting-restore-launch-only = Reapply the saved launch configuration to recover the interrupted change. This does not restore or verify the old software files.
server-hosting-restore-description = { $name } is kept, so you can switch back later.
server-hosting-restore-world-warning = The world isn't changed back. If a newer version already opened it, you may need to restore a backup.
server-hosting-restore = Restore
server-hosting-restore-software-only = Only the server software goes back. The world, settings, mods and plugins stay as they are now.
server-hosting-original-description = The installation saved before this change.
server-hosting-minecraft-version = Minecraft { $version }
server-hosting-not-set-up-here = Can't be set up from here yet: { $name }.
server-hosting-software-version-label = Software version
server-hosting-latest-build = Latest stable build
server-hosting-latest-loader = Latest stable loader
server-hosting-software-version-hint = Vesta picks the newest stable release for this Minecraft version. You'll see the exact version in the review.
server-hosting-check-newer = Check for a newer build
server-hosting-discard = Discard
server-hosting-review-title = Review the change
server-hosting-stop-to-change = Stop the server to change its software.
server-hosting-locked-running = Minecraft is running. Stop it to change its software.
server-hosting-locked-asleep = Minecraft is asleep. Stop it to change its software.
server-hosting-java-line = Java { $major } · { $vendor }
server-hosting-change-java = Change Java
server-hosting-locked-job = A software change is in progress. You can change it again when it finishes.
server-hosting-locked-custom = This server runs a custom server JAR you chose. Use Return to managed software under Custom server JAR to pick software here.
server-hosting-warning-legacy-checksum = I understand this version's download can only be checked with an older method
server-hosting-warning-unsupported-upstream = This version is no longer supported by its developers.
server-hosting-warning-experimental = This is an experimental build.
server-hosting-warning-region-threading = Folia runs regions in parallel. Many plugins don't work with it.
server-hosting-warning-first-run = The first start after switching may update the world and config files.
server-hosting-warning-source-build = Builds from source. Upstream lists one current build per Minecraft version; historical builds are unavailable.
server-hosting-reason-build-tools = Install Git and a JDK on the server computer before building CraftBukkit or Spigot. Windows also needs Git Bash.
server-hosting-reason-build-memory = Not enough free RAM to build this version. Free some memory, or build it on another computer and import the JAR.
server-hosting-reason-build-output = The built server doesn't match this release's published checksum. Your current software is unchanged.
server-hosting-warning-source-reference = Installed from the reviewed sources. The built JAR differs from the published reference checksum; its local checksum is saved for future integrity checks.
server-hosting-warning-proxy = Check that your proxy supports this version.
server-hosting-warning-other = Review this change carefully before applying it.
server-hosting-risk-cross-family = Mods and plugins made for the current software may not load.
server-hosting-risk-world-upgrade = The world is upgraded when the new version opens it.
server-hosting-risk-world-downgrade = Opening a world with an older version can damage it.
server-hosting-risk-mods = Some installed mods may not work with this version.
server-hosting-risk-plugins = Some installed plugins may not work with this version.

## Reasons the server gives

server-hosting-reason-owner-only = Only the server owner can do this.
server-hosting-reason-software-disabled = Software changes aren't available on this server.
server-hosting-reason-provider-unavailable = This software can't be set up from here.
server-hosting-reason-busy = Another change is in progress. Try again when it finishes.
server-hosting-reason-plan-expired = The review expired. Review the change again.
server-hosting-reason-changed = The server changed since you opened this. Review again.
server-hosting-reason-no-previous = There's no previous software to restore.
server-hosting-reason-recovery = Restore the previous software first.
server-hosting-reason-not-stopped = The server must be fully stopped.
server-hosting-reason-world-metadata = The server couldn't read this world's saved metadata. Check the world files and try again.
server-hosting-reason-version-unavailable = That version isn't available.
server-hosting-reason-source-failed = The download source returned something unexpected. Try again later.
server-hosting-reason-download-failed = The download didn't complete. Check the server's internet connection and try again.
server-hosting-reason-integrity = The download didn't match its published checksum, so it wasn't used.
server-hosting-reason-java-missing = The server computer doesn't have the Java version this needs.
server-hosting-reason-java-incompatible = The installed Java can't run this version.
server-hosting-reason-storage-low = Not enough free disk space on the server computer.
server-hosting-reason-storage-unknown = Vesta couldn't verify the installation disk's available space or filesystem support.
server-hosting-reason-limit = The download is larger than the server allows.
server-hosting-reason-bind-failed = SFTP couldn't use that address and port. It's still off.
server-hosting-reason-key-invalid = That isn't a public SSH key the server accepts.
server-hosting-reason-key-duplicate = That key is already added.
server-hosting-reason-key-limit = The server has reached its key limit. Revoke an old key first.

## SFTP

server-hosting-sftp = SFTP
server-hosting-sftp-details = Connection details
server-hosting-sftp-keys = SSH keys
server-hosting-sftp-title = SFTP
server-hosting-sftp-off-description = SFTP is off for this server.
server-hosting-sftp-ask-owner = Ask the server owner to turn it on.
server-hosting-sftp-turn-on = Turn it on in SFTP settings to open folders in your SFTP app.
server-hosting-sftp-open = Open
server-hosting-sftp-open-failed = Couldn't open your SFTP app.
server-hosting-sftp-no-handler = No app on this computer opens SFTP links. Copy the link into your SFTP app instead.
server-hosting-sftp-host = Host
server-hosting-sftp-port = Port
server-hosting-sftp-username = Username
server-hosting-sftp-host-key = Host key
server-hosting-copy = Copy
server-hosting-sftp-loopback = SFTP only accepts connections from the server computer itself.
server-hosting-sftp-enable = SFTP
server-hosting-sftp-bind = Listen address
server-hosting-sftp-bind-description = 0.0.0.0 accepts connections on every network.
server-hosting-sftp-disconnects = Saving disconnects anyone connected.
server-hosting-sftp-on = SFTP is on
server-hosting-sftp-off = SFTP is off
server-hosting-sftp-open-here = Open in SFTP
server-hosting-sftp-here-description = Open this folder in your SFTP app, or copy the link.
server-hosting-sftp-settings = SFTP settings
server-hosting-sftp-copy-link = Copy link
server-hosting-sftp-link = Link
server-hosting-sftp-host-key-check = The first time you connect, check the host key is { $value }.
server-hosting-sftp-service = Service
server-hosting-sftp-status-off = Off
server-hosting-sftp-sessions = { $count ->
    [0] On
    [one] On with { $count } connected
   *[other] On with { $count } connected
}
server-hosting-sftp-sign-in = Sign-in methods
server-hosting-port-invalid = Use a port from 1 to 65535.
server-hosting-bind-invalid = Use an IP address, like 0.0.0.0 or 127.0.0.1.
server-hosting-key-needed = Add your public key to sign in.
server-hosting-key-add = Add a public key
server-hosting-key-help = Paste a public key, usually from a .pub file. Never paste a private key.
server-hosting-key-private = That's a private key. It was cleared and not sent. Paste the .pub file instead.
server-hosting-key-format = Paste an Ed25519 public key starting with ssh-ed25519.
server-hosting-key-label = Name
server-hosting-key-add-action = Add key
server-hosting-key-added = Key added
server-hosting-key-revoke = Revoke
server-hosting-key-revoke-confirm = Confirm revoke
server-hosting-key-default-label = SSH key
server-hosting-custom-jar-risk-executes = The server runs this JAR with full access to its files. Only use JARs you trust.
server-hosting-custom-jar-title = Custom server JAR
server-hosting-custom-jar-description = Run a JAR that’s already in the server files instead of managed software. The selected Java and JVM flags still apply.
server-hosting-custom-jar-active = Running { $path }, a JAR you chose. Vesta doesn’t update it.
server-hosting-custom-jar-summary = Custom JAR at { $path }
server-hosting-custom-jar-choose = Use a JAR from the server files…
server-hosting-custom-jar-choose-other = Choose another JAR…
server-hosting-custom-jar-restore = Return to managed software
server-hosting-custom-jar-picker-title = Choose a server JAR
server-hosting-custom-jar-picker-description = Only .jar files inside the server folder can be chosen.
server-hosting-custom-jar-picker-root = Server files
server-hosting-custom-jar-picker-up = Up one folder
server-hosting-custom-jar-picker-empty = No JAR files or folders here.
server-hosting-custom-jar-picker-loading = Listing files…
server-hosting-custom-jar-review-title = Run this JAR?
server-hosting-custom-jar-restore-title = Return to managed software?
server-hosting-custom-jar-restore-description = The server goes back to the managed software it ran before you chose a JAR. The JAR stays in the server files.
server-hosting-custom-jar-path = JAR
server-hosting-custom-jar-main-class = Main class
server-hosting-custom-jar-main-class-none = Not found in the manifest
server-hosting-custom-jar-java = Java
server-hosting-custom-jar-java-current = { $name } provides Java { $version }. Vesta can’t tell which Java this JAR needs.
server-hosting-custom-jar-java-unknown = The server’s selected Java. Vesta can’t tell which Java this JAR needs.
server-hosting-custom-jar-apply = Use this JAR

servers-eula-title = Minecraft EULA
servers-eula-description = To start this server, read and accept the Minecraft End User License Agreement.
servers-eula-read = Read the Minecraft EULA
servers-eula-accept-start = Accept and start
servers-eula-setting-description = Accept the Minecraft End User License Agreement for this server.
server-pack-create-no-pack = This server has no published client pack. Create an instance using its Minecraft version.
server-pack-create-failed = Could not prepare an instance from this server. { $message }

server-hosting-reason-state-unavailable = The server?s software state could not be read. Refresh and try again.
