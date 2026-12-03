/**
 * Section navigation for pages with a section sidebar (instance details, a server and its
 * settings). One rule everywhere:
 * - Wide windows: the sections are a sidebar column beside the pane.
 * - Narrow windows: the sidebar goes and one chrome bar holds a row of section tabs. As many
 *   as fit are shown, the rest sit in a trailing "More" menu, and the current section is
 *   always in the row. Nothing scrolls sideways.
 *
 * `useSectionSidebar` says which one applies; `SectionTabs` is the narrow bar.
 */
import { Menu, MenuItem } from '@vesta/ui';
import type { JSX } from '@solidjs/web';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled, children as resolveChildren, type Accessor } from 'solid-js';
import { isServer } from '@solidjs/web';
import { Icon } from './icon';
import { t } from '../localization';
import { prioritySplit } from './section-nav-model';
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
  /** A short note beside the label, e.g. "3 updates". */
  note?: string;
}

const [fontEpoch, setFontEpoch] = createSignal(0, { name: 'section-nav:fonts' });
if (typeof document !== 'undefined' && document.fonts)
  document.fonts.addEventListener('loadingdone', () => setFontEpoch((count) => count + 1));

/**
 * The narrow section bar: optional leading control (Back), the section tabs, then optional
 * trailing controls. Sections are page navigation, so the row is a `nav` of buttons with
 * `aria-current`; arrow keys move between them and the More button.
 */
export function SectionTabs(props: {
  options: readonly SectionOption[];
  value: string;
  onChange: (value: string) => void;
  'aria-label': string;
  leading?: JSX.Element;
  trailing?: JSX.Element;
}) {
  const leading = resolveChildren(() => props.leading);
  const trailing = resolveChildren(() => props.trailing);
  let strip: HTMLElement | undefined;
  let measure: HTMLElement | undefined;
  const [width, setWidth] = createSignal(0, { name: 'section-nav:width' });
  // null until measured: everything shows (clipped) for the first frame.
  const [widths, setWidths] = createSignal<{ items: number[]; more: number; gap: number } | null>(null, { name: 'section-nav:widths' });
  const signature = createMemo(() => props.options.map((option) => `${option.value}\u0000${option.label}\u0000${option.note ?? ''}`).join('\u0001'), { name: 'section-nav:signature' });

  const readWidths = () => {
    if (!measure) return;
    const items = [...measure.querySelectorAll<HTMLElement>('[data-measure-item]')].map((element) => element.getBoundingClientRect().width);
    const more = measure.querySelector<HTMLElement>('[data-measure-more]')?.getBoundingClientRect().width ?? 0;
    const gap = Number.parseFloat(getComputedStyle(measure).columnGap) || 0;
    setWidths({ items, more, gap });
  };
  // Labels or fonts changed: measure again after the hidden copies render.
  createEffect(() => [signature(), fontEpoch()] as const, () => { queueMicrotask(readWidths); }, { name: 'section-nav:measure' });
  onSettled(() => {
    if (!strip) return;
    setWidth(strip.clientWidth);
    readWidths();
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setWidth(entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect.width);
    });
    observer.observe(strip);
    // A hidden window never reports resizes, so read the width on window resize too.
    const resize = () => { if (strip) setWidth(strip.clientWidth); };
    window.addEventListener('resize', resize);
    return () => { observer.disconnect(); window.removeEventListener('resize', resize); };
  });

  const current = () => props.options.findIndex((option) => option.value === props.value);
  const shown = createMemo(() => {
    const measured = widths();
    const available = width();
    if (!measured || measured.items.length !== props.options.length || available <= 0) return props.options.map(() => true);
    return prioritySplit(measured.items, measured.gap, measured.more, available, current());
  }, { name: 'section-nav:shown' });
  const visible = () => props.options.filter((_, index) => shown()[index]);
  const hidden = () => props.options.filter((_, index) => !shown()[index]);

  // Left and Right (and Home, End) move focus along the row, like a tab list.
  const moveFocus = (event: KeyboardEvent) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key) || !strip) return;
    const stops = [...strip.querySelectorAll<HTMLElement>('[data-section-stop]')];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? stops.length - 1
        : (at + (event.key === 'ArrowRight' ? 1 : -1) + stops.length) % stops.length;
    stops[next]?.focus();
  };

  return (
    <div data-vesta="section-tabs" data-tone="accent">
      <Show when={leading()}>{leading()}</Show>
      <nav data-vesta="section-tabs-strip" aria-label={props['aria-label']} ref={(element) => { strip = element; }} onKeyDown={moveFocus}>
        {/* Hidden copies of every tab and of More, measured to decide what fits. */}
        <div data-vesta="section-tabs-measure" aria-hidden="true" inert ref={(element) => { measure = element; }}>
          <For each={props.options}>{(option) => <span data-vesta="tab" data-measure-item><SectionLabel option={option} /></span>}</For>
          <span data-vesta="tab" data-measure-more><MoreLabel /></span>
        </div>
        <For each={visible()} keyed={(option) => option.value}>
          {(option) => (
            <button
              type="button"
              data-vesta="tab"
              data-section-stop
              data-selected={option().value === props.value ? '' : undefined}
              aria-current={option().value === props.value ? 'page' : undefined}
              onClick={() => { if (option().value !== props.value) props.onChange(option().value); }}
            >
              <SectionLabel option={option()} />
            </button>
          )}
        </For>
        <Show when={hidden().length > 0}>
          <Menu
            placement="bottom-end"
            trigger={(menuProps) => (
              <button {...menuProps} type="button" data-vesta="tab" data-section-stop data-section-more>
                <MoreLabel />
                {/* A note (updates waiting) on a folded section still shows, as a dot. */}
                <Show when={hidden().some((option) => option.note)}><span data-vesta="section-tabs-dot" aria-hidden="true" /></Show>
              </button>
            )}
          >
            <For each={hidden()} keyed={(option) => option.value}>
              {(option) => (
                <MenuItem icon={<Icon name={option().icon} />} textValue={option().label} onSelect={() => props.onChange(option().value)}>
                  {option().label}
                  <Show when={option().note}>{(note) => <span data-vesta="section-tabs-note">{note()}</span>}</Show>
                </MenuItem>
              )}
            </For>
          </Menu>
        </Show>
      </nav>
      <Show when={trailing()}>{trailing()}</Show>
    </div>
  );
}

function SectionLabel(props: { option: SectionOption }) {
  return (
    <>
      <span data-vesta="tab-label">{props.option.label}</span>
      <Show when={props.option.note}>{(note) => <span data-vesta="section-tabs-note">{note()}</span>}</Show>
    </>
  );
}

function MoreLabel() {
  return (
    <>
      <span data-vesta="tab-label">{t('nav.more-sections')}</span>
      <span data-vesta="tab-icon" aria-hidden="true"><Icon name="icons/controls/chevron-down" size={14} /></span>
    </>
  );
}
