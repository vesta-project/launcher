/**
 * The header shared by instance details and a server: art banner, icon, title, one meta row,
 * then the actions, then any notice strips.
 *
 * Actions always sit in the same three slots, in this order, whatever the state:
 *   [settings gear] [more menu] [primary]
 * The primary slot keeps a minimum width so Play, Stop, Start, Wake or Turn on swap in place
 * and nothing beside it moves. Anything rarer (turn off, restart) lives in the menu.
 */
import { IconButton, Menu } from '@vesta/ui';
import type { JSX } from '@solidjs/web';
import { Show, children as resolveChildren } from 'solid-js';
import { Icon } from './icon';
import './page-header.css';

export interface PageHeaderProps {
  /** Banner image behind the header. */
  art: string;
  /** The square icon beside the title. */
  icon: string;
  title: string;
  /** Inline facts under the title. */
  meta: JSX.Element;
  /** Tighter band, e.g. while the page shows its settings. */
  compact: boolean;
  settingsLabel: string;
  onOpenSettings: () => void;
  menuLabel: string;
  /** Menu items for the more menu. */
  menu: JSX.Element;
  /** The main action. Render one control (or a control with its split chevron). */
  primary: JSX.Element;
  /** Notice strips under the main row. */
  notices?: JSX.Element;
  /** Extra hooks on the root, e.g. `data-server-header`. */
  attributes?: Record<string, string | undefined>;
  /** Anything that belongs to the header but draws elsewhere (dialogs). */
  children?: JSX.Element;
}

export function PageHeader(props: PageHeaderProps) {
  const notices = resolveChildren(() => props.notices);
  return (
    <header
      data-vesta="instance-header"
      data-compact={props.compact ? '' : undefined}
      {...props.attributes}
      style={{ '--header-image': `url("${props.art}")` } as never}
    >
      <div data-vesta="instance-header-art" aria-hidden="true" />
      <div data-vesta="instance-header-main">
        <img data-vesta="instance-header-icon" src={props.icon} alt="" draggable="false" />
        <div data-vesta="instance-header-copy">
          <h1 data-vesta="instance-header-title">{props.title}</h1>
          <p data-vesta="instance-header-meta">{props.meta}</p>
        </div>
        <div data-vesta="instance-header-actions">
          <IconButton variant="ghost" label={props.settingsLabel} icon={<Icon name="icons/rail/settings" />} onClick={props.onOpenSettings} />
          <Menu
            placement="bottom-end"
            trigger={(menuProps) => (
              <IconButton {...menuProps} variant="ghost" label={props.menuLabel} tooltip={false} icon={<Icon name="icons/content/ellipsis-v" />} />
            )}
          >
            {props.menu}
          </Menu>
          <div data-vesta="page-header-primary">{props.primary}</div>
        </div>
      </div>
      <Show when={notices()}>{notices()}</Show>
      {props.children}
    </header>
  );
}
