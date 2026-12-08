## Vesta Server: setting up a machine, adding its servers and managing it.
## Keep copy short and friendly. Say "Vesta Server". Commands are shown separately with a copy button.

vesta-server-setup-title = Connect a Vesta Server
vesta-server-setup-description = Pick the computer that runs Vesta Server, like a spare PC or a VPS, or type its address. If it's new, you'll set it up on the way.
vesta-server-setup-on-network = On your network
vesta-server-setup-looking = Looking for machines
vesta-server-setup-none-found = Nothing found nearby. Type its address instead.
vesta-server-setup-address = Address
vesta-server-setup-address-help = An IP address or domain. Add a port only if it isn't 25500.

vesta-server-step-find = Machine
vesta-server-step-code = Code
vesta-server-step-connect = Connect
vesta-server-step-account = Sign in

vesta-server-found-ready = Ready to set up
vesta-server-found-linked = Linked to this device
vesta-server-found-claimed = Already set up

vesta-server-account-title = Sign in to { $name }
vesta-server-account-help = { $name } is already set up. Your Minecraft account decides what you can use here, so there's no code to enter.
vesta-server-account-trust = Connecting to { $name } at { $address } for the first time.
vesta-server-account-details = Details
vesta-server-account-fingerprint = Certificate fingerprint
vesta-server-account-minecraft = Minecraft account
vesta-server-account-switch = Use another account
vesta-server-account-sign-in-as = Sign in as { $name }
vesta-server-account-signing-in = Signing in to { $name }
vesta-server-account-no-access = This account doesn't have access to { $name }. Ask the owner for an invite.
vesta-server-account-approval = The owner approves each new device here. Ask them for a link code.

vesta-server-code-setup-title = Enter the setup code
vesta-server-code-setup-help = { $name } showed this code when Vesta Server was installed.
vesta-server-code-setup-label = Setup code
vesta-server-code-setup-new = Need a new code? Run this on the machine:
vesta-server-code-link-title = I have a link code
vesta-server-code-link-help = { $name } is already set up. Get a link code from Link a device on a device that's already linked.
vesta-server-code-link-label = Link code
vesta-server-code-link-new = You can also get one on the machine:
vesta-server-code-already-set-up = It's already set up

vesta-server-signin-title = Sign in first
vesta-server-signin-help = Vesta Server uses your Microsoft account to know the machine is yours. You'll come right back here.
vesta-server-signin-button = Sign in

vesta-server-code-cell = Character { $count } of { $total }
vesta-server-code-invalid-char = Only letters and numbers from the code
vesta-server-code-checking = Checking the code
vesta-server-code-accepted = Code accepted
vesta-server-code-claiming = Setting up { $name }
vesta-server-code-linking = Asking to link this device
vesta-server-code-owner-as = { $name } will own this Vesta Server
vesta-server-code-link-as = Linking as { $name }

vesta-server-reach-checking = Checking { $name }
vesta-server-reach-online = { $name } is online
vesta-server-reach-offline = { $name } isn't answering

vesta-server-waiting-title = Almost there
vesta-server-waiting-help = Approve this device on a device already linked to { $name }.
vesta-server-waiting-status = Waiting for approval
vesta-server-waiting-on-machine = Or approve it on the machine itself:

vesta-server-done-claimed = { $name } is ready
vesta-server-done-claimed-help = Next, bring in your first server.
vesta-server-done-linked = { $name } is linked
vesta-server-done-linked-help = Its servers are now in your list.
vesta-server-done-first-server = Add a server
vesta-server-done-later = Later
vesta-server-done-show-servers = Show servers

