import { Button, Select } from '@vesta/ui';
import { Show } from 'solid-js';
import { Notice } from '../../../components/notice';
import { forgetTrustedSites, trustedSites } from '../../../features/links/external-links';
import { setting, updateSetting } from '../../../features/settings/config';
import { normalizeMotionStyle, type MotionStyle } from '../../../features/settings/motion-model';
import { systemReducedMotion } from '../../../features/settings/reduced-motion';
import { SettingRow } from '../../../components/setting-row';
import {
  getSupportedLocales,
  languagePreference,
  setLocale,
  SYSTEM_LANGUAGE,
  t,
  type LocalePreference,
} from '../../../localization';
import { Card, ToggleRow } from '../parts';

const motionStyles: readonly MotionStyle[] = ['theme', 'classic', 'brisk', 'drift', 'spring'];

export function GeneralSettings() {
  const languages = () => [
    { value: SYSTEM_LANGUAGE, label: t('common.system-default') },
    ...getSupportedLocales().map((locale) => ({
      value: locale.code,
      label: locale.nativeName,
    })),
  ];
  return (
    <>
      <Card title={t('prefs.general.display')}>
        <SettingRow label={t('prefs.general.language')} description={t('prefs.general.language-description')}>
          <Select
            aria-label={t('prefs.general.language')}
            value={languagePreference()}
            options={languages()}
            onChange={(value) => {
              setLocale(value as LocalePreference);
              updateSetting('language', value);
            }}
          />
        </SettingRow>
        <Show when={systemReducedMotion()}>
          <Notice tone="warning" role="status">{t('prefs.general.system-reduced-motion')}</Notice>
        </Show>
        <ToggleRow
          label={t('prefs.general.reduced-motion')}
          description={t('prefs.general.reduced-motion-description')}
          checked={setting('reduced_motion')}
          onChange={(value) => updateSetting('reduced_motion', value)}
        />
        <SettingRow label={t('prefs.general.motion')} description={t('prefs.general.motion-description')}>
          <Select
            aria-label={t('prefs.general.motion')}
            value={setting('motion_style')}
            options={motionStyles.map((value) => ({ value, label: t(`prefs.general.motion-${value}`) }))}
            onChange={(value) => updateSetting('motion_style', normalizeMotionStyle(value))}
          />
        </SettingRow>
        <ToggleRow
          label={t('prefs.general.servers-in-rail')}
          description={t('prefs.general.servers-in-rail-description')}
          checked={setting('servers_in_rail')}
          onChange={(value) => updateSetting('servers_in_rail', value)}
        />
      </Card>

      <Card title={t('prefs.general.startup')}>
        <ToggleRow
          label={t('prefs.general.autostart')}
          description={t('prefs.general.autostart-description')}
          checked={setting('autostart_enabled')}
          onChange={(value) => updateSetting('autostart_enabled', value)}
        />
        <ToggleRow
          label={t('prefs.general.tray')}
          description={t('prefs.general.tray-description')}
          checked={setting('show_tray_icon')}
          onChange={(value) => updateSetting('show_tray_icon', value)}
        />
        <ToggleRow
          label={t('prefs.general.close-to-tray')}
          description={t('prefs.general.close-to-tray-description')}
          checked={setting('minimize_to_tray')}
          onChange={(value) => updateSetting('minimize_to_tray', value)}
        />
      </Card>

      <Card title={t('prefs.general.performance')}>
        <ToggleRow
          label={t('prefs.general.gpu')}
          description={t('prefs.general.gpu-description')}
          checked={setting('use_dedicated_gpu')}
          onChange={(value) => updateSetting('use_dedicated_gpu', value)}
        />
      </Card>

      <Card title={t('prefs.general.privacy')}>
        <ToggleRow
          label={t('prefs.general.telemetry')}
          description={t('prefs.general.telemetry-description')}
          checked={setting('telemetry_enabled')}
          onChange={(value) => updateSetting('telemetry_enabled', value)}
        />
        <ToggleRow
          label={t('prefs.general.discord')}
          description={t('prefs.general.discord-description')}
          checked={setting('discord_presence_enabled')}
          onChange={(value) => updateSetting('discord_presence_enabled', value)}
        />
        <ToggleRow
          label={t('prefs.general.servers-privacy')}
          description={t('prefs.general.servers-privacy-description')}
          checked={setting('servers_privacy_mode')}
          onChange={(value) => updateSetting('servers_privacy_mode', value)}
        />
        <SettingRow
          label={t('prefs.general.trusted-sites')}
          description={
            trustedSites().length
              ? t('prefs.general.trusted-sites-description', { value: trustedSites().join(', ') })
              : t('prefs.general.trusted-sites-none')
          }
        >
          <Button size="sm" variant="outline" disabled={!trustedSites().length} onClick={forgetTrustedSites}>
            {t('prefs.general.trusted-sites-forget')}
          </Button>
        </SettingRow>
      </Card>

      <Card title={t('prefs.general.advanced')}>
        <ToggleRow
          label={t('prefs.general.developer-mode')}
          description={t('prefs.general.developer-mode-description')}
          checked={setting('developer_mode')}
          onChange={(value) => updateSetting('developer_mode', value)}
        />
      </Card>
    </>
  );
}
