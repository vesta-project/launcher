# Remote Vesta server management.
nav-servers = Servers
prefs-general-servers-in-rail = Show Servers in the sidebar
prefs-general-servers-in-rail-description = Adds a sidebar shortcut to the servers you manage. When hidden, open Servers from the Library button's right-click menu; pinned servers stay in the sidebar.

servers-title = Servers
servers-subtitle = Manage Minecraft servers that run Vesta, on this computer or elsewhere.
servers-add = Add server
servers-open = Open server
servers-pin = Pin to sidebar
servers-forget = Remove from this launcher
servers-hide-from-sidebar = Hide from sidebar
servers-sections = Server sections
servers-not-found = This server is no longer saved
servers-empty-title = No servers yet
servers-empty-description = Host your own Minecraft server, or connect to one that already runs Vesta.
servers-preview-note = Preview mode: these are sample servers, not real connections.
servers-unknown = Unknown
servers-server-id = Server ID
servers-fingerprint = Certificate fingerprint
servers-continue = Continue
servers-got-it = Got it
servers-seen = seen { $time } ago
servers-uptime = up { $time }
servers-updated = Updated { $time } ago
servers-ago = { $time } ago
servers-retry-after = Try again in { $count ->
    [one] { $count } second
   *[other] { $count } seconds
  }.

servers-age-seconds = { $count ->
    [one] { $count } second
   *[other] { $count } seconds
  }
servers-age-minutes = { $count ->
    [one] { $count } minute
   *[other] { $count } minutes
  }
servers-age-hours = { $count ->
    [one] { $count } hour
   *[other] { $count } hours
  }
servers-age-days = { $count ->
    [one] { $count } day
   *[other] { $count } days
  }

servers-tab-overview = Overview
servers-tab-console = Console
servers-tab-players = Players
servers-tab-activity = Activity
servers-tab-connection = Connection

# Connect flow
servers-add-title = Add a server
servers-add-description = Enter the server's address, or paste the pairing link printed by the server.
servers-add-steps = Steps
servers-step-address = Address
servers-step-verify = Verify
servers-step-sign-in = Sign in
servers-address-label = Server address
servers-address-help = For example play.example.net, 192.168.1.20:8443 or [2001:db8::1]:8443. The default port is 8443. Local network addresses work while offline.
servers-address-checking = Contacting server…
servers-address-problem-empty = Enter an address.
servers-address-problem-scheme = Only https:// addresses are supported.
servers-address-problem-credentials = Remove the user name or password from the address.
servers-address-problem-path = Enter only the host and port, without a path.
servers-address-problem-host = This isn't a valid host name or IP address.
servers-address-problem-port = The port must be a number from 1 to 65535.
servers-address-problem-link = This pairing link is incomplete or damaged. Copy it again from the server.
servers-verify-title = Check that this is your server
servers-verify-compare = Compare this fingerprint with the one shown on the server, for example in the output of vesta-agent pair or vesta-agent owner link. If any group differs, stop: you may be talking to a different machine.
servers-verify-confirm = The fingerprint matches what the server shows
servers-verify-link-matches = Matches the fingerprint in your pairing link.
servers-verify-link-mismatch = This doesn't match the fingerprint in your pairing link. Don't continue; the connection may be intercepted.
servers-verify-already-saved = This server is already saved. Signing in again updates its access.
servers-verify-trust = Trust and continue
servers-sign-in-title = Sign in to the server
servers-sign-in-method = Sign-in method
servers-sign-in-code = Pairing code
servers-sign-in-minecraft = Minecraft account
servers-sign-in-code-help = Paste the one-time code from vesta-agent pair on the server, or from an invitation. Codes expire after a few minutes and can be used once.
servers-sign-in-code-label = Pairing code
servers-sign-in-code-format = Pairing codes are 43 letters, digits, dashes or underscores.
servers-sign-in-minecraft-help = Your account proves who you are. The server decides what you can do. Your Microsoft sign-in is never sent to the server.
servers-sign-in-account = Account
servers-sign-in-invitation = Invitation code (optional)
servers-sign-in-invitation-help = Enter a code from the owner if this server requires an invitation or you need additional access.
servers-sign-in-no-account = Select a signed-in Microsoft account to connect to this server.
servers-sign-in-submit = Sign in
servers-sign-in-working = Signing in…
servers-done-title = Connected to { $name }
servers-done-paired-as = This device is paired as { $name }.
servers-done-no-management = Signed in. This account has no management access on this server; ask its owner for an invitation.
servers-done-all-servers = All servers

# State facts
servers-connection-online = Connected
servers-connection-connecting = Connecting…
servers-connection-retrying = Retrying in { $count } s
servers-connection-unreachable = Can't reach the Host
servers-connection-disconnected = Not connected
servers-connection-rate-limited = Server is limiting requests. Resuming in { $count } s
servers-access-paired-as = Paired as { $name }
servers-access-signed-in = Signed in
servers-access-fingerprint-changed = Needs verification
servers-access-rejected = Sign-in rejected
servers-access-vault-unavailable = Credentials unavailable
servers-access-no-management = No management access
servers-minecraft-unknown = Minecraft state unknown
servers-minecraft-stopped = Minecraft stopped
servers-minecraft-starting = Minecraft starting
servers-minecraft-ready = Minecraft ready
servers-minecraft-degraded = Minecraft degraded
servers-minecraft-stopping = Minecraft stopping
servers-minecraft-sleeping = Sleeping
servers-minecraft-waking = Waking up
servers-minecraft-crash-loop = Crash loop: stopped
servers-minecraft-recovery-required = Recovery required
servers-readiness-startup-timeout = Minecraft didn't report ready in time.
servers-readiness-probe-failed = The game port isn't answering status checks.
servers-readiness-fatal-output = Minecraft printed a fatal error.
servers-readiness-console-gap = Some console output was missed, so readiness is uncertain.
servers-supervisor-orphan = A Minecraft process is running without its supervisor. Control is limited until an approved restart.
servers-supervisor-launch-unresolved = The last launch didn't finish cleanly.
servers-supervisor-observation-failed = Vesta can't currently observe the Minecraft process.
servers-supervisor-restart-unsaved = Crash-restart state couldn't be saved.
servers-players-count = { $count ->
    [one] { $count } player online
   *[other] { $count } players online
  }
servers-players-unknown = Player count unknown
servers-players-none-running = Not running
servers-players-nobody = Nobody is online.
servers-players-whitelist = Whitelist
servers-players-operators = Operators
servers-players-bans = Bans
servers-players-whitelist-empty = The whitelist is empty.
servers-players-ops-empty = No operators.
servers-players-bans-empty = No banned players.
servers-players-name = Player
servers-players-detail = Details
servers-players-level = Level { $count }
servers-players-name-format = Use the Java Edition name: up to 16 letters, digits or underscores.
servers-players-whitelist-input = Java Edition name or known UUID
servers-players-whitelist-input-help = Enter a Java Edition name, or paste a UUID already known to this server.
servers-players-whitelist-uuid-unknown = The server has no player name for this UUID. Enter their Java Edition name instead.
servers-players-add-whitelist = Add to whitelist
servers-players-ban-player = Ban player
servers-players-make-operator = Make operator