vesta-server-problem-code-wrong = That code doesn't match. Check it and try again.
vesta-server-problem-link-wrong = That link code doesn't match. Check it and try again.
vesta-server-problem-code-expired = That code has expired or was replaced. Get a fresh one on the machine:
vesta-server-problem-link-expired = That link code has expired. Get a new one from Link a device.
vesta-server-problem-link-declined = This device wasn't approved. Try again with a new link code.
vesta-server-problem-account = We couldn't check your Microsoft account right now. Try again in a moment.
vesta-server-problem-account-signin = Your Microsoft sign in needs a refresh. Sign in again to continue.
vesta-server-problem-account-proof = Vesta Server couldn't confirm this Minecraft account. Make sure it owns Minecraft Java Edition.
vesta-server-problem-too-many = Too many tries. Wait a minute and try again.
vesta-server-problem-too-many-seconds = { $count ->
    [one] Too many tries. Try again in a second.
   *[other] Too many tries. Try again in { $count } seconds.
}
vesta-server-problem-too-many-minutes = { $count ->
    [one] Too many tries. Try again in a minute.
   *[other] Too many tries. Try again in { $count } minutes.
}
vesta-server-problem-unreachable = Can't reach that machine. Check that it's on and Vesta Server is running.
vesta-server-problem-unreachable-at = Can't reach { $address }. Is Vesta Server running on that machine?
vesta-server-problem-already-set-up = This machine is already set up. If your account has access, you can sign in.
vesta-server-problem-claimed-link = I have a link code
vesta-server-problem-claimed-signin = Sign in
vesta-server-problem-no-access = You don't have access to this Vesta Server.
vesta-server-problem-identity = This isn't the machine you picked. Check the address and try again.

vesta-server-device-windows = Windows PC
vesta-server-device-mac = Mac
vesta-server-device-linux = Linux PC

vesta-server-copy-command = Copy command
vesta-server-missing = This Vesta Server isn't linked to this device

vesta-server-role-primary-owner = Main owner
vesta-server-role-owner = Owner
vesta-server-role-admin = Admin
vesta-server-role-moderator = Moderator
vesta-server-role-member = Member

vesta-server-list-empty-description = Connect the PC or VPS that runs Vesta Server, then make your servers there.
vesta-server-list-other = Other servers
vesta-server-list-settings = { $name } settings
vesta-server-list-machine-settings = Machine settings
vesta-server-list-machine-empty = No servers here yet. Make your first one on { $name }.
vesta-server-list-machine-offline = { $name } isn't answering right now. Check that it's on and connected.
vesta-server-list-add-first = Create your first server
vesta-server-list-online = Online
vesta-server-list-offline = Offline
vesta-server-list-checking = Checking
vesta-server-list-not-answering = Not answering
vesta-server-list-try-again = Try again
vesta-server-list-importing = Adding { $name } ({ $percent }%)

vesta-server-connection-runs-on = Runs on

vesta-server-host-about = This Vesta Server
vesta-server-host-name = Name
vesta-server-host-name-long = That name is too long.
vesta-server-host-rename = Rename
vesta-server-host-owners = Owners
vesta-server-host-owner-unknown = Unknown player
vesta-server-host-you = You
vesta-server-host-approval = New devices need approval
vesta-server-host-approval-help = When on, a new device needs a link code from an owner, even if its account has access.
vesta-server-host-start-default = New servers start by
vesta-server-host-start-default-help = What a newly added server does when Vesta Server starts. Each server can change it in its Power settings.
vesta-server-host-address = Address
vesta-server-host-role = Your role
vesta-server-host-checking = Checking
vesta-server-host-servers = Servers
vesta-server-host-servers-count = { $count ->
    [0] No servers yet
    [one] 1 server
   *[other] { $count } servers
}
vesta-server-host-add-server = Add server
vesta-server-host-devices = Devices
vesta-server-host-this-device = This device
vesta-server-host-open-server = Open
vesta-server-host-unlink = Unlink
vesta-server-host-unlink-title = Unlink { $name }?
vesta-server-host-unlink-help = It's signed out right away. The account keeps its access and can sign in again.
vesta-server-host-danger = Remove
vesta-server-host-remove = Remove from this launcher
vesta-server-host-remove-short = Remove
vesta-server-host-remove-title = Remove { $name }?
vesta-server-host-remove-help = Its servers keep running on the machine. To get them back here, sign in to it again.
vesta-server-host-import-running = { $name } is still being added.
vesta-server-host-import-open = Show
vesta-server-import-launch-choose = Start the server with
vesta-server-import-launch-use = Use this jar

