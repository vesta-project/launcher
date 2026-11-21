# Server workspace: game-root files, logs and server.properties.

server-files-tab = Files
server-files-location = Server files
server-files-game-root = Server folder
server-files-bad-route = That folder link isn't valid, so the server folder is shown instead.
server-files-name = Name
server-files-size = Size
server-files-modified = Modified
server-files-actions = Actions
server-files-refresh = Refresh
server-files-new = New
server-files-new-file = New file
server-files-new-folder = New folder
server-files-create = Create
server-files-upload = Upload
server-files-download = Download
server-files-downloaded = Saved { $name } ({ $size })
server-files-rename = Rename
server-files-move-to-trash = Move to trash
server-files-moved-to-trash = Moved { $name } to the trash
server-files-open-folder = Open
server-files-edit = Edit
server-files-view = View
server-files-view-log = View log
server-files-open-in-settings = Edit in Settings
server-files-open-in-players = Manage in Players
server-files-protected = Managed elsewhere
server-files-protected-name = This file is managed from the Settings and Players tabs, not as a file.
server-files-load-more = Load more
server-files-loading = Loading…
server-files-empty-title = This folder is empty
server-files-empty-description = Upload files or create a new one here.
server-files-back-to-files = Back to files

server-files-name-empty = Enter a name.
server-files-name-invalid = Use letters, numbers, spaces and symbols other than / \ : * ? " < > |, without a trailing dot or space.
server-files-name-exists = Something with this name is already here.

server-files-delete-title = Move { $name } to the trash?
server-files-delete-description = You can restore it from the trash for seven days. Only you, on this device, can restore it.
server-files-select = Select { $name }
server-files-select-all = Select everything here
server-files-selected = { $count } selected
server-files-clear-selection = Clear selection
server-files-trash-many-title = Move { $count } items to the trash?
server-files-trash-folder-note = { $count ->
    [one] The folder goes with everything in it.
   *[other] Folders go with everything in them.
  }
server-files-trash-restore-note = You can restore them from the trash for seven days. Only you, on this device, can restore them.
server-files-trashed-count = { $count ->
    [one] Moved 1 item to the trash
   *[other] Moved { $count } items to the trash
  }
server-files-trash-failed-title = { $count ->
    [one] 1 item wasn't moved
   *[other] { $count } items weren't moved
  }
server-files-trash-failed-description = { $count ->
    [0] Nothing went to the trash.
    [one] The other item went to the trash.
   *[other] The other { $count } went to the trash.
  }

server-files-trash = Trash
server-files-trash-description = Files you deleted or overwrote from this device. They're kept on the server for seven days.
server-files-trash-empty = The trash is empty
server-files-restore = Restore
server-files-restored = Restored { $path }
server-files-restore-exists = A file already exists at the original location. Move or rename it, then restore again.
server-files-deleted-ago = Deleted { $time } ago

server-files-upload-title = Upload files
server-files-upload-description = Files go into this folder. Up to { $limit } in total per upload.
server-files-upload-total = { $size } of { $limit }
server-files-add-files = Add files
server-files-uploaded = { $count ->
    [one] Uploaded 1 file
   *[other] Uploaded { $count } files
  }
server-files-upload-nothing = Choose at least one file.
server-files-upload-bad-name = One of these file names can't be used on the server.
server-files-upload-too-large = These files are larger than the server accepts in one upload. Remove some and try again.
server-files-upload-exists = Already in this folder.
server-files-upload-done = Uploaded
server-files-upload-into-title = Upload to { $name }
server-files-upload-choose = Some names are already taken here. Choose what to do with each.
server-files-upload-replace = Replace
server-files-upload-keep-both = Keep both
server-files-upload-skip = Skip
server-files-upload-skipped = Skipped
server-files-upload-renamed = Saved as { $name }
server-files-upload-folder-exists = A folder here has this name.
server-files-upload-replace-note = Replaced files go to the trash first, so you can restore them.
server-files-upload-folders-denied = Dropped folders need permission to create folders on this server.
server-files-drop-hint = Drop to upload here
server-files-drop-into = Upload into { $name }
server-files-drop-failed = Couldn't read the dropped files. Use Upload to choose them instead.
server-files-executable-warning = This is code the server will run when it starts. Only add mods, plugins and server JARs you trust.

server-files-editor = Contents of { $name }
server-files-read-only = Read only
server-files-unsaved = Unsaved changes
server-files-discard = Discard
server-files-save = Save
server-files-saved = Saved { $name }
server-files-save-shortcut = Save ({ $value })
server-files-leave-title = Save changes to { $name }?
server-files-leave-description = You edited this file but haven't saved it. Changes you don't save are lost.
server-files-leave-discard = Don't save
server-files-binary = This file isn't text. Download it to open it on this computer.
server-files-preview-only = This file is too large to edit here, so only its beginning is shown. Download it to see everything.
server-files-deleted-on-server = This file was deleted on the server. Saving will create it again.
server-files-conflict-title = The file changed on the server
server-files-conflict-description = Someone saved { $name } after you opened it. Compare the two copies and choose which to keep.
server-files-conflict-lines = { $count ->
    [one] 1 line differs
   *[other] { $count } lines differ
  }
