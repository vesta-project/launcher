# Browse page: search Modrinth, CurseForge and Smithed, then install into an instance.

browse-trail-for = for { $name }
browse-type-label = Resource type
browse-type-mod = Mods
browse-type-plugin = Plugins
browse-type-modpack = Modpacks
browse-type-resourcepack = Resource packs
browse-type-shader = Shaders
browse-type-datapack = Data packs
browse-type-world = Worlds
browse-source-label = Source
browse-sort-label = Sort by
browse-sort-relevance = Relevance
browse-sort-downloads = Downloads
browse-sort-follows = Followers
browse-sort-newest = Newest
browse-sort-updated = Recently updated
browse-sort-featured = Featured
browse-sort-popularity = Popularity
browse-sort-rating = Rating
browse-sort-name = Name
browse-sort-author = Author
browse-sort-total-downloads = Total downloads
browse-sort-trending = Trending
browse-order-ascending = Ascending
browse-order-descending = Descending
browse-install-to = Install to
browse-layout-label = Card layout
browse-layout-banner = Banners
browse-layout-compact = Compact

browse-search-placeholder = Search { $type }, or type { $example }
browse-search-label = Search resources
browse-clear-search = Clear search and filters
browse-filters = Filters
browse-filters-active =
    { $count ->
        [one] Filters, { $count } active
       *[other] Filters, { $count } active
    }
browse-remove-filter = Remove filter { $name }
browse-open-link = Open { $value }
browse-more-filters =
    { $count ->
        [one] { $count } more filter
       *[other] { $count } more filters
    }

browse-section-instance = Instance
browse-section-version = Minecraft version
browse-section-loader = Loader
browse-section-environment = Environment
browse-section-creator = Creator
browse-section-categories = Categories
browse-no-instance = Any instance
browse-instance-modpack-note = Modpacks create a new instance, or pick a server to put one there.
browse-any-version = Any version
browse-any-loader = Any loader
browse-show-snapshots = Show snapshots
browse-environment-client = Client
browse-environment-server = Server
browse-clear-creator = Clear
browse-clear-all = Clear all
browse-reset-filters = Reset filters
browse-toggle-group = Toggle { $name } categories

browse-results-label = Search results
browse-results-count =
    { $count ->
        [one] { $count } result
       *[other] { $count } results
    }
browse-per-page = Per page
browse-loading = Loading results
browse-cached-warning = Showing saved results while the source is unavailable.
browse-error-title = Search failed
browse-retry = Try again
browse-empty-title = No resources found
browse-empty-description = Try a different search or remove some filters.
browse-pages-label = Result pages
browse-previous = Previous
browse-next = Next
browse-dismiss = Dismiss

browse-by-author = by { $author }
browse-filter-by-author = Show only projects by { $author }
browse-more-tags = +{ $count }
browse-more-categories =
    { $count ->
        [one] { $count } more category
       *[other] { $count } more categories
    }
browse-followers-title = { $count } followers
browse-downloads-title = { $count } downloads

browse-action-install = Install
browse-install-into = Install into { $title }
browse-action-installed = Installed
browse-action-update = Update
browse-action-installing = Installing…
browse-reason-vanilla = Vanilla instances cannot use this.
browse-reason-loader = Not available for this instance's loader.
browse-reason-no-version = No version matches this instance.
browse-reason-fabric-on-quilt = Fabric build, runs on Quilt.
browse-reason-forge-on-neoforge = Forge build, runs on NeoForge.
browse-reason-singleplayer-only = Server-side mod: works in singleplayer.

browse-install-started = Installing { $name } into { $title }.
browse-no-version = No version of { $name } fits { $title }.
browse-external-download = { $name } can only be downloaded from its website. Opening it.
browse-install-failed = Install failed: { $message }

browse-picker-title = Install into an instance
browse-picker-description = Choose where to install { $name }.
browse-picker-search = Search instances
browse-picker-empty = No instances match.
browse-picker-new-instance = New instance
browse-status-checking = Checking…
browse-status-ready = Compatible
browse-status-installed = Installed
browse-status-update = Update available

browse-pending-resource-world = Create or import a world after setup, then install { $name } into that world from Browse.
browse-pending-resource = After this instance is ready, install { $name } into it.
browse-new-instance-desktop = Creating an instance requires the desktop launcher.
browse-new-instance-pack = Use the modpack create flow for modpacks.
browse-new-instance-metadata = Minecraft metadata is unavailable.
browse-new-instance-loader = Unsupported loader: { $loader }
browse-new-instance-no-version = No downloadable compatible version of { $name } is available.
browse-new-instance-world = { $title } is ready. Create or import a world, then install { $name } from Browse into that world.
browse-new-instance-removed = The new instance was removed; resource installation cancelled.
browse-new-instance-stopped = Instance creation stopped: { $message }
browse-new-instance-timeout = Timed out waiting for the new instance. Resume it from the Library, then install the resource from Browse.
browse-world-title = Choose a world
browse-world-description = { $name } is a data pack, so it goes into one world of { $title }.
browse-world-empty = This instance has no worlds yet. Play once to create one, then install.
browse-world-load-failed = Could not load worlds: { $message }
browse-world-required = Datapack installation requires a world target.
browse-world-compatibility-warning = Version { $version } does not list a match for the saved Minecraft version of { $world }. The data pack may not work in this world.
browse-world-install-anyway = Install anyway
browse-install-task-failed = Resource installation failed. See notifications for details.