vesta-server-removed-title = Removed servers
vesta-server-removed-help = Removed servers wait on the machine for a while, so you can bring them back.
vesta-server-removed-empty = Nothing removed lately.
vesta-server-removed-retention = Keep removed servers for
vesta-server-removed-retention-help = Applies to servers removed from now on.
vesta-server-removed-days = { $count ->
    [one] 1 day
   *[other] { $count } days
}
vesta-server-removed-purge-in = Deleted for good in { $time }
vesta-server-removed-purge-soon = Deleted for good soon
vesta-server-removed-purging = Deleting for good
vesta-server-removed-restoring = Bringing back
vesta-server-removed-restore = Restore
vesta-server-removed-delete = Delete now
vesta-server-removed-more = Show older
vesta-server-removed-restored = { $name } is back
vesta-server-removed-restored-as = Its old name or port was taken, so it's now { $server } on port { $port }.
vesta-server-removed-error-purging = { $name } is already being deleted.
vesta-server-removed-error-gone = { $name } has already been deleted.
vesta-server-removed-error-forbidden = Only owners of { $machine } can do that.
vesta-server-removed-error-port = No free game port for it on { $machine }. Free one up and try again.
vesta-server-removed-error-other = Vesta Server couldn't do that. Try again.
vesta-server-removed-error-changed = { $name } changed since this list loaded. Check it and try again.

vesta-server-purge-title = Delete { $name } for good?
vesta-server-purge-description = This can't be undone. Its worlds, settings and files are deleted from { $machine }.
vesta-server-purge-frees = Frees about { $value }.
vesta-server-purge-keep-backups = Keep its backups
vesta-server-purge-keep-backups-help = They stay on the machine, so you can still make a server from one.
vesta-server-purge-action = Delete for good
vesta-server-purge-deleting = Deleting
vesta-server-purge-done = { $name } is being deleted from { $machine }

vesta-server-storage-title = Storage
vesta-server-storage-measured = Measured { $time } ago
vesta-server-storage-measuring = Measuring now
vesta-server-storage-never = Not measured yet
vesta-server-storage-measure = Measure now
vesta-server-storage-free = { $free } free of { $value }
vesta-server-storage-low = Running low
vesta-server-storage-removed = Removed servers
vesta-server-storage-backups = Backups kept outside servers
vesta-server-storage-caches = Downloads Vesta can get again
vesta-server-storage-other = Other Vesta data
vesta-server-storage-rate-limited = It was measured a moment ago. Try again in a minute.
vesta-server-storage-part-worlds = Worlds
vesta-server-storage-part-backups = Backups
vesta-server-storage-part-content = Mods and plugins
vesta-server-storage-part-logs = Logs
vesta-server-storage-part-software = Server software
vesta-server-storage-part-trash = Trash
vesta-server-storage-part-other = Other
vesta-server-storage-unavailable = This server doesn't report its storage.
vesta-server-storage-on-volume = { $free } free on { $name }
vesta-server-storage-largest = Biggest folders
vesta-server-storage-older = Disk use and removed servers need a newer Vesta Server. Update it on { $machine } to see them here.
vesta-server-storage-show = Show what's using it
vesta-server-cleanup-setting = Free up space
vesta-server-cleanup-setting-help = Empty trash, clear logs older than { $count } days and delete removed servers. Backups stay.
vesta-server-cleanup-review = Review
vesta-server-cleanup-title = Free up space
vesta-server-cleanup-description = This deletes what's listed from { $machine } for good. Backups stay.
vesta-server-cleanup-trash = Trash in { $name }
vesta-server-cleanup-logs = Logs older than { $count } days in { $name }
vesta-server-cleanup-removed = { $name } (removed)
vesta-server-cleanup-action = Clean up
vesta-server-cleanup-cleaning = Cleaning up
vesta-server-cleanup-empty = Nothing to clean up right now.
vesta-server-cleanup-refreshed = Something changed, so the list was updated. Check it and clean up again.
vesta-server-cleanup-done = Freed about { $value }

vesta-server-link-action = Link a device
vesta-server-link-title = Link a device
vesta-server-link-help = On the other device, open Connect a Vesta Server, pick { $name } and enter this code.
vesta-server-link-expires = Expires in { $time }
vesta-server-link-expired = This code has expired.
vesta-server-link-new-code = Get a new code
vesta-server-link-approve-question = A device wants to link to { $name }. Approve it?
vesta-server-link-approve = Approve
vesta-server-link-not-now = Not now
vesta-server-link-linked = Device linked.
vesta-server-link-ended = That code can't be used anymore.

