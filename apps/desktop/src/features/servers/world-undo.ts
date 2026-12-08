// A fresh world runs without asking; on Hosts that can switch worlds, the toast offers Undo,
// which makes the kept old world active again.
import { toast } from '@vesta/ui';
import { t } from '../../localization';
import { errorMessage } from './errors';
import { worldsNative } from './host-features';
import { newIntentId } from './model';
import type { ConnectionId } from './native';
import { invalidateServerResources } from './resources';
import { serverCommand, serverSnapshot } from './store';

export function offerWorldUndo(id: ConnectionId, previous: string, revision: string) {
  const known = serverSnapshot(id);
  const undo = async () => {
    try {
      await serverCommand((api) => api.worldSelect(id, previous, revision, newIntentId()));
      toast.show({ title: t('servers.world.switched-back', { name: previous }), tone: 'success' });
    } catch (reason) {
      toast.show({ title: t(errorMessage(reason)), tone: 'danger' });
    } finally {
      invalidateServerResources(id, ['world']);
    }
  };
  toast.show({
    title: t('servers.world.fresh-started'), tone: 'neutral',
    actions: known && worldsNative(known) ? [{ label: t('common.undo'), onClick: () => void undo() }] : undefined,
  });
}
