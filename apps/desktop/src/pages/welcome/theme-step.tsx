import { Button, SegmentedControl } from '@vesta/ui';
import { setting, updateSetting } from '../../features/settings/config';
import { onboarding } from '../../features/onboarding';
import { t } from '../../localization';
import { ThemeShelf } from '../settings/sections/appearance';

/** Step 4: the same live theme tiles as Settings → Appearance, plus the colour mode. */
export function ThemeStep() {
  return (
    <div data-vesta="welcome-theme">
      <header data-vesta="welcome-head" data-split="">
        <div data-vesta="welcome-head-text">
          <h2 data-vesta="welcome-title">{t('welcome.theme-title')}</h2>
          <p data-vesta="welcome-lead">{t('welcome.theme-lead')}</p>
        </div>
        <SegmentedControl
          class="welcome-mode"
          aria-label={t('prefs.appearance.color-mode')}
          value={setting('theme')}
          onChange={(value) => updateSetting('theme', value as never)}
          options={[
            { value: 'system', label: t('prefs.appearance.mode-system') },
            { value: 'light', label: t('prefs.appearance.mode-light') },
            { value: 'dark', label: t('prefs.appearance.mode-dark') },
          ]}
        />
      </header>

      <div data-vesta="welcome-theme-grid">
        <ThemeShelf builtInOnly />
      </div>

      <footer data-vesta="welcome-foot">
        <Button variant="ghost" onClick={() => void onboarding.back()}>
          {t('common.back')}
        </Button>
        <span data-vesta="welcome-foot-spacer" />
        <Button tone="accent" onClick={() => void onboarding.next()}>
          {t('welcome.continue')}
        </Button>
      </footer>
    </div>
  );
}
