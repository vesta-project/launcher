server-roles-tab = Roles
server-roles-new = New role
server-roles-people = { $count ->
    [0] Nobody yet
    [one] 1 person
   *[other] { $count } people
  }
server-roles-abilities = { $count ->
    [0] Can't do anything yet
    [one] Can do 1 thing
   *[other] Can do { $count } things
  }
server-roles-duplicate = Duplicate
server-roles-delete = Delete
server-roles-actions = More for { $name }
server-roles-empty = No roles to show.
server-roles-unsupported = This server's Vesta version can't edit roles yet.
server-roles-copy-word = copy
server-roles-new-title = New role
server-roles-name = Name
server-roles-name-empty = Give it a name.
server-roles-name-long = Keep it under 64 characters.
server-roles-name-taken = Another role already has that name.
server-roles-place-none = There's no room below your role for a new one.
server-roles-can = What they can do
server-roles-select-group = Select all in { $name }
server-roles-clear-group = Clear { $name }
server-roles-select-all = Select all
server-roles-clear-all = Clear
server-roles-group-count = { $count } of { $total }
server-roles-not-delegable = This permission cannot be granted through role editing.
server-roles-not-yours = You can't give this because you don't have it.
server-roles-used-by = { $count ->
    [0] Nobody has this role yet.
    [one] 1 person has this role. Changes apply to them right away.
   *[other] { $count } people have this role. Changes apply to them right away.
  }
server-roles-save = Save role
server-roles-create = Create role
server-roles-close = Close
server-roles-saved = Role saved
server-roles-created = Created { $name }
server-roles-deleted = { $name } deleted
server-roles-changed = Someone else changed roles just now. We loaded their version and kept your edits, so check them and save again.
server-roles-too-high = You can only give roles and abilities below your own level.
server-roles-in-use-title = { $name } is still in use
server-roles-in-use-body = { $count ->
    [one] 1 person has this role. Pick a new role for them first.
   *[other] { $count } people have this role. Pick a new role for them first.
  }
server-roles-reassign = Their new role
server-roles-reassign-note = Their exceptions are cleared when their role changes.
server-roles-reassign-action = Move and delete
server-roles-reassign-none = There's no other role you can give them. Change their roles one by one instead.
server-roles-moving = Moving people
server-roles-person-title = { $name }
server-roles-person-role = Role
server-roles-exceptions = Exceptions
server-roles-exceptions-help = Allow or block single abilities on top of their role. Block always wins.
server-roles-exceptions-count = { $count ->
    [one] 1 exception
   *[other] { $count } exceptions
  }
server-roles-exceptions-none = No exceptions. They get exactly what their role gives.
server-roles-exceptions-cleared = Changing the role clears their exceptions. Save first, then add new ones.
server-roles-exceptions-need-role = Give them a role first to add exceptions.
server-roles-add-exception = Add an exception
server-roles-allow = Allow
server-roles-deny = Block
server-roles-remove-exception = Remove the exception for { $name }
server-roles-from-role = Their role gives this
server-roles-not-from-role = Their role doesn't give this
server-roles-unknown-ability = Ability this launcher doesn't know
server-roles-title-server = Roles on { $name }
server-roles-help-server = What people can do on this server. Abilities for the whole Host are on the Host page.
server-roles-host-link = Open Host access
server-roles-pick = Pick a role to see what it can do
server-roles-move = Move { $name }
server-roles-move-tip = Drag to reorder, or use the arrow keys
server-roles-move-locked = This role can't be moved.
server-roles-move-pinned = Owner and Administrator always stay on top.
server-roles-move-too-high = You can only move roles below your own.
server-roles-move-no-room = There's no room there.
server-roles-moved = { $name } moved
server-roles-locked-tip = Fixed, so every server keeps someone in charge
server-roles-fixed-tip = This role can't be changed here
server-roles-locked-note = Fixed so every server keeps someone in charge
server-roles-read-only-note = You can't change this one, but you can duplicate it
server-roles-edited = Edited
server-roles-save-preset = Save as preset
server-roles-preset-saved = { $name } saved as a preset
server-roles-reset = Reset to default
server-roles-reset-done = { $name } is back to its default
server-roles-discard = Discard
