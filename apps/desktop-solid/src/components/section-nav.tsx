/**
 * Section navigation for pages with a section sidebar (instance details, a server and its
 * settings). One rule everywhere:
 * - Wide windows: the sections are a sidebar column beside the pane.
 * - Narrow windows: the sidebar goes and one chrome bar holds a switcher that names the
 *   current section. Every section is one tap away and nothing scrolls sideways.
 *
 * `useSectionSidebar` says which one applies; `SectionSwitcher` is the narrow bar.
 */
import { Select } from '@vesta/ui';
import type { JSX } from '@solidjs/web';
import { Show, createMemo, createSignal, onCleanup, children as resolveChildren, type Accessor } from 'solid-js';
import { isServer } from '@solidjs/web';
import { Icon } from './icon';
import './section-nav.css';

/** The width where a section sidebar fits beside a usable pane. */
export const sectionSidebarQuery = '(min-width: 960px)';

/** True while the window is wide enough for the section sidebar. */
export function useSectionSidebar(): Accessor<boolean> {
  if (isServer || typeof matchMedia === 'undefined') return () => true;
  const media = matchMedia(sectionSidebarQuery);
  const [wide, setWide] = createSignal(media.matches, { name: 'section-nav:sidebar' });
  const change = () => setWide(media.matches);
  media.addEventListener('change', change);
  onCleanup(() => media.removeEventListener('change', change));
  return wide;
}

export interface SectionOption {
  value: string;
  label: string;
  /** Icon path for `Icon`. */
  icon: string;
  /** A short second line in the list, e.g. "3 updates". */
  note?: string;
}

/**
 * The narrow section bar: optional leading control (Back), the switcher, then optional
 * trailing controls. The switcher keeps option identities stable so live updates don't
 * close or reset an open list.
 */
export function SectionSwitcher(props: {
  options: readonly SectionOption[];
  value: string;
  onChange: (value: string) => void;
  'aria-label': string;
  leading?: JSX.Element;
  trailing?: JSX.Element;
}) {
  const leading = resolveChildren(() => props.leading);
  const trailing = resolveChildren(() => props.trailing);
  const options = createMemo(
    () => props.options.map((option) => ({
      value: option.value,
      label: option.label,
      description: option.note,
      icon: () => <Icon name={option.icon} size={16} />,
    })),
    {
      name: 'section-nav:options',
      equals: (a, b) => a.length === b.length && a.every((option, index) =>
        option.value === b[index]!.value && option.label === b[index]!.label && option.description === b[index]!.description),
    },
  );
  return (
    <div data-vesta="section-switcher">
      <Show when={leading()}>{leading()}</Show>
      <Select
        size="sm"
        class="section-switcher-select"
        aria-label={props['aria-label']}
        value={props.value}
        onChange={props.onChange}
        options={options()}
      />
      <Show when={trailing()}>{trailing()}</Show>
    </div>
  );
}