# Lifecycle
servers-lifecycle-start = Start
servers-lifecycle-stop = Stop
servers-lifecycle-restart = Restart
servers-lifecycle-kill = Force kill…
servers-lifecycle-sending = Sending…
servers-lifecycle-offline = Not connected
servers-lifecycle-reconnecting = Reconnecting…
servers-lifecycle-unreachable = Offline
servers-lifecycle-no-access = No management access
servers-lifecycle-unknown-state = Waiting for server status
servers-lifecycle-needs-attention = Needs attention on the server
servers-lifecycle-not-allowed = Your role can't control this server
servers-lifecycle-stopping = Stopping…
servers-kill-title = Force kill Minecraft?
servers-kill-description = The server is still stopping. Force kill ends the Minecraft process immediately.
servers-kill-target = Target run
servers-kill-warning = Unsaved world changes can be lost. Players are disconnected without warning.
servers-kill-prepare = Prepare force kill
servers-kill-prepare-again = Prepare again
servers-kill-confirm = Force kill now ({ $count } s)
servers-kill-no-longer-needed = Minecraft has already stopped. No force kill is needed.
servers-kill-description-starting = Minecraft is still starting. Force kill ends the process immediately.
servers-kill-already-up = Minecraft finished starting. Use Stop instead.
servers-kill-now = Force kill

# Operations
servers-operation-accepted = Accepted by server
servers-operation-accepted-toast = { $name }: accepted by server
servers-operation-awaiting-confirmation = Waiting for confirmation
servers-operation-running = In progress
servers-operation-cancelling = Cancelling
servers-operation-succeeded = Completed
servers-operation-failed = Failed. Check the console for details.
servers-operation-cancelled = Cancelled
servers-operation-recovery-required = Recovery required on the server
servers-operation-checking = Checking whether the server received this…
servers-activity-empty = No recent tasks.

# Overview
servers-overview-performance = Performance
servers-overview-cpu = CPU
servers-overview-memory = Memory
servers-overview-waiting-metrics = Waiting for the first sample…
servers-overview-no-metrics = No live metrics while Minecraft is stopped.
servers-overview-pack = Modpack
servers-overview-pack-revision = Published revision
servers-overview-pack-minimum = Minimum required
servers-overview-pack-unpublished = No pack published.
servers-overview-recent = Recent tasks
servers-overview-agent = Vesta version
servers-overview-minecraft = Minecraft
servers-overview-custom-jar = Custom server jar
servers-overview-show-all = Show all
servers-overview-open-files = Open Files
servers-overview-open-pack = Open
servers-overview-more-players = { $count } more in Players

# Console
servers-console-notice = Console output can include sensitive information. Commands you send are kept by the server as task input.
servers-console-waiting = Waiting for output…
servers-console-stopped = Minecraft isn't running
servers-console-placeholder = Type a command, e.g. say Hello
servers-console-command = Console command
servers-console-send = Send
servers-console-empty = Enter a command.
servers-console-too-long = Commands can be at most 1,024 bytes.
servers-console-control-characters = Commands can't contain line breaks or control characters.
servers-console-gap = Some lines didn't arrive here
servers-console-gap-latest-log = They're still in logs/latest.log on the server

# Moderation
servers-moderate-kick = Kick
servers-moderate-ban = Ban
servers-moderate-pardon = Pardon
servers-moderate-deop = Remove operator
servers-moderate-whitelist-remove = Remove from whitelist
servers-moderate-kill = Kill player
servers-moderate-lightning = Strike with lightning
servers-moderate-reason = Reason (optional)
servers-moderate-apply = Apply
servers-moderate-confirm = Confirm ({ $count } s)
servers-moderate-op-warning = Operators can run powerful in-game commands. The server asks you to confirm.
servers-moderate-op-warning-direct = Operators can run powerful in-game commands.
servers-moderate-whitelist-removed = { $name } is off the whitelist.
servers-moderate-operator-removed = { $name } is no longer an operator.
servers-moderate-unbanned = { $name } is unbanned.
servers-moderate-undone = Undone.

# Trust and access
servers-trust-changed-title = This server's certificate changed
servers-trust-changed-description = Management is paused until you verify this change. If you didn't expect it, don't approve it.
servers-trust-approved = Approved fingerprint
servers-trust-presented = Fingerprint the server presents now
servers-trust-check = Check current fingerprint
servers-trust-approve = I compared it, approve
servers-rejected-title = Sign-in rejected
servers-rejected-pair-again = Pair again
servers-rejected-set-up-again = Set up again

# Connection tab
servers-connection-name = Name
servers-connection-name-description = Shown in the launcher only.
servers-connection-pin-description = Keep a shortcut to this server in the sidebar.
servers-connection-status = Status
servers-connection-sign-in = Signed in with
servers-connection-invitation = Invitation code
servers-connection-redeem = Redeem code…
servers-connection-storage = Device key
servers-connection-memory-only = This session only
servers-connection-secure-storage = Saved in the system credential store
servers-connection-fingerprint-help = The launcher only talks to this server while it presents this fingerprint.
servers-connection-remove-title = Remove { $name }?
servers-connection-remove-description = Forgets this server and deletes this device's key. The server and its files are not changed.

# Errors
servers-error-invalid-address = Check the server address.
servers-error-unreachable = Can't reach the Host. Check the address, the Host, and your network.
servers-error-timeout = Can't reach the Host
servers-error-tls-failed = A secure connection couldn't be set up.
servers-error-fingerprint-mismatch = The server's certificate doesn't match the one you approved.
servers-error-pair-code-invalid = That code is wrong, expired or already used. Ask for a new code.
servers-error-pair-outcome-unknown = We couldn't confirm pairing. The code may already be used. Ask for a new code.
servers-error-credentials-rejected = This device's access was removed or is no longer recognized.
servers-error-credentials-unavailable = The system credential store isn't available.
servers-error-no-management-access = This account has no management access on this server.
servers-error-forbidden = Your role doesn't allow this.
servers-error-not-found = That no longer exists on the server.
servers-error-stale-target = The server changed state. Review and try again.
servers-error-confirmation-expired = The confirmation expired. Prepare it again.
servers-error-conflict = Something else changed this first. Refresh and try again.
servers-conflict-review = Changed by { $name } { $when }. Review and reapply.
servers-conflict-unknown-editor = another admin
servers-conflict-at-time = at { $time }
servers-conflict-just-now = just now
servers-conflict-review-current = I reviewed the current value
servers-people-previous-page = Previous
servers-people-next-page = Next
servers-people-preview-limit = Showing the first { $count } players. Open Players to see everyone.
servers-error-rate-limited = The server is limiting requests.
servers-error-host-overloaded = The Host is busy, try again
servers-error-server-busy = The server is busy.
servers-error-unsupported = This server's Vesta version doesn't support that yet.
servers-error-backups-not-configured = Backups aren't set up for this server. Set up backup storage on the server computer, then refresh.
servers-error-client-rate-limited = Vesta is pacing requests to this server. Wait a moment, then retry.
servers-error-client-busy = Vesta is waiting for other requests to finish. Wait a moment, then retry.
servers-error-outcome-unknown = We couldn't confirm whether the server received this. Checking…
servers-error-invalid-input = Check the values you entered.
servers-error-internal = Something went wrong in the launcher.
servers-error-local-intent-not-saved = The launcher couldn't save local server data. Check free disk space and folder permissions, then try again.
servers-console-delivered = Delivered to Minecraft.
servers-console-send-again = Send again
servers-operation-uncertain-retry = We couldn't confirm the server received this. Trying again is safe: the server won't run it twice.
servers-players-names-withheld = { $count ->
    [one] { $count } player online. Their name can't be shown.
   *[other] { $count } players online. Their names can't be shown.
  }
