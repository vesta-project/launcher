import { Button } from '@vesta/ui';
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Icon } from '../../../components/icon';
import { formatNumber, t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { groupInstallDecisions, type InstallChangeKind } from '../../../features/servers/modpack-area-model';

const GROUP_LABEL: Record<InstallChangeKind, MessageId> = {
  added: 'server-pack.changes-added',
  updated: 'server-pack.changes-updated',
  removed: 'server-pack.changes-removed',
  kept: 'server-pack.changes-kept',
  skipped: 'server-pack.changes-skipped',
  other: 'server-pack.changes-other',
};
const GROUP_HELP: Partial<Record<InstallChangeKind, MessageId>> = {
  kept: 'server-pack.changes-kept-help',
  skipped: 'server-pack.changes-skipped-help',
};

/**
 * What a finished install did, grouped (added, updated, removed, kept, left out) with counts.
 * Each group folds; the long "left out" list starts folded. A left out file can be added
 * anyway, one by one or all at once.
 *
 * TODO(server): Vesta Server has no way to apply a left out file after the install (the plan
 * and its payloads are dropped once it is applied). `onAdd` stays unset until it does, and the
 * buttons explain that instead of acting. See the report for the API this needs.
 */
export function InstallChanges(props: { decisions: readonly string[]; onAdd?: (paths: string[]) => void; adding?: ReadonlySet<string> }) {
  const [open, setOpen] = createSignal(false, { name: 'install-changes:open' });
  const groups = createMemo(() => groupInstallDecisions(props.decisions), { name: 'install-changes:groups' });
  const adding = (path: string) => props.adding?.has(path) ?? false;
  return (
    <div data-vesta="pack-changes" data-open={open() ? '' : undefined}>
      <Button size="sm" variant="ghost" aria-expanded={open() ? 'true' : 'false'} iconEnd={<Icon name={open() ? 'icons/controls/chevron-up' : 'icons/controls/chevron-down'} />}
        onClick={() => { setOpen(!open()); }}>
        {t(open() ? 'server-pack.changes-hide' : 'server-pack.changes-show')}
      </Button>
      <Show when={open()}>
        <div data-vesta="pack-changes-groups">
          <For each={groups()}>
            {(group) => (
              <details data-vesta="pack-changes-group" data-kind={group.kind} open={group.kind !== 'skipped' && group.items.length <= 12}>
                <summary>
                  <Icon name="icons/controls/chevron-right" size={14} />
                  <span data-vesta="pack-changes-title">{t(GROUP_LABEL[group.kind])}</span>
                  <span data-vesta="pack-changes-count">{formatNumber(group.items.length)}</span>
                  <Show when={group.kind === 'skipped' && group.items.length > 1}>
                    <span data-vesta="pack-changes-spacer" />
                    <Button size="sm" variant="outline" disabled={!props.onAdd}
                      data-tip={props.onAdd ? undefined : t('server-pack.changes-add-unavailable')}
                      onClick={(event) => { event.preventDefault(); props.onAdd?.(group.items.map((item) => item.path)); }}>
                      {t('server-pack.changes-add-all')}
                    </Button>
                  </Show>
                </summary>
                <Show when={GROUP_HELP[group.kind]}>{(help) => <p data-vesta="pack-changes-help">{t(help())}</p>}</Show>
                <Show when={group.kind === 'skipped' && !props.onAdd}>
                  <p data-vesta="pack-changes-help" data-tone="muted">{t('server-pack.changes-add-unavailable')}</p>
                </Show>
                <ul>
                  <For each={group.items}>
                    {(item) => (
                      <li>
                        <span data-vesta="pack-changes-file">
                          <span data-vesta="pack-changes-name" data-tip={item.path}>{item.name}</span>
                          <Show when={item.folder}><span data-vesta="pack-changes-folder">{item.folder}</span></Show>
                        </span>
                        <Show when={group.kind === 'skipped'}>
                          <Button size="sm" variant="ghost" disabled={!props.onAdd || adding(item.path)}
                            data-tip={props.onAdd ? undefined : t('server-pack.changes-add-unavailable')}
                            onClick={() => props.onAdd?.([item.path])}>
                            {t('server-pack.changes-add')}
                          </Button>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </details>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
