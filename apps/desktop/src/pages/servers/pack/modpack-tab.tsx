import { Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { EmptyState } from '../../../components/empty-state';
import type { ServerSnapshot } from '../../../features/servers/native';
import { t } from '../../../localization';
import { ModpackAreaContext, createModpackArea, useModpackArea } from './area';
import { PlayOnServerCard, offersClientPack } from './get-modpack';
import { PlayersSide } from './players-side';
import './modpack.css';

/**
 * Server → Modpack: what players get. Players see the pack to play with. Pack editors get
 * Resources → Players (see PlayersSide): nothing, the server's own modpack, or a custom pack
 * laid out like an instance. The server's own modpack link lives on Software.
 */
export function ModpackTab(props: { snapshot: ServerSnapshot; switcher?: JSX.Element }) {
  const area = createModpackArea(() => props.snapshot);
  return (
    <ModpackAreaContext value={area}>
      <div data-vesta="modpack">
        <Show when={area.gates().edit} fallback={<PlayerView />}>
          <PlayersSide switcher={props.switcher} />
        </Show>
      </div>
    </ModpackAreaContext>
  );
}

/** Without pack.edit the workspace is not readable: players only get the pack. */
function PlayerView() {
  const area = useModpackArea();
  return (
    <div data-vesta="modpack-scroll">
      <Show when={area.gates().download} fallback={<EmptyState variant="inline" icon="icons/content/modpack" title={t('server-pack.no-access')} />}>
        <Show when={offersClientPack(area.snapshot())} fallback={<EmptyState variant="inline" icon="icons/content/modpack" title={t('server-pack.play-none')} />}>
          <PlayOnServerCard snapshot={area.snapshot()} />
        </Show>
      </Show>
    </div>
  );
}
