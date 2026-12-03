import { getCurrentWindow } from '@tauri-apps/api/window';
import { BreadcrumbItem, Breadcrumbs, IconButton } from '@vesta/ui';
import { For, Show, createEffect, onCleanup, onSettled } from 'solid-js';
import { Icon } from '../components/icon';
import { AccountMenu } from '../features/accounts/account-menu';
import { projectPath } from '../features/browse/browse-model';
import { peekProject, peekVersions } from '../features/browse/browse-projects';
import { findLauncher } from '../features/installation/launchers';
import { findInstance } from '../features/instances/catalog';
import { detectPlatform } from './platform';
import { StatusPill } from './status/status-pill';
import { GuestChip } from './status/guest-chip';
import { InboxControl, UpdateControl } from './status/titlebar-status';
import { canGoBack, route } from './router';
import { goBack, transitionTo } from './transition';
import { isSection, sectionLabels } from '../pages/settings/sections';
import { serverSnapshot } from '../features/servers/store';
import { vestaHost } from '../features/servers/hosts-store';
import { mainTabs, resolveServerLocation, settingsSections, visibleSections } from '../features/servers/shell-model';
import { t } from '../localization';
import type { MessageId } from '../localization/messages';
import './titlebar.css';

const platform = detectPlatform();

const decodeSegment = (value: string | undefined) => {
  try {
    return value === undefined ? '' : decodeURIComponent(value);
  } catch {
    return value ?? '';
  }
};

interface Crumb {
  label: string;
  /** Hash target; the last crumb (where you are) has none. */
  href?: string;
}

const instanceTabs: Record<string, MessageId> = {
  resources: 'instance.resources',
  worlds: 'instance.worlds',
  versions: 'instance.versions',
  console: 'instance.console',
  crash: 'instance.crash',
  settings: 'instance.settings',
};

/**
 * Where the user is: the breadcrumb trail, a short label and icon for the place, and what the
 * back button returns to.
 */