servers-moderate-accepted = Accepted by server
servers-moderate-confirm-target = Confirm making { $name } an operator. To choose someone else, close this and start again.
servers-sign-in-storage-unavailable = This computer's secure credential store isn't available, so the launcher can't save this device's key.
servers-sign-in-memory-only = Use for this session only (you'll need to pair again after restarting the launcher)
prefs-general-servers-privacy = Server privacy mode
prefs-general-servers-privacy-description = Blur server addresses, server IDs and certificate fingerprints, for streaming or screen sharing. Click a blurred value to reveal it briefly.
servers-actions = Server actions
servers-activity-actor-unknown = Someone
servers-activity-actor-you = You
servers-activity-actor-person = { $name }
servers-activity-actor-workflow = { $name }
servers-activity-actor-system = Vesta Server
servers-activity-actor-schedule = A schedule
servers-activity-all = All
servers-activity-filter = Show tasks
servers-activity-mine = Mine
servers-card-attention = Attention
servers-card-online = Online
servers-card-starting = Starting
servers-card-unreachable = Offline
servers-connection-address-description = Where this launcher reaches the server.
servers-connection-danger = Danger zone
servers-connection-general = General
servers-connection-identity = Identity and trust
servers-connection-network = Network
servers-copied = Copied
servers-copy-address = Copy address
servers-notice-crash-loop = Minecraft crashed repeatedly and was left stopped. Fix the cause on the server, then start it again.
servers-notice-last-known = Showing the last known state.
servers-notice-last-seen = Last seen { $time } ago.
servers-notice-limited-control = Limited control
servers-notice-recovery = The server needs local recovery before it can start again.
servers-notice-no-state = Vesta hasn't seen this server's state yet.
servers-notice-pressure = Vesta will try again shortly and keeps showing what it already has.
servers-notice-restart-title = Restart to apply settings
servers-notice-restart = Some changes take effect the next time Minecraft starts.
servers-notice-restart-now = Restart now
servers-settings-title = Server settings
servers-settings-sections = Server settings sections
servers-settings-general = General
servers-settings-gameplay = Gameplay
servers-settings-startup = Startup and sleep
servers-settings-schedules = Schedules
servers-settings-advanced = Advanced
servers-settings-group-game = Game
servers-settings-group-upkeep = Upkeep
servers-settings-group-people = People and devices
servers-join-address = Join address
servers-copy-join-address = Copy join address
servers-offline-title = Can't reach { $name } right now
servers-offline-connecting-title = Connecting to { $name }…
servers-offline-retrying = Vesta will try again in { $count } s. Overview shows the last known state.
servers-offline-waiting = Vesta keeps trying in the background. Overview shows the last known state.
servers-offline-retry = Try now
servers-overview-online-players = Online players
servers-players-unknown-offline = Unknown while Vesta can't reach the server.
servers-players-not-running = Minecraft isn't running.
servers-outcome-delivered = Delivered to Minecraft
servers-outcome-exited = Minecraft exited
servers-outcome-recovery = Needs recovery
servers-outcome-stale = The server had already changed
servers-outcome-timeout = Timed out
servers-outcome-write-failed = Couldn't reach Minecraft's input
servers-privacy-hidden = { $name } hidden
servers-privacy-reveal = Privacy mode is on. Click to reveal briefly.
servers-refresh = Refresh
servers-task-backup = ran a { $value } backup ({ $name })
servers-task-ban = banned { $name }
servers-task-ban-for = banned { $name } for { $time }
servers-task-command = ran a console command
servers-task-command-hidden = ran a console command (hidden: needs console access)
servers-task-deop = removed { $name } as an operator
servers-task-file = { $value } { $path }
servers-task-force-kill = force killed Minecraft
servers-task-kick = kicked { $name }
servers-task-kill-player = killed { $name }
servers-task-lightning = struck { $name } with lightning
servers-task-moderate = used { $value } on { $name }
servers-task-op = made { $name } an operator
servers-task-pardon = pardoned { $name }
servers-task-restart = restarted Minecraft
servers-task-start = started Minecraft
servers-task-sleep = put Minecraft to sleep
servers-task-wake = woke Minecraft
servers-task-player-action = managed a player
servers-task-other = ran a server task
servers-task-minecraft-exited = Minecraft stopped
servers-task-stop = stopped Minecraft
servers-task-whitelist-add = added { $name } to the whitelist
servers-task-whitelist-remove = removed { $name } from the whitelist
servers-tab-backups = Backups
servers-tab-access = Access
servers-waiting-for-host = Waiting for the Host
servers-loading = Loading…
servers-save = Save
servers-done = Done
servers-copy = Copy
servers-backups-storage = Storage
servers-backups-used = Used by backups
servers-backups-restore-points = Backups
servers-backups-free = Free on the server
servers-backups-of-limit = of { $value } limit
servers-backups-profiles = Backup profiles
servers-backups-change-schedule = Change schedule
servers-backups-restore-there = Restore points and restores are in the Backups section.
servers-backups-see-backups = Open Backups
servers-backups-recent = Recent backup jobs
servers-backups-no-profiles = No backup profiles are configured on this server.
servers-backups-not-loaded = Backup profiles couldn't be loaded.
servers-backups-no-jobs = No backup jobs yet.
servers-backups-no-points = No backups yet.
servers-backups-history = History
servers-backups-history-flat = This server doesn't track branches yet, so backups show in time order.
servers-backups-live = Your world now
servers-backups-live-none = Nothing backed up yet.
servers-backups-live-tip = Changed since the backup { $time }.
servers-backups-live-tip-named = Changed since “{ $name }”.
servers-backups-live-branch = Continued from { $name }. The next backup starts a new branch.
servers-backups-rename = Rename
servers-backups-label-placeholder = Name this backup
servers-backups-label-long = Keep the name under 60 characters.
servers-backups-save-label = Save
servers-backups-keep = Keep this backup
servers-backups-unkeep = Let cleanup remove it
servers-backups-kept = Kept
servers-backups-keep-help = Cleanup never removes a kept backup.
servers-backups-mode-online = While running
servers-backups-mode-stopped = Server stopped
servers-backups-keep-all = Keeps every backup
servers-backups-keeps = Keeps { $list }
servers-backups-short-newest = Newest { $count }
servers-backups-short-hourly = { $count } hourly
servers-backups-short-daily = { $count } daily
servers-backups-short-weekly = { $count } weekly
servers-backups-short-monthly = { $count } monthly
servers-backups-short-total = max { $count }
servers-backups-keep-newest = { $count ->
    [one] the newest backup
   *[other] the newest { $count }
}
servers-backups-keep-hourly = { $count ->
    [one] one per hour for 1 hour
   *[other] one per hour for { $count } hours
}
servers-backups-keep-daily = { $count ->
    [one] one per day for 1 day
   *[other] one per day for { $count } days
}
servers-backups-keep-weekly = { $count ->
    [one] one per week for 1 week
   *[other] one per week for { $count } weeks
}
servers-backups-keep-monthly = { $count ->
    [one] one per month for 1 month
   *[other] one per month for { $count } months
}
servers-backups-keep-total = at most { $count } in total
servers-backups-show-points = Show restore points
servers-backups-hide-points = Hide backups
servers-backups-run = Back up now
servers-backups-started = Backup "{ $name }" started
servers-backups-kind-backup = backed up "{ $name }"
servers-backups-kind-verify = verified "{ $name }"
servers-backups-kind-restore-copy = restored a copy from "{ $name }"
servers-backups-kind-restore = restored the server from "{ $name }"
servers-backups-failed = Failed
servers-backups-error-stopped = This profile only backs up while Minecraft is stopped.
servers-backups-error-disk = Backups paused: the server is low on disk space.
servers-backups-error-storage = Backups paused: the backup storage limit is reached.
servers-backups-error-count = Backups paused: the backup limit is reached.
servers-backups-error-snapshot-size = This backup was bigger than the profile's largest backup limit, so it wasn't kept.
servers-backups-error-collection = This profile is out of room. Raise its storage limit or keep fewer backups.
servers-backups-added = { $value } added
servers-backups-files-changed = { $count ->
    [one] { $count } file changed
   *[other] { $count } files changed
  }
servers-backups-safety = Before a restore
servers-backups-restore-copy = Restore a copy
servers-backups-restore = Continue from here…
servers-backups-copy-started = Restoring a copy into the server's restore folder. Live files aren't touched.
servers-backups-restore-title = Continue from this backup?
servers-backups-restore-description = Your world goes back to { $time }. New backups grow a new branch from there.
servers-backups-stop-first = Stop Minecraft first. Restoring never stops or starts the server for you.
servers-backups-safety-first = Save my world as it is now as a branch first (recommended)
servers-backups-no-safety-warning = Without that, the world as it is now can't be brought back.
servers-backups-prepare = Prepare restore
servers-backups-confirm-restore = Continue from here
servers-backups-restore-started = Restore started
servers-backups-recovery = A restore was interrupted, so Minecraft can't start until you decide. Keep the files as they are now, or run a full restore again.
servers-backups-resolve = Keep current files
servers-backups-restoring = Going back to { $time }…
servers-backups-restored = Your world is back to { $time }.
servers-backups-restore-undone = Undone. Your world is as it was.
servers-backups-delete = Delete
servers-backups-delete-title = Delete this backup?
servers-backups-delete-description = It's gone for good. Your other backups stay.
servers-backups-deleted = Backup deleted
servers-world-fresh-started = Started a fresh world. The old one is kept.
servers-world-switched-back = Back to { $name }.

servers-activity-pages = Activity pages
servers-activity-newer = Newer
servers-activity-older = Older

servers-backup-setup-title = Set up backups
servers-backup-setup-intro = Back up your server to recover from unwanted changes.
servers-backup-setup-suggested = Adjust these defaults to suit your server.
servers-backup-setup-name = Profile name
servers-backup-setup-name-help = Use lowercase letters, numbers and dashes.
servers-backup-setup-name-problem = Use up to 32 lowercase letters, numbers or dashes, starting with a letter or number.
servers-backup-setup-name-taken = Another profile already uses this name.
servers-backup-setup-mode = When it can back up
servers-backup-setup-mode-online-help = World saving pauses briefly while files are copied.
servers-backup-setup-mode-stopped-help = Only while Minecraft is stopped.
servers-backup-setup-retention = Backups to keep
servers-backup-setup-size-limits = Size limits
servers-backup-setup-max-snapshot = Largest backup
servers-backup-setup-max-collection = Storage for this profile
servers-backup-setup-size-unit = Unit
servers-backup-setup-size-help = Off means no limit. To stay under the storage limit, the oldest backups are cleared first. Pinned and kept backups are never removed.
servers-backup-setup-size-problem = Limits need to be bigger than zero.
servers-backup-setup-usage = Uses { $value }
servers-backup-setup-usage-of = { $value } of { $limit }
servers-backup-setup-retention-help = For example, 7 days keeps one backup from each of 7 days.
servers-backup-setup-keep-range = Use a whole number from 0 to 1000.
servers-backup-setup-keeps-everything = With every count at 0 nothing is cleaned up, so backup storage keeps growing.
servers-backup-setup-scope = What to back up
servers-backup-setup-scope-all = Everything
servers-backup-setup-scope-some = Only some files
servers-backup-setup-scope-all-help = Every world (including custom world names), configs, mods and plugins in the game folder.
servers-backup-setup-scope-some-help = Only the files and folders you list below.
servers-backup-setup-include = Files and folders to include
servers-backup-setup-include-help = One path per line, relative to the game folder.
servers-backup-setup-include-problem = Use relative paths without "..", wildcards or backslashes.
servers-backup-setup-exclude = Exclude files
servers-backup-setup-exclude-help = Optional. One pattern per line, like a .gitignore file.
servers-backup-setup-exclude-problem = Patterns can't contain ".." or start with "!" or "#".
servers-backup-setup-storage = Stored at
servers-backup-setup-storage-help = On the server, inside the instance folder. Only the server's host can move it.
servers-backup-setup-storage-new = Will be stored at
servers-backup-setup-storage-unknown = Chosen by the server
servers-backup-setup-no-auto-run = Turning backups on doesn't take a backup or start a schedule by itself.
servers-backup-setup-will-schedule = Turn on also creates a nightly Automation schedule you can edit.
servers-backup-setup-turn-on = Turn on backups
servers-backup-setup-turning-on = Turning on…
servers-backup-setup-retry = Try again
servers-backup-setup-uncertain = We couldn't confirm the save. You can safely try again.
servers-backup-setup-stale = Backup settings changed on the server. Review your edits against the latest settings and save again.
servers-backup-setup-enabled-title = Backups are on
servers-backup-setup-enabled-body = The "{ $name }" profile is ready. Back up now, or schedule it to run every night in Automation.
servers-backup-setup-enabled-scheduled = The "{ $name }" profile is ready. { $schedule }. Next run { $time }.
servers-backup-setup-next-run-unknown = time unknown
servers-backup-setup-edit-schedule = Edit schedule
servers-backup-setup-schedule = Schedule it
servers-backup-setup-dismiss = Not now
servers-backup-setup-view-only = Only the owner or an administrator can change backup profiles.
servers-backup-setup-profiles-help = Each profile is a set of rules for what to back up and how long to keep it.
servers-backup-setup-add-profile = Add profile
servers-backup-setup-edit = Edit
servers-backup-setup-done = Done
servers-backup-setup-remove = Remove profile
servers-backup-setup-remove-help = Removing a profile keeps its backups.
servers-backup-setup-rename-note = Automation workflows that use "{ $name }" keep the old name. Update them after saving.
servers-backup-setup-badge-new = New
servers-backup-setup-badge-edited = Edited
servers-backup-setup-disable-warning = With no profiles, backups are turned off. Existing backups are kept.
servers-backup-setup-saved = Backup profiles saved
servers-backup-setup-keep-backups = { $count ->
    [one] backup
   *[other] backups
}
servers-backup-setup-keep-newest = Keep the newest
servers-backup-setup-keep-daily = Also keep one per day for
servers-backup-setup-keep-weekly = Also keep one per week for
servers-backup-setup-keep-monthly = one per month for
servers-backup-setup-keep-hourly = one per hour for
servers-backup-setup-unit-days = { $count ->
    [one] day
   *[other] days
}
servers-backup-setup-unit-weeks = { $count ->
    [one] week
   *[other] weeks
}
servers-backup-setup-unit-months = { $count ->
    [one] month
   *[other] months
}
servers-backup-setup-unit-hours = { $count ->
    [one] hour
   *[other] hours
}
servers-backup-setup-advanced = Advanced
servers-backup-setup-unsaved = { $count ->
    [one] 1 unsaved change
   *[other] { $count } unsaved changes
}
servers-access-people = People
servers-access-invitations = Invitations
servers-access-devices = Devices
servers-access-devices-help = Every launcher signed in to this server. Revoking one signs it out for good.
servers-access-rules = Join rules
servers-access-default-title = Default access
servers-access-default-role = Everyone who joins gets
servers-access-default-role-help = Players linked to this Host get this role if they don’t already have a role on this server.
servers-access-default-none = Nothing (invite only)
servers-access-default-none-public = A Host owner must make this server private to clear the role.
servers-access-default-suggested = Suggested for players who need the pack
servers-access-default-public = Public server
servers-access-default-public-help = Let players find this server and get its pack after linking to the Host.
servers-access-default-public-needs-role = Choose a default role to let players find this server and get its pack.
servers-access-default-saved = Default access saved
servers-access-default-changed = These settings changed. Check the latest settings and try again.
servers-access-devices-count = { $count ->
    [one] { $count } device
   *[other] { $count } devices
  }
servers-access-change-role = Change role
servers-access-role = Role
servers-access-role-title = Change { $name }'s role
servers-access-role-help = You can only give roles below your own. Owner and Administrator are granted on the server machine.
servers-access-local-only = Owner and Administrator roles can only be granted from the server machine (vesta-agent owner link).
servers-access-invite = Invite someone
servers-access-create-invite = Create invitation
servers-access-expiry = Expires
servers-access-expires-in = { $count ->
    [one] Expires in { $count } minute
   *[other] Expires in { $count } minutes
  }
servers-access-invite-once = Send this to the person you're inviting. It's shown only once and works once.
servers-access-pairing-link = Pairing link
servers-access-invitation-for = Invitation for { $name }
servers-access-created-by = by { $name }
servers-access-no-invitations = No pending invitations.
servers-access-invitations-unsupported = This server's Vesta version can't list invitations yet. You can still create them.
servers-access-revoke = Revoke
servers-access-revoked = Revoked
servers-access-this-device = This device
servers-access-revoke-title = Revoke { $name }?
servers-access-revoke-description = That device can no longer manage this server. Its person keeps their role and other devices.
servers-access-rule-whitelist-sync = Use the server whitelist
servers-access-rule-whitelist-sync-help = Whitelisted Minecraft players get the whitelist role after signing in with their account.
servers-access-rule-anonymous = Anyone
servers-access-rule-anonymous-help = Visitors who haven't signed in.
servers-access-rule-new-user = New accounts
servers-access-rule-new-user-help = People the first time they sign in.
servers-access-rule-whitelist = Whitelisted players
servers-access-rule-whitelist-help = Players on the Minecraft whitelist who aren't banned.
servers-access-rule-password = Pack password
servers-access-rule-password-help = Devices that entered the pack password.
servers-pack-publish = Publish pack
servers-pack-published = Pack published
servers-pack-require = Require this version
servers-pack-require-title = Require pack revision { $version }?
servers-pack-require-description = Players on older pack revisions will be told to update before joining. This can't be lowered again.
servers-pack-required = Players now need the latest pack
servers-presence-sleep = Sleep
servers-presence-sleep-enabled = Sleep when empty
servers-presence-sleep-enabled-help = Sleeps after the server has been empty for the time below. Waits for backups, updates and restores to finish.
servers-presence-idle = Minutes with nobody online
servers-presence-idle-help = How long the server must be empty before the warning.
servers-presence-warning = Warning countdown (seconds)
servers-presence-warning-help = An in-game countdown before stopping. Anyone joining cancels it.
servers-presence-offline-status = Answer the server list while asleep
servers-presence-offline-status-help = Players see your offline message instead of "Can't connect". Pinging never wakes the server.
servers-presence-wake = Wake when someone joins
servers-presence-wake-help = A real login attempt starts Minecraft. The player reconnects once it's ready.
servers-presence-cooldown = Wake cooldown (seconds)
servers-presence-cooldown-help = Minimum time between wake-ups, so repeated logins can't start it over and over.
servers-presence-unsaved = Unsaved changes
servers-presence-discard = Discard
servers-presence-saved = Saved
servers-presence-status = Server list message
servers-presence-status-help = What players see under your server's name in Minecraft's multiplayer list.
servers-presence-group-minecraft = In Minecraft's server list
servers-presence-group-vesta = Only shown in Vesta
servers-presence-vesta-only-help = Only shown in Vesta. Minecraft's server list can't see the server in this state.
servers-presence-when = Show while
servers-presence-state-online = Online (app only)
servers-presence-state-running = Running
servers-presence-running-help = Shown while the game is running. It is the MOTD in server.properties.
servers-presence-state-help = Shown in Minecraft's server list. Vesta Server answers for the game while it isn't running.
servers-presence-state-offline = Offline
servers-presence-state-sleeping = Sleeping
servers-presence-state-waking = Waking up
servers-presence-state-starting = Starting
servers-presence-state-stopping = Stopping
servers-presence-state-maintenance = Maintenance
servers-presence-state-crash-loop = Crash loop
servers-presence-state-recovery = Recovery required
servers-presence-colors = Colours and styles
servers-presence-reset = Reset
servers-presence-placeholder = Insert value
servers-presence-template = Message
servers-presence-problem-lines = Use at most two lines.
servers-presence-problem-length = The message is too long (1,024 bytes max).
servers-presence-problem-placeholder = Unknown value in braces. Use Insert value to add one.
servers-presence-problem-unclosed = A placeholder is missing its closing brace.
servers-presence-version-label = Version label
servers-presence-version-placeholder = Shown instead of the version, e.g. Sleeping
servers-presence-max-players = Maximum players shown
servers-presence-login-message = Message to the player who wakes it
servers-presence-login-message-help = They're disconnected with this text while Minecraft starts.
servers-presence-check = Show real values
servers-presence-checked = Showing real values from the server
servers-presence-live-motd-note = The preview fills in sample values.
servers-presence-sample-reason = Updating mods
servers-presence-sample-pack = Your pack

servers-profile-title = Server profile
servers-profile-icon = Server icon
servers-profile-icon-description = Players see this icon and name in Vesta. The icon also shows in Minecraft's server list. Any picture works and gets cropped to a square.
servers-profile-icon-upload = Choose image
servers-profile-icon-remove = Remove
servers-profile-icon-unreadable = That image could not be read
servers-profile-icon-current = Current icon
servers-profile-icon-generated = Made from the name
servers-profile-name = Display name
servers-profile-name-description = The name players see for this server.
servers-profile-name-required = Enter a name
servers-profile-too-long = Use at most { $max } characters
servers-profile-description = Description
servers-profile-description-help = A short note shown with the server in Vesta.
servers-profile-saved = Server profile saved
servers-profile-stale = Someone else changed the profile. The latest version has been loaded.

# Players (People) section.
servers-moderate-duration = Duration
servers-people-add = Add player
servers-people-add-as = Add as
servers-people-add-title = Add a player
servers-people-add-whitelist-choice = Whitelist
servers-people-add-operator-choice = Operator
servers-people-add-ban-choice = Ban
servers-people-ban = Ban
servers-people-unban = Unban
servers-people-kick = Kick from server
servers-people-ban-section = Ban
servers-people-ban-by = by { $name }
servers-people-ban-since = since { $time }
servers-people-ban-ends = ends { $time }
servers-people-ban-permanent = Permanent
servers-people-banned = Banned
servers-people-banned-until = Banned until { $time }
servers-people-not-banned = Not banned
servers-people-no-reason = No reason given
servers-people-whitelist-section = Whitelist
servers-people-on-whitelist = Can join while the whitelist is on.
servers-people-not-on-whitelist = Not on the whitelist.
servers-people-whitelisted = Whitelisted
servers-people-operator = Operator { $count }
servers-people-operator-section = Operator
servers-people-not-operator = Not an operator.
servers-people-operator-level = Permission level { $count }
servers-people-operator-level-help = Level 4 can use every command, including stopping the server.
servers-people-bypass = Can join when the server is full.
servers-people-online = Online
servers-people-uuid = UUID
servers-people-no-uuid = Not known yet. Minecraft records it the first time the player joins.
servers-people-copy-uuid = Copy UUID
servers-people-search = Search players
servers-people-filter-all = All
servers-people-filter-online = Online
servers-people-filter-whitelisted = Whitelisted
servers-people-filter-operators = Operators
servers-people-filter-banned = Banned
servers-people-filter-empty = Nobody here yet.
servers-people-no-match = No players match your search.
servers-people-empty-title = No players yet
servers-people-empty-description = Players show up here once they join or you add them.
servers-people-whitelist-on = The whitelist is on: only listed players can join.
servers-people-whitelist-off = The whitelist is off: anyone can join.
servers-people-whitelist-change = Change in Gameplay settings

# MOTD editor.
servers-motd-colour = Colour
servers-motd-clear = Clear formatting
servers-motd-bold = Bold
servers-motd-italic = Italic
servers-motd-underline = Underline
servers-motd-strikethrough = Strikethrough
servers-motd-color-black = Black
servers-motd-color-dark-blue = Dark blue
servers-motd-color-dark-green = Dark green
servers-motd-color-dark-aqua = Dark aqua
servers-motd-color-dark-red = Dark red
servers-motd-color-dark-purple = Dark purple
servers-motd-color-gold = Gold
servers-motd-color-gray = Grey
servers-motd-color-dark-gray = Dark grey
servers-motd-color-blue = Blue
servers-motd-color-green = Green
servers-motd-color-aqua = Aqua
servers-motd-color-red = Red
servers-motd-color-light-purple = Light purple
servers-motd-color-yellow = Yellow
servers-motd-color-white = White

# Presence and profile help.
servers-presence-when-state = { $name } message
servers-presence-wake-needs = Turn on "Answer the server list while asleep" first. Vesta has to answer on the game port to notice a join.
servers-presence-version-help = Shown instead of the Minecraft version in the server list.
servers-presence-max-players-help = The maximum shown in the server list. It doesn't limit who can join.

servers-lifecycle-sleep = Sleep
servers-lifecycle-wake = Wake
servers-lifecycle-waking = Waking up…
servers-lifecycle-starting = Starting…
servers-lifecycle-starting-short = Starting
servers-lifecycle-waking-short = Waking
servers-lifecycle-kill-short = Kill
servers-minecraft-sleeping-wakes = Sleeping until someone joins
servers-card-sleeping = Sleeping

servers-sleep-blocker-asleep = Asleep now
servers-sleep-blocker-not-ready = Minecraft is starting
servers-sleep-blocker-players-online = Players are online. Sleeps once everyone leaves
servers-sleep-blocker-player-count-unknown = Waiting: player count unknown
servers-sleep-blocker-operation = Waiting: a task is running
servers-sleep-blocker-hold = Paused while a backup, update or restore runs
servers-sleep-blocker-authority = Paused: the person who turned on sleep can no longer stop this server. Save these settings to take it over.
servers-sleep-blocker-counting-seconds = No players online. Sleep starts in { $count } s.
servers-sleep-blocker-counting-minutes = No players online. Sleep starts in { $count } min.
servers-sleep-blocker-warned-seconds = Players were notified. Sleeping in { $count } s
servers-sleep-blocker-warned-minutes = Players were notified. Sleeping in { $count } min
servers-presence-sleep-now = Right now
servers-presence-agent-start = When Vesta Server starts
servers-presence-agent-start-help = What Minecraft does when Vesta Server starts, for example after the computer restarts.
servers-presence-agent-start-restore-previous = Restore previous state
servers-presence-agent-start-stay-stopped = Stay stopped
servers-presence-agent-start-sleep = Sleep
servers-presence-agent-start-start = Start Minecraft
servers-presence-agent-start-sleep-needs = Sleep at startup needs "Answer the server list while asleep".
servers-startup-title = Startup
servers-startup-help = What Minecraft does when Vesta Server starts, for example after the computer restarts.
servers-startup-action = When Vesta Server starts
servers-startup-action-help = Restore previous state picks up where it left off.
servers-startup-delay = Wait before starting
servers-startup-delay-help = Tip: give each server a different wait so they don't all start at once.
servers-startup-delay-none = Start right away
servers-startup-delay-seconds = { $count ->
    [one] Wait 1 second
   *[other] Wait { $count } seconds
  }
servers-startup-delay-minutes = { $count ->
    [one] Wait 1 minute
   *[other] Wait { $count } minutes
  }
servers-startup-delay-custom = Custom wait
servers-startup-delay-seconds-label = Seconds to wait
servers-startup-seconds = seconds
servers-startup-last = Last time Vesta Server started
servers-startup-last-none = Nothing yet. You'll see what happened after the next start.
servers-startup-report-started = Started Minecraft.
servers-startup-report-slept = Went to sleep.
servers-startup-report-stopped = Kept Minecraft stopped.
servers-startup-report-already-running = Minecraft was already running.
servers-startup-report-pending-start = Waiting to start Minecraft.
servers-startup-report-pending = Getting ready.
servers-startup-report-start-failed = Couldn't start Minecraft.
servers-startup-report-sleep-failed = Couldn't go to sleep.
servers-startup-report-stop-failed = Couldn't keep Minecraft stopped.
servers-startup-report-unknown = Something happened this launcher doesn't know about yet.

servers-graphs-range = Time range
servers-graphs-range-15m = 15 min
servers-graphs-range-1h = 1 hour
servers-graphs-range-24h = 24 hours
servers-graphs-tps = TPS
servers-graphs-players = Players
servers-graphs-of-max = of { $max }
servers-graphs-empty = No performance history for this time range yet.
servers-graphs-summary = { $name } over the last { $time }: latest { $value }, low { $min }, high { $max }.
servers-graphs-summary-empty = { $name }: no samples in this time range.
servers-graphs-allocated = Allocated

servers-access-no-people = No one else manages this server yet. Invite someone to add them.
servers-access-you = You
servers-access-unknown-person = Unknown person
servers-access-devices-of = Devices of { $name }
servers-access-pack-users = Pack users ({ $count })
servers-access-pack-users-summary = { $count } active devices
servers-access-pack-users-help = People who download this server's pack through Vesta. Plain Minecraft players aren't listed.
servers-access-rename-device = Rename { $name }
servers-access-rename-title = Rename device
servers-access-device-name = Device name
servers-access-device-name-long = Use 64 characters or fewer.
servers-access-device-name-invalid = Device names can't contain control characters.
servers-access-machine-owner = Owner of { $name }
servers-access-machine-devices = Linked devices work across all servers on { $name }.
servers-access-manage-devices = Manage devices

# Specific agent failures and their next steps.
servers-cause-permission-denied = Your account cannot make this change; ask the server owner for access.
servers-cause-owner-only = Only the server owner can make this change; ask them to review it.
servers-cause-access-data-invalid = The server access list is invalid; ask the owner to repair it.
servers-cause-access-data-size = The server access list exceeds its configured limit; ask the owner to review the limit.
servers-cause-access-data-unavailable = The server access list could not be read; ask the owner to check it and try again.
servers-cause-archive-corrupt = This archive is damaged or incomplete; download a fresh copy and try again.
servers-cause-audit-unavailable = The server cannot record this change safely; ask the owner to check its audit storage.
servers-cause-refresh-changed = The server changed since this view opened; refresh and review the change again.
servers-cause-port-in-use = Another server or program on this machine already uses that port. Pick a different one.
servers-cause-port-unknown = Vesta Server couldn't check whether that port is free. Try again.
servers-cause-already-submitted = This was already submitted; refresh to see the result.
servers-cause-capacity = The server has too many pending requests; wait a moment and try again.
servers-cause-busy = Another task is using this service; wait for it to finish and try again.
servers-cause-review-again = This confirmation is no longer valid; review the change again.
servers-cause-disk-space = The server is low on disk space; free some space and try again.
servers-cause-invalid-request = The request contains invalid values; check the form and try again.
servers-cause-missing-backup = This backup is no longer available; refresh and choose an available backup.
servers-cause-file-size = This file exceeds the configured size limit; choose a smaller file or ask the owner to raise the limit.
servers-cause-backup-corrupt = The backup repository is damaged; ask the owner to check it before restoring.
servers-cause-backup-settings = The backup repository settings are invalid; ask the owner to repair them.
servers-cause-backup-unavailable = The backup service is unavailable; ask the owner to check its storage and try again.
servers-cause-restore-missing-path = This path is absent from the backup; choose a path included in the snapshot.
servers-cause-restore-unsafe = This restore destination is unsafe; choose a different destination.
servers-cause-backup-incomplete = The backup source is incomplete; check the source files before trying again.
servers-cause-storage-limit = Storage has reached its limit; remove unused files or ask the owner to raise the limit.
servers-cause-request-size = This request exceeds the configured limit; send less data or ask the owner to raise the limit.
servers-cause-backups-disabled = Backups are not configured; ask the owner to set up backup storage.
servers-cause-bootstrap-closed = Server setup has already finished; refresh and sign in with an existing account.
servers-cause-browser-forbidden = This browser address is not allowed; connect through the configured server address.
servers-cause-cancelled = This task was cancelled; refresh to check its result.
servers-cause-new-code = This connection code is invalid; ask for a new code.
servers-cause-world-required = This content needs a world destination; select a world and try again.
servers-cause-unsupported-content = This server software cannot use this content; choose compatible content or change the server software.
servers-cause-credentials-exhausted = The server cannot update these credentials; ask the owner to replace them.
servers-cause-events-gap = Some server updates were missed; refresh to load the current state.
servers-cause-running-required = The game must be running for this request; start it and try again.
servers-cause-pair-again = Your connection is no longer authorized; pair with the server again.
servers-cause-missing-endpoint = This server does not offer the requested feature; refresh or update the server.
servers-cause-file-settings = The server file settings are invalid; ask the owner to repair them.
servers-cause-not-archive = This file is not a supported archive; choose a ZIP, TAR, or GZIP file.
servers-cause-not-directory = This path is not a folder; choose a folder and try again.
servers-cause-missing-file = This file is no longer available; refresh and choose an existing file.
servers-cause-not-file = This path is not a regular file; choose a regular file and try again.
servers-cause-invalid-path = This file path is invalid; choose a safe relative path inside the server folder.
servers-cause-linked-path = This path points through a file link; choose a path inside the server folder without links.
servers-cause-protected-path = This file controls the server and cannot be changed here; choose another file.
servers-cause-repair-required = An earlier change needs recovery; ask the server owner to repair it before continuing.
servers-cause-files-unavailable = The server files could not be read; ask the owner to check access and try again.
servers-cause-host-document = The server configuration file cannot be read safely; ask the owner to check the file and its permissions.
servers-cause-host-config = The server configuration is invalid; ask the owner to repair it on the server computer.
servers-cause-host-launch = The game launch settings are unavailable or invalid; ask the owner to repair them.
servers-cause-request-key = This request is missing its tracking key; refresh and submit it again.
servers-cause-bad-password = This password is incorrect; check it and try again.
servers-cause-password-settings = The server password settings are invalid; ask the owner to repair them.
servers-cause-invalid-transition = The server cannot make this change in its current state; refresh and try an available action.
servers-cause-stopped-required = The game must be fully stopped; stop it and try again.
servers-cause-unsupported-lightning = This game version cannot use lightning effects; choose another moderation action.
servers-cause-listener-bind = The server cannot use its configured address and port; ask the owner to check for another service using them.
servers-cause-local-only = This change needs local access; run it on the server computer.
servers-cause-maintenance = The server is under maintenance; try again when maintenance ends.
servers-cause-management-unavailable = Server management is unavailable; ask the owner to check the service and try again.
servers-cause-rate-limit = Too many requests reached the server; wait a moment and try again.
servers-cause-minecraft-unavailable = The Minecraft service is unavailable; try again later.
servers-cause-missing-resource = This item is no longer available; refresh and choose an available item.
servers-cause-stopping = The server is stopping; wait for it to stop before trying again.
servers-cause-pack-access-unavailable = Pack access could not be checked; try again later.
servers-cause-pack-not-published = No client pack is published; ask the owner to publish one and refresh.
servers-cause-pack-rollback = This pack cannot be restored to that version; refresh and choose an available version.
servers-cause-pack-session-settings = The pack transfer settings are invalid; ask the owner to repair them.
servers-cause-pack-session = The pack transfer service is unavailable; try again later.
servers-cause-pack-signature = The server cannot sign this pack; ask the owner to check its signing key.
servers-cause-password-disabled = Password sign-in is closed; ask the owner for another way to connect.
servers-cause-password-unavailable = Password sign-in is temporarily unavailable; try again later.
servers-cause-result-size = The result exceeds the configured limit; narrow the request and try again.
servers-cause-query-timeout = The player query did not finish in time; try again after the game responds.
servers-cause-query-unavailable = The player list could not be read; check that the game is responding and try again.
servers-cause-download-range = This download position is no longer valid; restart the download.
servers-cause-recovery-password = This recovery passphrase is invalid; enter an accepted passphrase and try again.
servers-cause-recovery-large = This recovery export is too large for remote download; run the export command on the server computer.
servers-cause-recovery-unavailable = The recovery export could not be created; ask the owner to check the server storage and try again.
servers-cause-timeout = The request did not finish in time; check the connection and try again.
servers-cause-resource-pack-unavailable = The resource pack could not be prepared; ask the owner to check its files and storage and try again.
servers-cause-unknown-outcome = The result could not be confirmed; refresh before trying the change again.
servers-cause-sftp-unavailable = File transfer is unavailable; ask the owner to check the transfer service and try again.
servers-cause-sleep-settings = The sleep listener is not configured; ask the owner to set it up.
servers-cause-source-unavailable = These source files are no longer available; refresh and choose another version.
servers-cause-temporarily-unavailable = The server is temporarily unavailable; wait a moment and try again.
servers-cause-tls-unavailable = The server certificate could not be loaded; ask the owner to repair its connection settings.
servers-cause-build-settings = The pack build limits are invalid; ask the owner to repair them.
servers-cause-build-input = The pack build inputs are invalid or inconsistent; check the pack files and try again.
servers-cause-build-unavailable = The pack build could not finish; ask the owner to check its files and storage and try again.

servers-access-bulk-invite = Bulk invite
servers-access-max-uses = Maximum uses (optional)
servers-access-invite-many = Share this invitation with multiple people until it expires or reaches its use limit.

servers-access-sync-whitelist = Add Vesta players to the Minecraft whitelist
servers-access-sync-whitelist-help = When the whitelist is enabled, add Microsoft accounts with play access and remove automatic entries when access is revoked. Banned players stay blocked.
servers-access-sync-whitelist-owners = Automatically whitelist Host owners
servers-access-sync-whitelist-owners-help = Add verified Minecraft accounts of Host owners to this server’s whitelist. Banned owners stay blocked.
servers-access-auto-whitelist = Auto whitelist by role
servers-access-auto-whitelist-help = People with these roles get on the Minecraft whitelist once they link a Minecraft account. Banned players stay blocked.
servers-access-auto-whitelist-none = No roles
servers-access-auto-whitelist-saved = Auto whitelist updated

## Onboarding: add, host or connect
servers-host-install = Install Vesta Server
servers-host-install-help = On that computer, run this. It works on Linux for now, Windows is on the way.
servers-host-title = Host your own server
servers-host-intro = Vesta Server runs your Minecraft servers on a computer that stays on, like a spare PC or a VPS. Set it up once and add servers from here.

## First server setup
    [one] There is one thing to check before installing.
   *[other] There are { $count } things to check before installing.
}

