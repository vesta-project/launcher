import { Checkbox } from '@vesta/ui';
import { For, Show } from 'solid-js';
import { Icon } from '../../../components/icon';
import { installWarning } from '../../../features/servers/modpack-area-model';
import { reviewNeedsWarningConsent, reviewWarnings, runtimeLabel } from '../../../features/servers/pack-install-review';
import { t } from '../../../localization';
import type { InstallReview } from './review-state';

/**
 * What a server install asks before it runs, once its plan is known: the software switch it
 * needs, an invalid pack, a fresh world, warnings and their consent, and a backup first.
 */
export function ReviewChecks(props: { review: InstallReview; /** The switch's from → to is already shown (update dialog). */ switchShown?: boolean }) {
  const review = () => props.review;
  return (
    <Show when={review().plan()}>
      {(plan) => (
        <>
          <Show when={review().refreshed()}><p data-vesta="server-callout" data-tone="warning" role="status">{t('server-hosting.plan-refreshed')}</p></Show>
          <Show when={review().switchTo()}>
            {(change) => (
              <div data-vesta="pack-review-switch" data-acknowledged={review().acknowledged() ? '' : undefined}>
                <Show when={!props.switchShown || !change().from}>
                  <p>
                    <Icon name="icons/controls/warning" size={14} />
                    <strong>{t('server-pack.review-switch', { target: runtimeLabel(change().to) })}</strong>
                    <Show when={change().from}>{(from) => <small>{t('server-pack.review-switch-current', { source: runtimeLabel(from()) })}</small>}</Show>
                  </p>
                </Show>
                <Show when={!plan().reviewConfirms}>
                  <Checkbox size="sm" checked={review().acknowledged()} disabled={review().busy()} onChange={review().acknowledgeSwitch} label={t('server-pack.review-switch-ack')} />
                </Show>
              </div>
            )}
          </Show>
          <Show when={!plan().valid}><p data-vesta="server-callout" data-tone="danger" role="alert">{t('server-pack.install-invalid')}</p></Show>
          <Show when={review().worldTooNew()}>
            <p data-vesta="server-callout" data-tone="warning" role="status">
              {t('server-pack.world-newer', { version: review().worldVersion() ?? '', minecraft: plan().minecraftVersion ?? '' })}
            </p>
          </Show>
          <Show when={review().canResetWorld() || review().resetWorld()}>
            <Checkbox size="sm" checked={!!review().resetWorld()} disabled={review().busy()} onChange={review().chooseResetWorld} label={t('server-pack.reset-world')} />
            <Show when={review().resetWorld()}><p data-vesta="server-muted">{t('server-pack.reset-world-description')}</p></Show>
          </Show>
          <Show when={reviewWarnings(plan()).length}>
            <details data-vesta="pack-review-notes">
              <summary>{t('server-pack.install-notes', { count: reviewWarnings(plan()).length })}</summary>
              <ul><For each={reviewWarnings(plan())}>{(warning) => <li>{installWarning(warning, t)}</li>}</For></ul>
            </details>
            <Show when={!review().switchTo() && reviewNeedsWarningConsent(plan())}>
              <Checkbox size="sm" checked={review().warningsAcknowledged()} disabled={review().busy()} onChange={review().setWarningsAcknowledged} label={t('server-pack.review-warnings-ack')} />
            </Show>
          </Show>
          <Show when={review().backupProfile()}>
            <Checkbox size="sm" checked={review().backupFirst()} disabled={review().busy()} onChange={review().setBackupFirst} label={t('server-pack.review-backup-first')} />
          </Show>
        </>
      )}
    </Show>
  );
}