function location(): {
  label: string;
  icon?: string;
  trail: Crumb[];
  back?: { to: string; label: string };
} {
  const current = route();
  switch (current.page) {
    case 'library': {
      const instance = findInstance(current.section)?.instance;
      // Overview is the instance's home; any other tab sits one level below it.
      const tab = current.detail && current.detail !== 'overview' ? instanceTabs[current.detail] : undefined;
      if (instance && tab)
        return {
          label: t(tab),
          trail: [
            { label: t('nav.library'), href: '#/library' },
            { label: instance.name, href: `#/library/${current.section}` },
            { label: t(tab) },
          ],
          back: { to: `/library/${current.section}`, label: t('common.back') },
        };
      return instance
        ? {
            label: instance.name,
            trail: [{ label: t('nav.library'), href: '#/library' }, { label: instance.name }],
            back: { to: '/library', label: t('nav.back-to-library') },
          }
        : {
            label: t('nav.library'),
            icon: 'icons/rail/library',
            trail: [{ label: t('nav.library') }],
          };
    }
    case 'browse': {
      const root = { label: t('nav.browse'), href: '#/browse' };
      if (current.section === 'project') {
        const source = decodeSegment(current.detail);
        const id = decodeSegment(current.item);
        const name = peekProject(source, id)?.name ?? id;
        const [view, versionId] = current.rest;
        // A version sits under the project's Versions tab; back returns to that list.
        if (view === 'version' && versionId) {
          const wanted = decodeSegment(versionId);
          const label = peekVersions(source, id)?.find((version) => version.id === wanted)?.version_number ?? wanted;
          return {
            label,
            trail: [
              root,
              { label: name, href: `#${projectPath(source, id)}` },
              { label: t('browse.tab-versions'), href: `#${projectPath(source, id, 'versions')}` },
              { label },
            ],
            back: { to: projectPath(source, id, 'versions'), label: t('common.back') },
          };
        }
        return {
          label: name,
          trail: [root, { label: name }],
          back: { to: '/browse', label: t('common.back') },
        };
      }
      const server = current.section === 'server' && current.detail ? serverSnapshot(decodeURIComponent(current.detail)) : undefined;
      const instance = current.section === 'for' ? findInstance(current.detail)?.instance : server?.connection;
      if (instance)
        return {
          label: t('browse.trail-for', { name: instance.name }),
          icon: 'icons/rail/browse',
          trail: [root, { label: t('browse.trail-for', { name: instance.name }) }],
          back: { to: '/browse', label: t('common.back') },
        };
      return {
        label: t('nav.browse'),
        icon: 'icons/rail/browse',
        trail: [{ label: t('nav.browse') }],
      };
    }
    case 'create': {
      const launcher = current.section === 'import' ? findLauncher(current.detail) : undefined;
      if (launcher)
        return {
          label: launcher.label,
          trail: [
            { label: t('nav.library'), href: '#/library' },
            { label: t('settings.new-instance-title'), href: '#/create' },
            { label: t('install.import-action'), href: `#/create/import/${launcher.value}` },
            { label: launcher.label },
          ],
          back: { to: '/create', label: t('common.back') },
        };
      return {
        label: t('settings.new-instance-title'),
        trail: [{ label: t('nav.library'), href: '#/library' }, { label: t('settings.new-instance-title') }],
        back: { to: '/library', label: t('nav.back-to-library') },
      };
    }
    case 'servers': {
      const root = { label: t('nav.servers'), href: '#/servers' };
      if (current.section === 'add' && current.detail) {
        return { label: t('servers.add'), icon: 'icons/rail/servers', trail: [root, { label: t('servers.add') }], back: { to: '/servers', label: t('common.back') } };
      }
      if (current.section === 'add' || current.section === 'setup') {
        return { label: t('vesta-server.setup.title'), icon: 'icons/rail/servers', trail: [root, { label: t('vesta-server.setup.title') }], back: { to: '/servers', label: t('common.back') } };
      }
      if (current.section === 'host') {
        const name = vestaHost(current.detail)?.name ?? t('nav.servers');
        const back = { to: '/servers', label: t('common.back') };
        if (current.item === 'access') {
          return { label: t('host-access.title'), icon: 'icons/rail/servers', trail: [root, { label: name, href: `#/servers/host/${current.detail}` }, { label: t('host-access.title') }], back: { to: `/servers/host/${current.detail}`, label: t('common.back') } };
        }
        return current.item === 'import'
          ? { label: t('vesta-server.import.title'), icon: 'icons/rail/servers', trail: [root, { label: name, href: `#/servers/host/${current.detail}` }, { label: t('vesta-server.import.title') }], back }
          : { label: name, icon: 'icons/rail/servers', trail: [root, { label: name }], back };
      }
      const server = serverSnapshot(current.section);
      if (server) {
        // Overview is the server's home; tabs sit one level below it, settings sections two.
        const home = `#/servers/${current.section}`;
        const where = current.detail ? resolveServerLocation(current.detail, current.item) : undefined;
        if (where?.mode === 'settings') {
          const section = settingsSections.find((entry) => entry.id === where.section)!;
          return {
            label: t(section.label),
            trail: [root, { label: server.connection.name, href: home }, { label: t('servers.settings.title'), href: `${home}/settings/${visibleSections(server)[0]?.id ?? 'connection'}` }, { label: t(section.label) }],
            back: { to: `/servers/${current.section}`, label: t('common.back') },
          };
        }
        const tab = where?.mode === 'main' && where.tab !== 'overview' ? mainTabs.find((entry) => entry.id === where.tab) : undefined;
        if (tab) {
          return {
            label: t(tab.label),
            trail: [root, { label: server.connection.name, href: home }, { label: t(tab.label) }],
            back: { to: `/servers/${current.section}`, label: t('common.back') },
          };
        }
        return {
          label: server.connection.name,
          icon: 'icons/rail/servers',
          trail: [root, { label: server.connection.name }],
          back: { to: '/servers', label: t('common.back') },
        };
      }
      return { label: t('nav.servers'), icon: 'icons/rail/servers', trail: [{ label: t('nav.servers') }] };
    }
    default: {
      const sectionId = isSection(current.section) ? sectionLabels[current.section] : undefined;
      const section = sectionId ? t(sectionId) : undefined;
      return {
        label: t('nav.settings'),
        icon: 'icons/rail/settings',
        trail: section
          ? [{ label: t('nav.settings'), href: '#/settings' }, { label: section }]
          : [{ label: t('nav.settings') }],
      };
    }
  }
}

/**
 * The breadcrumb's width with no crumb shortened: each label's full text, plus separators and
 * gaps. On the way it gives every earlier crumb its floor: a short name (up to 6em) never
 * shortens, so a long one gives way first; the current page keeps its own floor (titlebar.css).
 */
