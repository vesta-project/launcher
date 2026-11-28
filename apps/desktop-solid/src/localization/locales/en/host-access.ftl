host-access-title = People and roles
host-access-open = Who can do what
host-access-open-help = Abilities on this Host and roles on each server.
host-access-back = Back to { $machine }
host-access-people = People
host-access-people-help = Owners can do everything. Give others abilities for the whole Host and a role on each server.
host-access-owner = Owner
host-access-primary-owner = First owner
host-access-owner-note = Owners can do everything here. That can't be changed on this page.
host-access-you = You
host-access-no-name = Unnamed account
host-access-host-abilities = On the Host
host-access-host-abilities-help = These cover the whole Host, not one server.
host-access-host-count = { $count ->
    [0] No Host abilities
    [one] 1 Host ability
   *[other] { $count } Host abilities
  }
host-access-servers = On each server
host-access-servers-help = Their role on each server. Changing it clears any exceptions they had there.
host-access-servers-hidden = Only servers you can manage are shown.
host-access-no-role = No role
host-access-server-off = Off
host-access-server-count = { $count ->
    [0] No server roles
    [one] A role on 1 server
   *[other] Roles on { $count } servers
  }
host-access-change = Change
host-access-view = View
host-access-not-yours = You can't give this because you don't have it.
host-access-not-delegable = Only owners have this.
host-access-saved = Saved
host-access-role-set = { $name } is now { $value } on { $server }
host-access-role-cleared = { $name } has no role on { $server } now
host-access-changed = Someone changed this just now. We loaded the latest, so check it and try again.
host-access-too-high = You can only give roles and abilities below your own.
host-access-no-access = You can't manage people on this Host.
host-access-unsupported = This Host's Vesta Server can't manage access from here yet.
host-access-loading = Loading people
host-access-empty = Nobody else is on this Host yet.
host-presets-title = Role presets
host-presets-help = Roles saved from a server, ready to add to another.
host-presets-empty = No presets yet. Save one from a server's roles with Save as preset.
host-presets-default = New servers get this
host-presets-default-owner-only = Only owners can choose what new servers get.
host-presets-default-on = New servers will get { $name }
host-presets-default-off = New servers won't get { $name }
host-presets-apply = Add to a server
host-presets-apply-title = Add { $name } to a server
host-presets-apply-server = Server
host-presets-apply-note = If the server already has it, its copy is updated to this one.
host-presets-apply-none = There are no servers you can add it to.
host-presets-applied = { $name } added to { $server }
host-presets-not-applicable = Its rank or abilities are only for Owner or Administrator, so it can't be added to a server. Edit it to fit.
host-presets-edit = Edit
host-presets-edit-title = Edit { $name }
host-presets-rename = Name
host-presets-delete = Delete
host-presets-deleted = { $name } deleted. Servers keep their copies.
host-presets-saved = Preset saved
host-presets-actions = More for { $name }
host-presets-save = Save preset
host-access-manage = Open
host-access-role-on = Role on { $server }