vesta-server-import-title = Add a server
vesta-server-import-step-folder = Folder
vesta-server-import-step-review = Review
vesta-server-import-step-copy = Copy

vesta-server-import-found = Found on { $name }
vesta-server-import-needs-permission = Needs permission
vesta-server-import-permission = Vesta Server needs permission to read { $path }. Run this on { $name }, then check again.
vesta-server-import-permission-still = Still no access. Run the command, then check again.

vesta-server-import-checking-path = Checking
vesta-server-import-path-not-found = There's nothing at that path on { $name }.
vesta-server-import-path-not-folder = That's a file. Type the path of the folder it's in.
vesta-server-import-path-protected = Vesta Server keeps that folder private. Pick a different one.
vesta-server-import-path-invalid = Type the full path, from the top of the machine.
vesta-server-import-path-unsupported = This Vesta Server can't open typed paths yet. Browse to the folder instead.

vesta-server-import-roots = Places on { $name }
vesta-server-import-trail = Folder path
vesta-server-import-folders = Folders in { $name }
vesta-server-import-opening = Opening
vesta-server-import-no-roots = Vesta Server can't see any folders on { $name } yet. Click the bar above to type a path, or update Vesta Server on the machine.
vesta-server-import-up = Up
vesta-server-import-empty-folder = No folders here
vesta-server-import-more = Show more
vesta-server-import-server-badge = Server
vesta-server-import-use-folder = Use this folder
vesta-server-import-folder-checking = Checking this folder
vesta-server-import-folder-ready = This looks like a Minecraft server.
vesta-server-import-why-top = Open the folder your server is in.
vesta-server-import-why-no-server-file = No server.properties in this folder.
vesta-server-import-why-no-jar = No server jar in this folder.
vesta-server-import-why-no-world = No world in this folder.
vesta-server-import-unavailable = This Vesta Server can't import servers yet. Update it on the machine and try again.

vesta-server-import-check-again = Check again

vesta-server-import-software = Software
vesta-server-import-size = Size
vesta-server-import-port = Port
vesta-server-import-unknown = Unknown
vesta-server-import-name = Name
vesta-server-import-memory = Memory
vesta-server-import-java = Java
vesta-server-import-java-auto = Picked for you
vesta-server-import-java-auto-version = Java { $version }, picked for you
vesta-server-import-untouched = Vesta Server copies your server. The original folder stays exactly as it is.
vesta-server-import-stopped = The original server is stopped and won't restart on its own
vesta-server-import-eula = I agree to the Minecraft EULA
vesta-server-import-copy = Copy server

vesta-server-blocker-source-running = The original server is still running. Stop it first, then check again.
vesta-server-blocker-source-unknown = We couldn't tell if the original server is running. Make sure it's stopped, then check again.
vesta-server-blocker-port-unknown = We couldn't find a free port. Pick one, then check again.
vesta-server-blocker-disk = Not enough free space on { $name }. This server needs { $size } and { $free } is free.
vesta-server-blocker-software = We couldn't tell which Minecraft version or server software this is.
vesta-server-blocker-launch = We couldn't tell how to start this server. Make sure the server jar is in this folder, then check again.
vesta-server-blocker-java = We couldn't pick a Java version for this server. Check again in a moment.
vesta-server-blocker-not-minecraft = This folder doesn't look like a Minecraft server. Pick the folder that contains server.properties.
vesta-server-blocker-memory = That's more memory than the machine can spare. Pick less, then check again.
vesta-server-blocker-memory-unknown = We couldn't check how much memory the machine has. Check again in a moment.
vesta-server-blocker-changed = Files changed while we were checking. Check again.
vesta-server-blocker-too-large = This server is too big to copy for now.
vesta-server-blocker-unsafe = This folder has links or special files that can't be copied safely.
vesta-server-blocker-source-listening = Something is still answering on this server's game port. Stop the server, then check again.
vesta-server-blocker-source-active = This world was in use a moment ago. Stop the server, wait a minute, then check again.
vesta-server-blocker-world-outside = This server keeps its world in another folder. Pick a folder that contains the world.
vesta-server-blocker-launch-arguments = This server starts with options Vesta Server can't use safely yet.
vesta-server-blocker-other = Something needs fixing before this can be copied. Check again in a moment.