function naturalWidth(trail: HTMLElement): number {
  const list = trail.querySelector<HTMLElement>('[data-vesta="breadcrumb-list"]');
  if (!list) return 0;
  const range = document.createRange();
  const floor = 6 * (parseFloat(getComputedStyle(list).fontSize) || 13);
  const items = Array.from(list.children) as HTMLElement[];
  let width = 0;
  for (const [index, item] of items.entries()) {
    const label = item.querySelector<HTMLElement>('[data-vesta="breadcrumb-label"]');
    if (!label) continue;
    range.selectNodeContents(label);
    // The item's own extra (separator, gaps) is whatever it shows besides the label.
    const extra = item.getBoundingClientRect().width - label.getBoundingClientRect().width;
    const full = range.getBoundingClientRect().width + extra;
    if (index < items.length - 1) item.style.minInlineSize = `${Math.ceil(Math.min(full, floor + extra))}px`;
    width += full;
  }
  const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
  return Math.ceil(width + gap * Math.max(0, items.length - 1));
}

/** macOS keeps its native traffic lights (overlay titlebar); other platforms draw their own. */
export function WindowControls() {
  const win = () => getCurrentWindow();
  return (
    <div data-vesta="window-controls">
      <IconButton
        variant="ghost"
        size="sm"
        label={t('nav.minimize')}
        tooltip={false}
        icon={<Icon name="icons/controls/minus" size={14} />}
        onClick={() => win().minimize()}
      />
      <IconButton
        variant="ghost"
        size="sm"
        label={t('nav.maximize')}
        tooltip={false}
        icon={
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="3.25" y="3.25" width="9.5" height="9.5" rx="1.5" />
          </svg>
        }
        onClick={() => win().toggleMaximize()}
      />
      <IconButton
        variant="ghost"
        size="sm"
        tone="danger"
        label={t('nav.close')}
        tooltip={false}
        icon={<Icon name="icons/actions/close" size={14} />}
        onClick={() => win().close()}
      />
    </div>
  );
}

/**
 * Compact titlebar: back (on sub-pages) and a breadcrumb of where you are. The sidebar stays
 * at every width (it narrows below 640px), so the titlebar never repeats its navigation: narrow
 * windows keep the breadcrumb and let it shorten. The end holds the activity status pill (growing leftward
 * into the free space), the launcher-update control and the notification bell.
 *
 * The whole bar drags the window: `deep` makes every descendant a drag region, and Tauri
 * itself exempts interactive elements (buttons, links, menu triggers). Children must not
 * carry a bare `data-tauri-drag-region`: that limits dragging to the element itself and
 * blocks it for everything inside.
 */
/**
 * The end side's reach is its items, not its cell: the cell spans the free column so the status
 * pill can widen, and the empty part of the pill's slot must not push the breadcrumb.
 */
function visibleExtent(end: HTMLElement, rtl: boolean, withPill = true): { left: number; right: number } {
  const cell = end.getBoundingClientRect();
  const items = [...end.children].map((child) =>
    child.matches('[data-vesta="status-pill-slot"]') ? (withPill ? child.querySelector('[data-vesta="status-pill"]') : null) : child,
  ).flatMap((item) => {
    const rect = item?.getBoundingClientRect();
    return rect && rect.width > 0 ? [rect] : [];
  });
  if (!items.length) return rtl ? { left: cell.left, right: cell.left } : { left: cell.right, right: cell.right };
  return rtl
    ? { left: cell.left, right: Math.max(...items.map((rect) => rect.right)) }
    : { left: Math.min(...items.map((rect) => rect.left)), right: cell.right };
}