server-files-server-copy = On the server
server-files-my-copy = Your changes
server-files-keep-editing = Keep editing
server-files-discard-mine = Discard mine
server-files-overwrite-mine = Overwrite with mine

server-files-load-earlier = Load earlier lines
server-files-log-empty = This log is empty
server-files-archived-log = Archived
server-files-decompressed = Decompressed
server-files-archived-note = This is an archived log. The server unpacks it for reading; the archive itself is unchanged.

server-settings-tab = Settings
server-settings-group-gameplay = Gameplay
server-settings-group-world = World
server-settings-group-players = Players
server-settings-group-network = Network
server-settings-group-advanced = Advanced
server-settings-group-other = Other entries
server-settings-other-description = These entries are read-only here. Sensitive or unrecognized values are hidden by the server.
server-settings-view-only = You can view these settings, but your role can't change them.
server-settings-stale = server.properties changed on the server while you were editing. It has been reloaded with your changes kept on top; review them and save again.
server-settings-saved = Settings saved. Restart the server to apply them.
server-settings-unsaved = { $count ->
    [one] 1 unsaved change
   *[other] { $count } unsaved changes
  }
server-settings-hidden-value = Not reported by the server
server-settings-read-only-key = { $name } is set when the world is created
server-settings-malformed = The current value of { $name } couldn't be read, so the default is shown
server-settings-secret-description = { $name } is never shown; leave empty to keep it
server-settings-secret-unchanged = Unchanged
server-settings-motd-preview = Server list preview
server-settings-invalid = Enter a valid value.
server-settings-out-of-range = Enter a number from { $min } to { $max }.
server-settings-ascii-only = Use plain ASCII characters only.
server-settings-no-slashes = Slashes and backslashes aren't allowed.
server-settings-too-long = This value is too long.
server-settings-on = On
server-settings-off = Off
server-settings-confirm-title = Confirm less secure settings
server-settings-confirm-description = These changes make the server easier to reach or control. The server asks you to confirm them.
server-settings-confirm = { $count ->
    [0] Confirm
   *[other] Confirm ({ $count }s)
  }
server-settings-confirmation-expired = The confirmation expired. Save again to get a new one.

server-settings-option-peaceful = Peaceful
server-settings-option-easy = Easy
server-settings-option-normal = Normal
server-settings-option-hard = Hard
server-settings-option-survival = Survival
server-settings-option-creative = Creative
server-settings-option-adventure = Adventure
server-settings-option-spectator = Spectator

server-settings-key-difficulty = Difficulty
server-settings-key-gamemode = Game mode
server-settings-key-force-gamemode = Force game mode
server-settings-key-hardcore = Hardcore
server-settings-key-pvp = Player versus player
server-settings-key-allow-flight = Allow flight
server-settings-key-spawn-monsters = Spawn monsters
server-settings-key-spawn-animals = Spawn animals
server-settings-key-spawn-npcs = Spawn villagers
server-settings-key-enable-command-block = Command blocks
server-settings-key-level-type = World type
server-settings-key-allow-nether = Allow the Nether
server-settings-key-view-distance = View distance
server-settings-key-simulation-distance = Simulation distance
server-settings-key-spawn-protection = Spawn protection radius
server-settings-key-max-players = Maximum players
server-settings-key-white-list = Whitelist
server-settings-key-enforce-whitelist = Enforce whitelist
server-settings-key-op-permission-level = Operator permission level
server-settings-key-function-permission-level = Function permission level
server-settings-key-player-idle-timeout = Idle kick (minutes)
server-settings-key-hide-online-players = Hide online players
server-settings-key-motd = Message of the day
server-settings-key-server-port = Server port
server-settings-key-online-mode = Online mode
server-settings-key-enforce-secure-profile = Require secure chat profiles
server-settings-key-prevent-proxy-connections = Block proxy connections
server-settings-key-enable-status = Show in server lists
server-settings-key-log-ips = Log player IP addresses
server-settings-key-enable-rcon = Remote console (RCON)
server-settings-key-rcon-port = RCON port
server-settings-key-rcon-password = RCON password
server-settings-key-enable-query = Query protocol
server-settings-key-query-port = Query port

# Game settings page.
server-settings-group-essentials = Essentials
server-settings-malformed-short = Invalid value in the file
server-settings-motd-title = Server list message (MOTD)
server-settings-motd-preview-aria = Server list preview for { $name }: { $value }
server-settings-search = Search settings
server-settings-no-results = No settings match your search.
server-settings-show-keys = Show property names
server-settings-summary-count = { $count ->
    [one] { $count } setting
   *[other] { $count } settings
  }
