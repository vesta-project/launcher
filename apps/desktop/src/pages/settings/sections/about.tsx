import { getVersion } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';
import { Button, Dialog, IconButton, Progress } from '@vesta/ui';
import { For, Show, createSignal, onSettled } from 'solid-js';
import { openImport } from '../../../features/installation/import-request';
import { Icon } from '../../../components/icon';
import { openExternal } from '../../../features/links/external-links';
import { SettingRow } from '../../../components/setting-row';
import { resetOnboarding } from '../../../features/onboarding';
import { tour } from '../../../features/onboarding/tour';
import { resetConfig, setting, updateSetting } from '../../../features/settings/config';
import { checkForUpdates, downloadUpdate, restartToUpdate, updateStatus } from '../../../features/settings/updates';
import { t } from '../../../localization';
import { openChangelog } from '../../../features/changelog/dialog-state';
import { Card, ToggleRow } from '../parts';
import './about.css';

const links = [
  {
    label: 'prefs.about.github',
    host: 'github.com/vesta-project/launcher',
    url: 'https://github.com/vesta-project/launcher',
    icon: 'icons/content/code',
  },
  {
    label: 'prefs.about.discord',
    host: 'discord.gg/zuDNHNHk8E',
    url: 'https://discord.gg/zuDNHNHk8E',
    icon: 'branding/services/discord',
  },
  {
    label: 'prefs.about.license',
    host: 'gnu.org/licenses/gpl-3.0',
    url: 'https://www.gnu.org/licenses/gpl-3.0.html',
    icon: 'icons/content/file',
  },
];

const openLink = (url: string) => void openExternal(url);

function LauncherUpdate() {
  const [restarting, setRestarting] = createSignal(false);
  const status = () => updateStatus().state;
  const progress = () => updateStatus().progress;
  const statusText = () => {
    const { state, version, error } = updateStatus();
    const release = { version: version ?? '' };
    switch (state) {
      case 'idle': return '';
      case 'checking': return t('prefs.about.checking');
      case 'current': return t('prefs.about.up-to-date');
      case 'available': return error ? t('prefs.about.download-failed') : t('prefs.about.update-available', release);
      case 'downloading': return t('prefs.about.downloading', release);
      case 'ready':
        if (restarting()) return t('prefs.about.installing', release);
        return error ? t('prefs.about.install-failed') : t('prefs.about.update-ready', release);
      case 'error': return t('prefs.about.check-failed');
    }
  };
  const restart = async () => {
    setRestarting(true);
    try {
      await restartToUpdate();
    } catch {
      // The shared updater keeps the error and the downloaded release for retry.
    } finally {
      setRestarting(false);
    }
  };

  return (
    <div data-vesta="prefs-about-update">
      <Show when={status() !== 'idle'}>
        <div data-vesta="prefs-about-status" role="status" data-tip={updateStatus().error}>
          <strong>{statusText()}</strong>
        </div>
      </Show>
      <div data-vesta="prefs-about-actions">
        <Show when={status() === 'available'}>
          <Button tone="accent" icon={<Icon name="icons/actions/download" />} onClick={() => void downloadUpdate().catch(() => undefined)}>
            {t(updateStatus().error ? 'prefs.about.retry-download' : 'prefs.about.download-update')}
          </Button>
        </Show>
        <Show when={status() === 'downloading'}>
          <Progress
            size="sm"
            class="prefs-about-progress"
            aria-label={t('activity.update-downloading', { version: updateStatus().version ?? '' })}
            value={progress() === undefined ? undefined : Math.floor(progress()! * 100)}
          />
        </Show>
        <Show when={status() === 'ready'}>
          <Button tone="accent" icon={<Icon name="icons/actions/reload" />} disabled={restarting()} onClick={() => void restart()}>
            {t('prefs.about.restart-update')}
          </Button>
        </Show>
        <Show when={status() === 'idle'}>
          <Button variant="outline" icon={<Icon name="icons/actions/refresh" />} onClick={() => void checkForUpdates()}>
            {t('prefs.about.check-now')}
          </Button>
        </Show>
        <Show when={status() !== 'idle' && status() !== 'downloading' && status() !== 'ready'}>
          <IconButton
            variant="outline"
            label={t('prefs.about.check-now')}
            disabled={status() === 'checking'}
            icon={<Icon name="icons/actions/refresh" />}
            onClick={() => void checkForUpdates()}
          />
        </Show>
      </div>
    </div>
  );
}

