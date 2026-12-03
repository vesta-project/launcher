import { Dialog as KobalteDialog } from '@kobalte/core/dialog';
import type { JSX } from '@solidjs/web';
import { children, createSignal, Show } from 'solid-js';
import { CloseGlyph } from '../../internal/icons';
import { IconButton } from '../button/button';
import { OverlayMount, useOverlayMount } from '../overlay/mount';
import type { TriggerRender } from '../overlay/types';
import '../overlay/overlay.css';
import './dialog.css';

export type DialogSize = 'sm' | 'md' | 'lg';

export interface DialogProps {
  /** Required: names the dialog for assistive technology. */
  title: JSX.Element;
  description?: JSX.Element;
  children?: JSX.Element;
  /** Actions, right-aligned. Put the primary action last. */
  footer?: JSX.Element;
  trigger?: TriggerRender;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Width step. Defaults to `md`. */
  size?: DialogSize;
  class?: string;
  /** Theme inputs for the portalled panel and its header/body. */
  style?: JSX.CSSProperties;
  /** Keep menus and other portalled controls in this dialog's modal focus scope. */
  localOverlays?: boolean;
  /** Show the header close button. Escape and the backdrop still close. Defaults to true. */
  closeButton?: boolean;
  /** Accessible name for the close button. Pass a localized string; defaults to "Close". */
  closeLabel?: string;
  /** Override where focus returns when a programmatic dialog closes. */
  onCloseAutoFocus?: (event: Event) => void;
  /**
   * False while work is in flight: Escape, the backdrop and the close button stop closing the
   * dialog, so it can't vanish mid-request. Footer buttons stay the way out. Defaults to true.
   */
  dismissible?: boolean;
}

export function Dialog(props: DialogProps) {
  const mount = useOverlayMount();
  const description = children(() => props.description);
  const footer = children(() => props.footer);
  const [content, setContent] = createSignal<HTMLElement | undefined>(undefined, { name: 'dialogOverlayMount' });
  const Body = () => (
    <Show when={props.children}>
      <div data-vesta="dialog-body">{props.children}</div>
    </Show>
  );

  return (
    <KobalteDialog open={props.open} defaultOpen={props.defaultOpen} onOpenChange={props.onOpenChange}>
      <Show when={props.trigger}>{(trigger) => <KobalteDialog.Trigger as={trigger()} />}</Show>
      <KobalteDialog.Portal mount={mount}>
        <KobalteDialog.Overlay data-vesta="dialog-backdrop" />
        <div data-vesta="dialog-positioner">
          <KobalteDialog.Content
            ref={setContent}
            onCloseAutoFocus={props.onCloseAutoFocus}
            onEscapeKeyDown={(event: KeyboardEvent) => { if (props.dismissible === false) event.preventDefault(); }}
            onInteractOutside={(event: Event) => { if (props.dismissible === false) event.preventDefault(); }}
            class={props.class} style={props.style} data-vesta="dialog" data-size={props.size ?? 'md'}>
            <header data-vesta="dialog-header">
              <KobalteDialog.Title data-vesta="dialog-title">{props.title}</KobalteDialog.Title>
              <Show when={props.closeButton !== false}>
                <KobalteDialog.CloseButton
                  as={(closeProps: Record<string, unknown>) => (
                    <IconButton
                      {...closeProps}
                      icon={<CloseGlyph />}
                      label={props.closeLabel ?? 'Close'}
                      variant="ghost"
                      size="sm"
                      tooltip={false}
                      disabled={props.dismissible === false}
                    />
                  )}
                />
              </Show>
            </header>
            <Show when={description()}>
              <KobalteDialog.Description data-vesta="dialog-description">{description()}</KobalteDialog.Description>
            </Show>
            <Show when={props.localOverlays} fallback={<Body />}>
              <Show when={content()} keyed>
                {(element) => <OverlayMount mount={element}><Body /></OverlayMount>}
              </Show>
            </Show>
            <Show when={footer()}>
              <footer data-vesta="dialog-footer">{footer()}</footer>
            </Show>
          </KobalteDialog.Content>
        </div>
      </KobalteDialog.Portal>
    </KobalteDialog>
  );
}