server-settings-summary-customized = { $count } changed from default
server-settings-summary-edited = { $count ->
    [one] { $count } unsaved change
   *[other] { $count } unsaved changes
  }
server-settings-unreported = Vesta Server didn't report: { $name }. They keep their current values.

# Game setting explanations.
server-settings-help-motd = The message under the server name in the multiplayer list.
server-settings-help-difficulty = How dangerous mobs are and how fast hunger drains.
server-settings-help-gamemode = The mode new players start in.
server-settings-help-pvp = Lets players hurt each other.
server-settings-help-max-players = How many players can be online at once.
server-settings-help-white-list = Only players on the whitelist can join.
server-settings-help-enforce-whitelist = Kicks online players who aren't on the whitelist when it's reloaded.
server-settings-help-view-distance = How many chunks around each player the server sends. Higher costs more memory and CPU.
server-settings-help-spawn-protection = Radius around spawn that only operators can build in. 0 turns it off.
server-settings-help-hardcore = Players are put in spectator mode when they die. Difficulty is locked to hard.
server-settings-help-force-gamemode = Puts players back in the default mode every time they join.
server-settings-help-allow-flight = Stops the server kicking players it thinks are flying, for example with jetpack mods.
server-settings-help-allow-nether = Lets players travel to the Nether.
server-settings-help-spawn-monsters = Hostile mobs spawn.
server-settings-help-spawn-animals = Animals spawn.
server-settings-help-spawn-npcs = Villagers spawn.
server-settings-help-simulation-distance = How far from players mobs move and crops grow. Lower helps a busy server.
server-settings-help-level-type = The terrain used when a new world is generated. Existing worlds keep theirs.
server-settings-help-server-port = The port players connect to. Changing it changes the address you share.
server-settings-help-online-mode = Checks every player with Microsoft. Turn off only behind a proxy that checks them instead.
server-settings-help-enforce-secure-profile = Requires players to have a Mojang-signed chat key.
server-settings-help-prevent-proxy-connections = Kicks players whose connection comes from a different address than Microsoft saw.
server-settings-help-enable-status = Answers the server list. Off makes the server look offline in the list.
server-settings-help-hide-online-players = Leaves player names out of the server list.
server-settings-help-log-ips = Writes player IP addresses to the server log.
server-settings-help-player-idle-timeout = Minutes before idle players are kicked. 0 never kicks them.
server-settings-help-enable-command-block = Lets command blocks run commands.
server-settings-help-op-permission-level = The level new operators get. Level 4 can use every command.
server-settings-help-function-permission-level = The permission level datapack functions run with.
server-settings-help-enable-rcon = Allows remote console connections. Vesta doesn't need this.
server-settings-help-rcon-port = The port remote console listens on.
server-settings-help-rcon-password = The password remote console clients must send.
server-settings-help-enable-query = Answers the query protocol used by some server lists.
server-settings-help-query-port = The port the query protocol listens on.
server-files-raw-tip = Managed in Settings. You can edit it here with confirmation.
server-files-raw-notice-title = Usually managed in Settings.
server-files-raw-notice-game = Game settings checks each value for you; editing here saves exactly what you type.
server-files-raw-notice-players = Players keeps these lists in sync with the server; editing here saves exactly what you type.
server-files-raw-open-there = Open there
server-files-raw-confirm-title = Save { $name } as typed?
server-files-raw-confirm-description = This file is read by Minecraft itself. A mistake here can stop the server from starting or change who can join.
server-files-raw-risk-checks-game = Settings → Game normally checks every value. This saves your text as it is (the file is still checked for valid syntax).
server-files-raw-risk-checks-players = Settings → Players normally manages this list. This saves your text as it is (it must still be valid JSON).
server-files-raw-risk-trash = The current version goes to the trash, so you can restore it.
server-files-raw-risk-restart = Minecraft reads it the next time the server starts.
server-files-raw-risk-overwrite = The file changed on the server since you opened it. Saving replaces that newer copy.
server-files-raw-confirm-save = Save anyway
server-files-raw-confirm-overwrite = Overwrite anyway
server-files-raw-confirm-expires = Confirm within { $count } s
server-files-raw-saving = Saving…
server-files-raw-expired = The confirmation expired. Review the save again.
server-files-raw-restart = Restart the server for Minecraft to read it.
server-files-raw-invalid-json = This isn't valid JSON for this list. Check brackets, quotes and commas.
server-files-raw-invalid-properties = This isn't a valid server.properties file. Check the lines you changed.
server-files-raw-forbidden = Your role can't edit this file directly. Use Settings instead.
