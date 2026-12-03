import type { JSX } from '@solidjs/web';
import { IconButton } from '@vesta/ui';
import { Icon } from './icon';
import './selection-bar.css';

/**
 * What a list's toolbar turns into while rows are selected: clear, how many, then the bulk
 * actions (destructive last). Resources, modpack content and server files all use it.
 */
export function SelectionBar(props: { label: string; clearLabel: string; onClear: () => void; children?: JSX.Element }) {
  return (
    <div data-vesta="selection-bar" role="toolbar" aria-label={props.label}>
      <IconButton size="sm" variant="ghost" label={props.clearLabel} icon={<Icon name="icons/actions/close" />} onClick={() => props.onClear()} />
      <strong data-vesta="selection-bar-count" aria-live="polite">{props.label}</strong>
      <span data-vesta="selection-bar-actions">{props.children}</span>
    </div>
  );
}