export function Titlebar() {
  // The breadcrumb sits centred on the window while it fits there. When it would have to shorten
  // to stay centred, it takes all the room between the two sides instead, and it only shortens
  // once that runs out too. titlebar.tsx measures, titlebar.css places it by the two insets.
  let header: HTMLElement | undefined;
  let start: HTMLElement | undefined;
  let end: HTMLElement | undefined;
  let trail: HTMLElement | undefined;
  const measure = () => {
    if (!header || !start || !end) return;
    const frame = (header.closest('[data-vesta="shell"]') ?? document.documentElement).getBoundingClientRect();
    const left = start.getBoundingClientRect();
    const rtl = getComputedStyle(header).direction === 'rtl';
    const right = visibleExtent(end, rtl);
    const startReach = Math.ceil(Math.max(0, rtl ? frame.right - left.left : left.right - frame.left));
    const endReach = Math.ceil(Math.max(0, rtl ? right.right - frame.left : frame.right - right.left));
    const room = Math.max(startReach, endReach);
    const gap = parseFloat(getComputedStyle(header).getPropertyValue('--titlebar-gap')) || 12;
    const centred = frame.width - 2 * (room + gap);
    const trailWidth = trail ? naturalWidth(trail) : 0;
    const fits = trailWidth <= centred;
    header.style.setProperty('--titlebar-room-start', `${fits ? room : startReach}px`);
    header.style.setProperty('--titlebar-room-end', `${fits ? room : endReach}px`);
    // The breadcrumb wins: the activity bar gets what is left once the trail has its full width,
    // centred when the rest of the bar lets it be, so it compacts instead of squeezing the trail.
    const fixed = visibleExtent(end, rtl, false);
    const fixedReach = Math.ceil(Math.max(0, rtl ? fixed.right - frame.left : frame.right - fixed.left));
    const itemGap = parseFloat(getComputedStyle(end).columnGap) || 4;
    const centredRoom = (frame.width - trailWidth) / 2 - gap - fixedReach - itemGap;
    const sideRoom = frame.width - startReach - trailWidth - 2 * gap - fixedReach - itemGap;
    const pillRoom = startReach <= (frame.width - trailWidth) / 2 - gap ? centredRoom : sideRoom;
    header.style.setProperty('--titlebar-pill-room', `${Math.max(22, Math.floor(pillRoom))}px`);
  };
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
  onCleanup(() => observer?.disconnect());
  const watch = (element: HTMLElement) => observer?.observe(element);
  // The pill widens inside its slot without resizing the end cell, so watch it directly.
  onSettled(() => { const pill = end?.querySelector<HTMLElement>('[data-vesta="status-pill"]'); if (pill) watch(pill); });
  // Items coming and going on the end side (update, guest chip) change what the pill may have.
  onSettled(() => {
    if (!end || typeof MutationObserver === 'undefined') return;
    const items = new MutationObserver(() => requestAnimationFrame(measure));
    items.observe(end, { childList: true });
    return () => items.disconnect();
  });
  // A new place can need more room than the last one: measure once its crumbs are on screen.
  createEffect(() => location().trail.map((crumb) => crumb.label).join('|'), () => {
    const frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, { name: 'titlebarTrailRoom' });
  return (
    <header
      ref={(element) => { header = element; watch(element); }}
      data-vesta="titlebar"
      data-platform={platform}
      data-tauri-drag-region="deep"
    >
      <div ref={(element) => { start = element; watch(element); }} data-vesta="titlebar-start">
        <Show when={canGoBack() || location().back}>
          <IconButton
            variant="ghost"
            size="sm"
            label={t('common.back')}
            icon={<Icon name="icons/navigation/arrow-back" size={14} />}
            onClick={() => goBack(location().back?.to ?? '/library')}
          />
        </Show>
      </div>

      <div
        ref={(element) => { trail = element; }}
        data-vesta="titlebar-center"
        onClick={(event) => {
          // Breadcrumb links are plain hash links; route them through the same transition as the rail.
          const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#/"]');
          if (!link) return;
          event.preventDefault();
          transitionTo(link.getAttribute('href')!.slice(1), { morph: true });
        }}
      >
        <Breadcrumbs aria-label={t('nav.location')} class="titlebar-breadcrumb">
          <For each={location().trail} keyed={(crumb) => crumb.href ?? crumb.label}>
            {(crumb) => <BreadcrumbItem href={crumb().href}>{crumb().label}</BreadcrumbItem>}
          </For>
        </Breadcrumbs>
      </div>

      <div ref={(element) => { end = element; watch(element); }} data-vesta="titlebar-end">
        <StatusPill />
        <UpdateControl />
        <InboxControl />
        <GuestChip />
        <div data-vesta="titlebar-compact">
          <IconButton
            variant="ghost"
            size="sm"
            label={t('nav.create')}
            icon={<Icon name="icons/actions/add" size={14} />}
            onClick={() => transitionTo('/create')}
          />
          <AccountMenu placement="bottom-end" onManage={() => transitionTo('/settings/account')} />
        </div>
        <Show when={platform === 'windows' || platform === 'linux'}>
          <WindowControls />
        </Show>
      </div>
    </header>
  );
}