# Project page: header, tabs, facts column, versions list and version view.

browse-project-sections = Project sections
browse-project-more = More actions
browse-project-facts = About this project
browse-project-failed = Could not load this project
browse-project-missing = This project link is not valid.
browse-loading-project = Loading project
browse-tab-description = Description
browse-tab-gallery = Gallery
browse-tab-versions = Versions
browse-kind-mod = Mod
browse-kind-plugin = Plugin
browse-kind-modpack = Modpack
browse-kind-resourcepack = Resource pack
browse-kind-shader = Shader
browse-kind-datapack = Data pack
browse-kind-world = World
browse-open-on = Open on { $source }
browse-source-switch = Project source
browse-copy-link = Copy link
browse-link-copied = Link copied.
browse-updated-on = Updated { $date }
browse-no-description = The author has not written a description.
browse-spoiler = Spoiler
browse-gallery-open = Open image { $count }

browse-fit-title = For { $title }
browse-fit-best = Best match
browse-fit-installed = Installed: { $version }
browse-facts-details = Details
browse-facts-minecraft = Minecraft
browse-facts-loaders = Loaders
browse-facts-published = Published
browse-facts-updated = Updated
browse-facts-creators = Creators
browse-facts-links = Links
browse-environment-both = Client and server
browse-creator-organization = Organization
browse-creator-owner = Owner
browse-creator-member = Member

browse-search-versions = Search versions
browse-channel-all = All
browse-fits-target = Fits { $title }
browse-fits-hint = Only versions that can be installed into { $title }
browse-versions-total =
    { $count ->
        [one] { $count } version
       *[other] { $count } versions
    }
browse-versions-shown = { $found } of { $count }
browse-versions-failed = Could not load versions
browse-loading-versions = Loading versions
browse-versions-none = No versions published yet
browse-versions-no-match = No versions match these filters
browse-column-version = Version
browse-column-published = Published
browse-column-downloads = Downloads
browse-install-replaces = Replaces the installed version in { $title }
browse-reason-game-version = Made for other Minecraft versions.
browse-status-replace = Replaces installed version
browse-picker-description-version = Choose where to install { $name } { $version }.

browse-all-versions = All versions
browse-loading-version = Loading version
browse-version-missing = This version could not be found
browse-version-newer = Newer version
browse-version-older = Older version
browse-version-position = { $found } of { $count }
browse-version-facts = About this version
browse-version-changelog = Changelog
browse-changelog-failed = The changelog could not be loaded.
browse-version-compatibility = Compatibility
browse-version-fits = Fits { $title }.
browse-version-misfit = Does not fit { $title }.
browse-show-all = Show all { $count }
browse-show-fewer = Show fewer
browse-version-files = Files
browse-file-primary = Primary
browse-file-role-datapack = Data pack
browse-file-role-resourcepack = Resource pack
browse-file-download = Download file
browse-file-copy-hash = Copy SHA-1 hash
browse-hash-copied = Hash copied.
browse-version-dependencies = Dependencies
browse-dependency-required = Required
browse-dependency-optional = Optional
browse-dependency-embedded = Included
browse-dependency-incompatible = Incompatible
browse-dependency-pinned = Exact version
browse-dependency-unknown = Unknown project
browse-pack-contents = Included in this pack
browse-pack-contents-search = Search pack contents
browse-pack-contents-none = Nothing in this pack matches “{ $value }”.
browse-pack-contents-other = Other

