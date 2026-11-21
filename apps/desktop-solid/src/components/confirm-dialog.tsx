import type { JSX } from '@solidjs/web';
import { Button, Dialog, type DialogSize } from '@vesta/ui';
import { t } from '../localization';

/**
 * The launcher's one confirmation shape: a question for a title, what happens as the
 * description, Cancel first and the action last. Destructive actions use the danger tone.
 * While `busy`, the dialog can't be dismissed and both buttons wait.
 */
export function ConfirmDialog(props: {
  open: boolean;
  title: JSX.Element;
  description?: JSX.Element;
  children?: JSX.Element;
  confirmLabel: JSX.Element;
  /** `danger` for anything that removes, overwrites or can't be undone. Defaults to `accent`. */
  tone?: 'danger' | 'accent';
  busy?: boolean;
  /** The action can't run yet (a required choice is missing). Cancel still works. */
  disabled?: boolean;
  cancelLabel?: JSX.Element;
  size?: DialogSize;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => { if (!open && !props.busy) props.onCancel(); }}
      dismissible={!props.busy}
      size={props.size ?? 'sm'}
      closeLabel={t('nav.close')}
      title={props.title}
      description={props.description}
      footer={<>
        <Button variant="ghost" disabled={props.busy} onClick={() => props.onCancel()}>{props.cancelLabel ?? t('common.cancel')}</Button>
        <Button tone={props.tone ?? 'accent'} disabled={props.busy || props.disabled} onClick={() => props.onConfirm()}>{props.confirmLabel}</Button>
      </>}
    >
      {props.children}
    </Dialog>
  );
}

/**
 * Leaving with unsaved edits. "Don't save" sits apart at the start so it isn't hit by
 * habit, then Keep editing and Save, the same in every editor. Medium width so the three
 * actions never crowd each other.
 */
export function UnsavedChangesDialog(props: {
  open: boolean;
  title: JSX.Element;
  description?: JSX.Element;
  children?: JSX.Element;
  saveLabel?: JSX.Element;
  /** Saving isn't possible right now (problems to fix, already saving). */
  saveDisabled?: boolean;
  size?: DialogSize;
  onDiscard: () => void;
  onKeepEditing: () => void;
  onSave: () => void;
}) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => { if (!open) props.onKeepEditing(); }}
      size={props.size ?? 'md'}
      closeLabel={t('nav.close')}
      title={props.title}
      description={props.description}
      footer={<>
        <Button data-dialog-start variant="ghost" tone="danger" onClick={() => props.onDiscard()}>{t('server-files.leave-discard')}</Button>
        <Button variant="ghost" onClick={() => props.onKeepEditing()}>{t('server-files.keep-editing')}</Button>
        <Button tone="accent" disabled={props.saveDisabled} onClick={() => props.onSave()}>{props.saveLabel ?? t('server-files.save')}</Button>
      </>}
    >
      {props.children}
    </Dialog>
  );
}