vesta-server-warning-auto-restart = I turned off auto start and auto restart for the original server
vesta-server-warning-rcon = I understand the copy starts with remote console (RCON) turned off
vesta-server-warning-truncated = Some folders weren't searched. Paste a path or browse if your server is missing.
vesta-server-warning-process-unknown = I stopped the original server
vesta-server-warning-bind-cleared = I understand the copy listens on every network address
vesta-server-warning-other = I've checked this server and want to continue

vesta-server-import-phase-check = Checking files
vesta-server-import-phase-copy = Copying files
vesta-server-import-phase-finish = Finishing up
vesta-server-import-keeps-going = You can close this. Copying keeps going on { $name }.
vesta-server-import-paused-help = It stopped partway, maybe because { $name } restarted. Pick up where it left off.
vesta-server-import-resume = Resume
vesta-server-import-close = Close
vesta-server-import-starting = Waiting for the world to load
vesta-server-import-online-title = Server online
vesta-server-import-online-help = { $name } is running. Friends can join now.
vesta-server-import-cancelled-title = Copy cancelled
vesta-server-import-cancelled-help = Your original folder wasn't changed.
vesta-server-import-failed = Something went wrong on the machine. Try again.
vesta-server-import-start-failed = The server didn't start. Check its console after adding it, or try again.
vesta-server-import-busy = The machine is busy with another import. Try again in a moment.
vesta-server-import-eula-needed = Agree to the Minecraft EULA to continue.
vesta-server-import-gone = The machine no longer has this import. Start again.
vesta-server-import-port-busy = The game port is in use. Stop what's using it, or pick another port and check again.
vesta-server-import-disk-full = The machine is out of free space. Free some up, then try again.
vesta-server-import-confirm-all = Tick each box above to continue.
vesta-server-import-fix-first = Fix the items above, then check again.
vesta-server-import-out-of-date = Something changed since the last check. Check again.
vesta-server-import-full = This Vesta Server can't take more servers right now.

vesta-server-import-type-path = Type a path
vesta-server-import-go = Open

vesta-server-updates-title = Updates
vesta-server-updates-version = Running v{ $version }
vesta-server-updates-check = Check for updates
vesta-server-updates-checking = Checking...
vesta-server-updates-up-to-date = Vesta Server is up to date.
vesta-server-updates-available = Update available: v{ $version }
vesta-server-updates-staged = Ready to install.
vesta-server-updates-zero-downtime = You can keep playing while the Launcher reconnects.
vesta-server-updates-requires-restart = Requires restarting running Minecraft servers.
vesta-server-updates-apply = Update now
vesta-server-updates-cancel = Cancel update
vesta-server-updates-staging = Downloading and verifying v{ $version }...
vesta-server-updates-preparing = Preparing v{ $version }. Waiting for active jobs to finish.
vesta-server-updates-cutover = Updating Vesta to v{ $version } and reconnecting…
vesta-server-updates-completed = Updated to v{ $version }.
vesta-server-updates-failed = The update couldn’t finish. ({ $reason })
vesta-server-updates-release-already-used = This release has already been installed on this Host. Check for a newer release.
vesta-server-updates-rolled-back = Update to v{ $failed } failed. Vesta returned to v{ $active }.
vesta-server-updates-recovery-required = An update needs recovery on the Host before another update can start.
vesta-server-updates-pending-supervisors =
    { $count ->
        [one] One server’s supervisor will update at its next restart.
       *[other] { $count } servers will update their supervisors at their next restart.
    }
vesta-server-updates-channel = Release channel
vesta-server-updates-channel-help = Stable releases are recommended for production Hosts.
vesta-server-updates-channel-stable = Stable
vesta-server-updates-channel-nightly = Nightly
vesta-server-updates-mode = Automatic updates
vesta-server-updates-mode-help = Choose whether to install updates automatically, download and notify, or update manually.
vesta-server-updates-mode-automatic = Install safe updates automatically
vesta-server-updates-mode-stage-and-notify = Download and notify
vesta-server-updates-mode-manual = Manual
vesta-server-updates-auto-stage = Download updates in background
vesta-server-updates-auto-stage-help = Pre-download and verify updates so one-click updates finish in seconds.
