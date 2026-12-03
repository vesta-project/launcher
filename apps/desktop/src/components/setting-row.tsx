import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';
import { Icon } from './icon';
import './setting-row.css';

/**
 * A titled group of settings rows. `actions` sit at the end of the title line. `open={false}`
 * folds the body away (the title line stays), for a group shown on request.
 */
export function SettingsSection(props: {
  title: string;
  description?: string;
  actions?: JSX.Element;
  open?: boolean;
  bodyId?: string;
  children: JSX.Element;
}) {
  return (
    <section data-vesta="settings-section" data-folded={props.open === false ? '' : undefined}>
      <header data-vesta="settings-section-header">
        <div data-vesta="settings-section-heading">
          <h2 data-vesta="settings-section-title">{props.title}</h2>
          <Show when={props.actions}>
            <div data-vesta="settings-section-actions">{props.actions}</div>
          </Show>
        </div>
        <Show when={props.description}>
          <p data-vesta="settings-section-description">{props.description}</p>
        </Show>
      </header>
      <Show when={props.open !== false}>
        <div id={props.bodyId} data-vesta="settings-section-body">{props.children}</div>
      </Show>
    </section>
  );
}

/** One setting: label and help on the left, the control on the right. */
export function SettingRow(props: { label: string; description?: string; tone?: 'warning'; children: JSX.Element }) {
  return (
    <div data-vesta="setting-row">
      <div data-vesta="setting-row-copy">
        <span data-vesta="setting-row-label">{props.label}</span>
        <Show when={props.description}>
          <span data-vesta="setting-row-description" data-tone={props.tone}>
            <Show when={props.tone}><Icon name="icons/controls/warning" size={14} /></Show>
            {props.description}
          </span>
        </Show>
      </div>
      <div data-vesta="setting-row-control">{props.children}</div>
    </div>
  );
}