# Install targets: instances and servers
browse-picker-title-any = Choose where to install
browse-picker-instances = Instances
browse-picker-servers = Servers
browse-picker-servers-empty = No servers match.
browse-picker-search-any = Search instances and servers
browse-server-online = Online
browse-server-connecting = Reconnecting
browse-server-offline = Offline
browse-server-access = Sign-in needed
browse-server-software-unknown = Unidentified software
browse-server-software-checking = Checking software…
browse-server-choose = Choose
browse-server-only = Server only
browse-modpack-only = Modpack only
browse-target-title = Install to { $title }
browse-target-description = Choose where { $name } goes.
browse-target-server = On the server
browse-target-server-help = Added to the server's files. Players don't download it.
browse-target-modpack = In the modpack
browse-target-modpack-help = Added to the client modpack players download.
browse-target-both = Both
browse-target-both-help = On the server and in the modpack, for mods both sides need.
browse-target-suggested = Suggested
browse-target-back = Back
browse-target-continue = Continue
browse-deps-title = Dependencies for { $name }
browse-deps-description = Required dependencies are installed with it. Tick optional ones to add them too.
browse-deps-none = No dependencies to install.
browse-deps-loading = Checking dependencies…
browse-deps-failed = Could not check dependencies: { $message }
browse-deps-required = Required
browse-deps-optional = Optional
browse-deps-installed = Installed
browse-deps-install = Install
browse-server-install-coming-title = Coming soon
browse-server-install-coming = Installing to servers is coming soon.
browse-target-reason-offline = The server is offline.
browse-target-reason-connecting = Reconnecting to the server.
browse-target-reason-access = Sign in to this server again.
browse-target-reason-no-permission = You don't have permission for this.
browse-target-reason-unknown-version = The server hasn't reported its Minecraft version.
browse-target-reason-checking = Checking the server's software.
browse-target-reason-not-server-content = Servers don't use this kind of content.
browse-target-reason-not-client-content = The modpack can't include this.
browse-target-reason-client-only = Client-only, the server can't run it.
browse-target-reason-server-only = Server-only, players don't need it.
browse-target-reason-needs-mod-loader = { $title } can't run mods.
browse-target-reason-needs-plugin-server = { $title } can't run plugins. They need Paper, Purpur, Spigot or Folia.
browse-target-reason-unknown-software = The server's software is unidentified.
browse-target-reason-loader = Not available for this server's loader.
browse-target-reason-no-version = No version matches this server.
browse-target-reason-modpack-coming = Modpack editing is coming next.
browse-server-install-done-title = Installed { $name } on { $title }.
browse-pack-draft-added-title = Added { $name } to { $title }'s modpack draft.
browse-server-pack-added-title = Added { $name } to { $title } and its modpack draft.
browse-server-pack-partial-title = Server changes accepted; the modpack needs attention.
browse-server-pack-partial-help = Check the modpack draft before retrying. Its changes could not be confirmed.
browse-server-install-staged-title = { $name } installs on { $title } on the next restart.
browse-server-install-staged = Minecraft is running, so the server applies it when it next starts.
browse-target-reason-modpack-not-configured = Set up this server's client modpack first.
browse-target-reason-modpack-unavailable = Couldn't check this server's client modpack.

# Browse target dropdown
browse-target-new-instance = New instance
browse-target-new-instance-help = Modpacks make their own instance.
browse-target-client-pack = Use as client pack
browse-target-client-pack-of = { $name } client pack
browse-target-any-help = Install asks where each time.
browse-target-empty = Nothing matches.

# Modrinth server listings: browse cards and the server variant of the project page
browse-type-server = Servers
browse-kind-server = Server
browse-server-players = { $count } / { $max } online
browse-server-players-title = { $count } of { $max } players online, checked { $when }
browse-server-players-stale = Last checked { $when }
browse-server-ping-none = Offline
browse-server-ping-none-title = Modrinth has no recent ping from this server.
browse-server-modpack = Modpack: { $name }
browse-server-vanilla-title = Plays vanilla Minecraft { $version }
browse-server-address = Server address
browse-server-copy-address = Copy address
browse-server-address-copied = Address copied
browse-server-play = Play
browse-server-install-play = Install & play
browse-server-play-with = Play with { $name }
browse-server-change = Change
browse-server-use-instance = Use an instance
browse-server-play-hint = Joins { $value }
browse-server-install-hint = Installs the server's modpack as a new instance that joins { $value }
browse-server-install-started = Installing { $name }. Play joins the server once it is ready.
browse-server-install-failed = Could not install the server's modpack.
browse-server-link-failed = Could not link the instance to this server.
browse-server-play-failed = Could not start the game.
browse-server-linked = { $name } now joins { $title }.
browse-server-picker-title = Play { $name } with
browse-server-picker-pack = Instances with this server's modpack can join it. Linking keeps their content.
browse-server-picker-vanilla = Instances on a supported Minecraft version can join it. Linking keeps their content.
browse-server-picker-empty = No instance can join this server yet.
browse-server-picker-new = New instance
browse-server-picker-new-vanilla = New instance on { $version }
browse-server-picker-link = Link
browse-server-picker-linked = Linked
browse-server-facts = Server
browse-server-content = Plays
browse-server-content-vanilla = Vanilla Minecraft
browse-server-recommended = Recommended { $version }
browse-server-pack-version = Version { $version }
browse-server-region = Region
browse-server-languages = Languages
browse-server-plays = Plays in 2 weeks
browse-server-software = Software
browse-region-europe = Europe
browse-region-us-east = US East
browse-region-us-west = US West
browse-region-us-central = US Central
browse-region-north-america = North America
browse-region-south-america = South America
browse-region-asia = Asia
browse-region-australia = Australia
browse-region-oceania = Oceania
browse-region-africa = Africa
browse-region-middle-east = Middle East
