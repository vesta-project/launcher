// "On and off" in a server's settings: whether it's on, and the switch for people allowed to
// use it. Off stops a running game and keeps everything else.
import { Badge, Button } from '@vesta/ui';
import { Show } from 'solid-js';
import { Icon } from '../../components/icon';
import { SettingRow } from '../../components/setting-row';
import { t } from '../../localization';
import { turnOffLabel, usePower } from '../../features/servers/power';
import type { ServerSnapshot } from '../../features/servers/native';
import { SettingsPanel } from './settings-parts';

export function PowerPanel(props: { snapshot: ServerSnapshot }) {
  const power = usePower(() => props.snapshot);
  return (
    <Show when={power.supported() && power.state.value()}>
      <SettingsPanel title={t('servers.power.title')} name="power">
        <div data-vesta="settings-panel-body">
          <SettingRow label={props.snapshot.connection.name}
            description={power.canManage() ? t(power.off() ? 'servers.power.off-help' : 'servers.power.on-help') : t('servers.power.not-allowed')}>
            <Badge size="sm" variant="soft" tone={power.off() ? 'neutral' : 'success'}>{t(power.off() ? 'servers.power.off' : 'servers.power.on')}</Badge>
            <Show when={power.canManage()}>
              <Show when={power.off()} fallback={
                <Button size="sm" variant="outline" icon={<Icon name="icons/actions/power" />} disabled={!!power.busy()} onClick={power.turnOff}>
                  {t(power.busy() === 'off' ? 'servers.power.turning-off' : turnOffLabel(props.snapshot))}
                </Button>
              }>
                <Button size="sm" tone="accent" icon={<Icon name="icons/actions/power" />} disabled={!!power.busy()} onClick={() => void power.turnOn()}>
                  {t(power.busy() === 'on' ? 'servers.power.turning-on' : 'servers.power.turn-on')}
                </Button>
              </Show>
            </Show>
          </SettingRow>
        </div>
      </SettingsPanel>
    </Show>
  );
}