servers-host-set-up = Set it up from here
servers-host-set-up-help = When it finishes it shows a setup code. Choose Connect a Vesta Server and enter it.

## Removing a server from its Vesta Server, owners only

servers-host-remove-menu = Remove from { $machine }
servers-host-remove-title = Remove { $name }?
servers-host-remove-description = Vesta Server stops it and removes it from { $machine }. You can bring it back from the machine's settings within { $time }.
servers-host-remove-type = Type { $name } to confirm
servers-host-remove-action = Remove server
servers-host-remove-removing = Removing
servers-host-remove-done = { $name } was removed from { $machine }
servers-host-remove-done-help = You can bring it back within { $time }.
servers-host-remove-forever = Delete for good now
servers-host-remove-forever-help = Skip the wait and free the space now. This can't be undone.
servers-host-remove-undo = Restore
servers-host-remove-undo-now = Undo
servers-host-remove-removing-name = Removing { $name }
servers-host-remove-your-machine = your Vesta Server
servers-host-remove-error-name = That isn't the name exactly. Check capital letters and spaces.
servers-host-remove-error-busy = { $name } is busy with a job on { $machine }. Try again when it finishes.
servers-host-remove-error-forbidden = Only owners of { $machine } can remove its servers.
servers-host-remove-error-older = Removing servers from here needs a newer Vesta Server. Update it on { $machine }.
servers-host-remove-error-other = Vesta Server couldn't remove it. Try again.
servers-host-remove-setting = Remove server
servers-host-remove-setting-help = Stops it and removes it from { $machine }. You can bring it back within { $time }.
servers-power-title = On and off
servers-power-on-help = While it is on, the server can start, run and do its automation.
servers-power-off-help = It is off. Nobody can join and nothing runs. Its files, backups and people stay.
servers-power-off = Off
servers-power-on = On
servers-power-turn-off = Turn off
servers-power-turn-off-stop = Turn off and stop
servers-power-stop-title = Turn off { $name }?
servers-power-stop-warning = Its game is running. Turning it off stops the game.
servers-power-stop-warning-players = { $count ->
    [0] Its game is running with nobody on. Turning it off stops the game.
    [one] { $count } player is on. Turning it off stops the game for them.
   *[other] { $count } players are on. Turning it off stops the game for everyone.
  }
