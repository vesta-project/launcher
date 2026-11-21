server-roles-tab = Roles
server-roles-title = Roles
server-roles-help = Presets cover the usual jobs. Make your own role to pick exactly what people can do.
server-roles-new = New role
server-roles-preset = Preset
server-roles-custom = Custom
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
server-roles-view = View
server-roles-edit = Edit
server-roles-duplicate = Duplicate
server-roles-delete = Delete
server-roles-actions = More for { $name }
server-roles-empty = No roles to show.
server-roles-unsupported = This server's Vesta version can't edit roles yet.
server-roles-copy-word = copy
server-roles-new-title = New role
server-roles-edit-title = Edit { $name }
server-roles-view-title = { $name }
server-roles-preset-note = Presets can't be changed. Duplicate this one to start your own from it.
server-roles-name = Name
server-roles-name-empty = Give it a name.
server-roles-name-long = Keep it under 64 characters.
server-roles-name-taken = Another role already has that name.
server-roles-place = Place
server-roles-place-help = A role can manage the roles below it. Yours stay below your own.
server-roles-place-between = Below { $name }, above { $value }
server-roles-place-top = Below { $name }
server-roles-place-bottom = Above { $value }
server-roles-place-none = There's no room below your role for a new one.
server-roles-can = What they can do
server-roles-select-group = All of { $name }
server-roles-not-delegable = Only an owner on the server machine can give this.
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
server-roles-created = { $name } is ready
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
