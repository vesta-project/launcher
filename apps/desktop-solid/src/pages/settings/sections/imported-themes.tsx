import { Button, Dialog, TextField } from '@vesta/ui';
import { For, Show, createSignal, onCleanup } from 'solid-js';
import { useNativeDropZone } from '../../../features/file-drop/zone';
import {
  appearanceSnapshot, authorThemePreview, authorThemesAvailable, authorThemesError,
  exportTheme, importAuthorTheme, importDroppedThemes, remixCurrentTheme,
  removeAuthorTheme, renameAuthorTheme, selectTheme,
} from '../../../features/settings/author-themes';
import { authorModes, customThemes, DEFAULT_THEME_ID, type AuthorTheme } from '../../../features/settings/author-theme-model';
import { drainSettings, refreshConfig } from '../../../features/settings/config';
import { t } from '../../../localization';
import { Card } from '../parts';

export function ImportedThemes(props: { dropElement: () => HTMLElement | undefined }) {
  let picker!: HTMLInputElement;
  let disposed = false;
  const [busy, setBusy] = createSignal(false, { name: 'themeLibraryBusy' });
  const [error, setError] = createSignal<string | undefined>(undefined, { name: 'themeLibraryError' });
  const [status, setStatus] = createSignal<string | undefined>(undefined, { name: 'themeLibraryStatus' });
  const [renaming, setRenaming] = createSignal<AuthorTheme | undefined>(undefined, { name: 'themeRename' });
  const [name, setName] = createSignal('', { name: 'themeName' });
  const blocked = () => busy() || !!authorThemePreview() || !appearanceSnapshot();
  const selected = () => authorThemePreview()?.candidate.selected ?? appearanceSnapshot()?.selected;
  const entries = () => customThemes(appearanceSnapshot());
  const run = async (operation: () => Promise<unknown>, message?: () => string) => {
    if (busy()) return false;
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      await drainSettings();
      if (disposed) return false;
      await operation();
      if (!disposed && message) setStatus(message());
      return true;
    } catch (reason) {
      if (!disposed) setError(String(reason));
      return false;
    } finally {
      if (!disposed) setBusy(false);
    }
  };
  const apply = (id: string) => run(async () => {
    await selectTheme(id);
    await refreshConfig(true);
  });
  const saveName = async () => {
    const entry = renaming();
    const nextName = name().trim();
    if (!entry || !nextName) return;
    if (await run(() => renameAuthorTheme(entry.id, nextName))) setRenaming(undefined);
  };
  useNativeDropZone({
    element() { return props.dropElement(); },
    accept: 'files',
    extensions: ['.vestatheme', '.css'],
    disabled: blocked,
    hint: () => t('prefs.appearance.drop-theme'),
    drop: (paths) => void run(() => importDroppedThemes(paths), () => t('prefs.appearance.imported-success')),
  });
  onCleanup(() => { disposed = true; });

  return (
    <Card title={t('prefs.appearance.imported')}>
      <div data-vesta="prefs-imported-themes">
        <Show when={authorThemesAvailable} fallback={
          <p data-vesta="prefs-imported-note">{t('prefs.appearance.imported-desktop-only')}</p>
        }>
          <p data-vesta="prefs-imported-note">{t('prefs.appearance.imported-description')}</p>
          <div data-vesta="prefs-imported-actions">
            <input
              ref={(element) => { picker = element; }}
              type="file"
              accept=".css,.vestatheme,text/css,application/json"
              hidden
              aria-label={t('prefs.appearance.import-file')}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void run(() => importAuthorTheme(file), () => t('prefs.appearance.imported-success'));
              }}
            />
            <Button variant="outline" disabled={blocked()} onClick={() => picker.click()}>
              {t('prefs.appearance.import-file')}
            </Button>
            <Button variant="outline" disabled={blocked()} onClick={() => void run(async () => {
              await remixCurrentTheme();
              await refreshConfig(true);
            })}>
              {t('prefs.appearance.remix-theme')}
            </Button>
            <Button variant="outline" disabled={blocked()} onClick={() => void run(() => exportTheme(selected() ?? DEFAULT_THEME_ID))}>
              {t('prefs.appearance.export-current-theme')}
            </Button>
            <Show when={entries().some((entry) => entry.id === selected())}>
              <Button variant="outline" disabled={blocked()} onClick={() => void apply(DEFAULT_THEME_ID)}>
                {t('prefs.shortcuts.default-theme')}
              </Button>
            </Show>
          </div>
          <Show when={!entries().length}>
            <p data-vesta="prefs-imported-note">{t('prefs.appearance.imported-empty')}</p>
          </Show>
          <ul data-vesta="prefs-imported-list" aria-label={t('prefs.appearance.imported')} aria-busy={busy() ? 'true' : 'false'}>
            <For each={entries()} keyed={(entry) => entry.id}>
              {(entry) => {
                const active = () => selected() === entry().id;
                const modes = () => authorModes(entry());
                return (
                  <li data-vesta="prefs-imported-entry">
                    <div data-vesta="prefs-imported-name">
                      <strong>{entry().name}</strong>
                      <span>
                        {t(modes() === 'both' ? 'prefs.appearance.mode-both'
                          : modes() === 'light' ? 'prefs.appearance.mode-light' : 'prefs.appearance.mode-dark')}
                        <Show when={active()}>{', ' + t('prefs.appearance.imported-active')}</Show>
                      </span>
                    </div>
                    <div data-vesta="prefs-imported-actions">
                      <Button variant="outline" disabled={blocked()} aria-pressed={active() ? 'true' : 'false'} onClick={() => void apply(entry().id)}>
                        {t('prefs.appearance.try-theme')}
                      </Button>
                      <Show when={entry().source === 'remix'}>
                        <Button variant="ghost" disabled={blocked()} onClick={() => {
                          setName(entry().name);
                          setRenaming(entry());
                        }}>
                          {t('prefs.appearance.rename-theme')}
                        </Button>
                      </Show>
                      <Button variant="ghost" disabled={blocked()} onClick={() => { const id = entry().id; void run(() => exportTheme(id)); }}>
                        {t('prefs.appearance.export-theme')}
                      </Button>
                      <Button variant="ghost" tone="danger" disabled={blocked()} onClick={() => { const id = entry().id; void run(() => removeAuthorTheme(id)); }}>
                        {t('prefs.appearance.remove-theme')}
                      </Button>
                    </div>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
        <Show when={status()}>{(message) => <p role="status">{message()}</p>}</Show>
        <Show when={error() ?? authorThemesError() ?? appearanceSnapshot()?.warning}>
          {(message) => <p data-vesta="prefs-imported-error" role="alert">{message()}</p>}
        </Show>
      </div>
      <Dialog
        closeLabel={t('nav.close')}
        size="sm"
        title={t('prefs.appearance.rename-theme')}
        open={!!renaming()}
        onOpenChange={(open) => { if (!open) setRenaming(undefined); }}
        footer={<>
          <Button variant="ghost" onClick={() => setRenaming(undefined)}>{t('common.cancel')}</Button>
          <Button disabled={busy() || !name().trim()} onClick={() => void saveName()}>{t('prefs.appearance.save-theme-name')}</Button>
        </>}
      >
        <form onSubmit={(event) => { event.preventDefault(); void saveName(); }}>
          <TextField label={t('prefs.appearance.theme-name')} value={name()} onChange={setName} maxlength={128} />
        </form>
      </Dialog>
    </Card>
  );
}
