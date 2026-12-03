import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';
import { Icon } from './icon';
import './install-lock.css';

/**
 * Holds a page while a long job owns its target (a modpack install, a software change): the
 * page stays visible but greyed and unreachable, with one calm notice in the middle saying
 * what is running, how far it got, and where to follow it. Nothing underneath can be clicked,
 * focused or edited until the job ends, so nobody changes files an install is writing.
 *
 * Built for servers first; instance pages can adopt it the same way.
 */
export function InstallLock(props: {
  locked: boolean;
  title: string;
  text: string;
  icon?: string;
  /** Live progress (bar and stage), when the job reports it. */
  progress?: JSX.Element;
  /** Usually a single "View progress" button. */
  action?: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <div data-vesta="install-lock" data-locked={props.locked ? '' : undefined}>
      {/* inert keeps keyboard and screen readers out of the held page as well as the mouse. */}
      <div data-vesta="install-lock-content" inert={props.locked || undefined} aria-hidden={props.locked ? 'true' : undefined}>
        {props.children}
      </div>
      <Show when={props.locked}>
        <div data-vesta="install-lock-overlay">
          <section data-vesta="install-lock-card" role="status" aria-live="polite">
            <span data-vesta="install-lock-icon"><Icon name={props.icon ?? 'icons/content/modpack'} size={20} /></span>
            <h3>{props.title}</h3>
            <p>{props.text}</p>
            <Show when={props.progress}><div data-vesta="install-lock-progress">{props.progress}</div></Show>
            <Show when={props.action}><div data-vesta="install-lock-actions">{props.action}</div></Show>
          </section>
        </div>
      </Show>
    </div>
  );
}