servers-power-turn-on = Turn on
servers-power-turning-off = Turning off
servers-power-turning-on = Turning on
servers-power-turned-off = { $name } is off
servers-power-turned-on = { $name } is on
servers-power-not-allowed = You can't turn this server on or off.
servers-power-off-banner = { $name } is off. Turn it on to start it, change its files or run backups.
servers-power-error-backup = A backup is running. Try again when it finishes.
servers-power-error-restore = A restore needs to finish first.
servers-power-error-busy = The server is busy right now. Try again in a moment.
servers-power-error-pending = It is still shutting down. Try again in a moment.
servers-power-error-worker = Vesta Server couldn't start or stop it, so it stays off for now.
servers-power-error-disabled = This server is off. Turn it on to do this.
servers-startup-off-note = These apply while the server is on.

# Header state line, turned off notice and install hold
servers-state-running = Running
servers-state-starting = Starting
servers-state-waking = Waking up
servers-state-stopping = Stopping
servers-state-stopped = Stopped
servers-state-off = Turned off
servers-state-installing = Installing a modpack
servers-state-changing-software = Changing software
servers-power-off-notice = This server is turned off
servers-power-off-notice-text = Vesta Server won't start or wake it until you turn it back on.
servers-power-off-notice-viewer = Vesta Server won't start or wake it until an owner turns it back on.
servers-hold-pack-text = Files, content and starting up wait until the install finishes.
servers-hold-software-title = Changing software
servers-hold-software-text = Files, content and starting up wait until the change finishes.