export function AboutSettings() {
  const [version, setVersion] = createSignal('0.2.0-dev');
  const [resetting, setResetting] = createSignal(false);
  onSettled(() => {
    if (!isTauri()) return;
    void getVersion().then(setVersion);
    void checkForUpdates();
  });
  return (
    <>
      <section data-vesta="prefs-about">
        <div data-vesta="prefs-about-identity">
          <img src="/favicon.ico" alt="" width="40" height="40" draggable="false" />
          <div>
            <h3>Vesta Launcher</h3>
            <p>{t('prefs.about.installed-version', { version: version() })}</p>
          </div>
        </div>
        <LauncherUpdate />
      </section>

      <Card title={t('prefs.about.updates')}>
        <ToggleRow
          label={t('prefs.about.auto-update')}
          description={t('prefs.about.auto-update-description')}
          checked={setting('auto_update_enabled')}
          onChange={(value) => updateSetting('auto_update_enabled', value)}
        />
        <ToggleRow
          label={t('prefs.about.startup-check')}
          description={t('prefs.about.startup-check-description')}
          checked={setting('startup_check_updates')}
          onChange={(value) => updateSetting('startup_check_updates', value)}
        />
        <SettingRow label={t('prefs.about.changelog')} description={t('prefs.about.changelog-description')}>
          <Button
            variant="outline"
            icon={<Icon name="icons/content/history" />}
            onClick={openChangelog}
          >
            {t('prefs.about.view')}
          </Button>
        </SettingRow>
      </Card>

      <Card title={t('prefs.about.help')}>
        <SettingRow label={t('prefs.about.docs')} description={t('prefs.about.docs-description')}>
          <Button
            variant="outline"
            icon={<Icon name="icons/actions/external-link" />}
            disabled
            data-tip={t('prefs.coming-soon')}
          >
            {t('prefs.about.open')}
          </Button>
        </SettingRow>
        <SettingRow label={t('tour.replay')} description={t('tour.replay-description')}>
          <Button variant="outline" onClick={tour.replay}>{t('tour.replay-action')}</Button>
        </SettingRow>
        <SettingRow label={t('prefs.about.importer')} description={t('prefs.about.importer-description')}>
          <Button variant="outline" onClick={() => openImport('launchers')}>
            {t('prefs.about.open')}
          </Button>
        </SettingRow>
      </Card>

      <Card title={t('prefs.about.community')} description={t('prefs.about.licensed')}>
        <ul data-vesta="prefs-links">
          <For each={links}>
            {(link) => (
              <li>
                <button type="button" data-href={link.url} onClick={() => openLink(link.url)}>
                  <span data-vesta="prefs-link-tile">
                    <Icon name={link.icon} size={16} />
                  </span>
                  <span data-vesta="prefs-link-text">
                    <strong>{t(link.label as never)}</strong>
                    <small>{link.host}</small>
                  </span>
                  <Icon name="icons/actions/external-link" size={14} />
                </button>
              </li>
            )}
          </For>
        </ul>
      </Card>

      <Card title={t('prefs.about.reset')} danger>
        <SettingRow
          label={t('prefs.about.reset-onboarding')}
          description={t('prefs.about.reset-onboarding-description')}
        >
          <Button variant="outline" onClick={() => void resetOnboarding()}>
            {t('prefs.about.redo-setup')}
          </Button>
        </SettingRow>
        <SettingRow label={t('prefs.about.reset-settings')} description={t('prefs.about.reset-settings-description')}>
          <Button tone="danger" variant="outline" onClick={() => setResetting(true)}>
            {t('prefs.about.reset-action')}
          </Button>
        </SettingRow>
      </Card>

      <Dialog
        closeLabel={t('nav.close')}
        size="sm"
        open={resetting()}
        onOpenChange={setResetting}
        title={t('prefs.about.reset-title')}
        description={t('prefs.about.reset-description')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetting(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              tone="danger"
              onClick={() => {
                resetConfig();
                setResetting(false);
              }}
            >
              {t('prefs.about.reset-action')}
            </Button>
          </>
        }
      />
    </>
  );
}
