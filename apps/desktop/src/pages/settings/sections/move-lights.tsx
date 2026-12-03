import { Button, ColourPicker, Slider, toast } from '@vesta/ui';
import { Portal } from '@solidjs/web';
import { For, Show, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js';

import { setLeaveGuard } from '../../../app/router';
import { SettingRow } from '../../../components/setting-row';
import { setThemeDraft } from '../../../features/settings/author-themes';
import { LIGHT_SIZE, MAX_LIGHTS } from '../../../features/settings/theme-gradient';
import { addLight, backgroundOf, lightsOf, moveLight, paintLight, removeLight, resizeLight, useLights, withBackgroundOf } from '../../../features/settings/theme-paint';
import { lightColor } from '../../../features/settings/theme-palette';
import type { Scheme, ThemeRecipe } from '../../../features/settings/theme-roles';
import { t } from '../../../localization';
import './move-lights.css';

type Edit = (change: (recipe: ThemeRecipe) => ThemeRecipe, commit?: boolean) => void;
interface LightsProps {
  recipe: ThemeRecipe;
  scheme: Scheme;
  edit: Edit;
}

/** The lights of a custom theme: the way into Move lights, or out of a background of its own. */
export function LightsRow(props: LightsProps & { disabled: boolean }) {
  let row!: HTMLDivElement;
  let alive = true;
  const [moving, setMoving] = createSignal(false, { name: 'movingLights' });
  const undos: number[] = [];
  onCleanup(() => {
    alive = false;
    // Saving a paint also chooses the theme, so an Undo never outlives its page.
    for (const id of undos) toast.dismiss(id);
  });
  const ownBackground = () => !!backgroundOf(props.recipe, props.scheme)?.stops;
  const offerUndo = (title: string, previous: ThemeRecipe) => {
    undos.push(toast.show({
      title,
      duration: 8000,
      actions: [{ label: t('prefs.appearance.undo'), onClick: () => { if (alive) props.edit((recipe) => withBackgroundOf(recipe, previous)); } }],
    }));
  };
  const focusButton = () => requestAnimationFrame(() => { if (alive) row.querySelector('button')?.focus({ preventScroll: true }); });
  const swap = () => {
    const previous = untrack(() => props.recipe);
    props.edit(useLights);
    offerUndo(t('prefs.appearance.lights-swapped'), previous);
    focusButton();
  };
  return (
    <>
      <SettingRow label={t('prefs.appearance.lights')} description={ownBackground() ? t('prefs.appearance.lights-own-background') : undefined}>
        <div ref={row} data-vesta="appearance-knob">
          <Show
            when={ownBackground()}
            fallback={<Button size="sm" variant="outline" disabled={props.disabled} onClick={() => setMoving(true)}>{t('prefs.appearance.move-lights')}</Button>}
          >
            <Button size="sm" variant="outline" disabled={props.disabled} onClick={swap}>{t('prefs.appearance.use-lights')}</Button>
          </Show>
        </div>
      </SettingRow>
      <Show when={moving() && !ownBackground()}>
        <MoveLights
          recipe={props.recipe}
          scheme={props.scheme}
          edit={props.edit}
          onRemoved={(previous) => offerUndo(t('prefs.appearance.light-removed'), previous)}
          onDone={() => { setMoving(false); focusButton(); }}
        />
      </Show>
    </>
  );
}

/** What leads elsewhere while the lights are moved. The window's own buttons keep working. */
const elsewhere = [
  '[data-vesta="rail"]', '[data-vesta="titlebar-start"]', '[data-vesta="titlebar-center"]',
  '[data-vesta="titlebar-end"] > :not([data-vesta="window-controls"])',
].join();

const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The page steps aside and the real window background is the canvas. Every edit saves itself. */
function MoveLights(props: LightsProps & { onRemoved: (previous: ThemeRecipe) => void; onDone: () => void }) {
  let layer!: HTMLDivElement;
  const [picked, setPicked] = createSignal(0, { name: 'pickedLight' });
  const [picking, setPicking] = createSignal<number | undefined>(undefined, { name: 'pickingLight' });
  const [spoken, setSpoken] = createSignal('', { name: 'spokenLight' });
  const lights = createMemo(() => lightsOf(props.recipe, props.scheme), { name: 'movableLights' });
  const presets = () => [0, 45, 100, 150, 210, 265, 320].map((hue) => lightColor(hue, 100, props.scheme, 1));

  // One Undo step per drag, per run of keys and per colour.
  const history: ThemeRecipe[] = [];
  let before: ThemeRecipe | undefined;
  const change: Edit = (next, commit = true) => {
    before ??= untrack(() => props.recipe);
    props.edit(next, commit);
    if (!commit) return;
    history.push(before);
    before = undefined;
  };
  const finishGesture = () => { if (before) change((recipe) => recipe); };
  const dropGesture = () => {
    if (!before) return;
    before = undefined;
    setThemeDraft(undefined);
  };
  const undo = () => {
    const previous = before ? undefined : history.pop();
    if (previous) props.edit((recipe) => withBackgroundOf(recipe, previous));
  };

  const handles = () => [...layer.querySelectorAll<HTMLElement>('[data-vesta="move-light"] button')];
  const focusHandle = (index: number) => requestAnimationFrame(() => {
    const all = handles();
    (all[index] ?? all.at(-1) ?? layer.querySelector<HTMLElement>('[data-vesta="move-lights-bar"] button'))?.focus();
  });
  const add = () => {
    const index = untrack(lights).length;
    change(addLight);
    setPicked(index);
    focusHandle(index);
  };
  const remove = () => {
    const previous = untrack(() => props.recipe);
    const index = untrack(chosen);
    change((recipe) => removeLight(recipe, index));
    props.onRemoved(previous);
    setPicked(Math.max(0, index - 1));
    focusHandle(Math.max(0, index - 1));
  };
  /** The light the bar's Size and Remove work on. */
  const chosen = () => Math.min(picked(), lights().length - 1);
  const resize = (size: number, commit: boolean) => change((recipe) => resizeLight(recipe, untrack(chosen), size), commit);
  const position = (index: number) => {
    const light = lights()[index];
    return light ? t('prefs.appearance.light-position', { light: index + 1, x: Math.round(light.x), y: Math.round(light.y) }) : '';
  };

  onSettled(() => {
    const root = document.documentElement;
    root.dataset.vestaMoveLights = '';
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && untrack(picking) === undefined) {
        event.preventDefault();
        event.stopPropagation();
        dropGesture();
        props.onDone();
      } else if (event.key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey) && !event.shiftKey && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        undo();
      }
    };
    document.addEventListener('keydown', keys, true);
    // Only Done and Escape lead out: no link, shortcut or Back leaves half way.
    const stay = setLeaveGuard(() => false);
    const blocked = [...document.querySelectorAll<HTMLElement>(elsewhere)].filter((element) => !element.inert);
    for (const element of blocked) element.inert = true;
    focusHandle(0);
    return () => {
      stay();
      for (const element of blocked) element.inert = false;
      document.removeEventListener('keydown', keys, true);
      delete root.dataset.vestaMoveLights;
      dropGesture();
    };
  });

  return (
    <Portal>
      <div ref={layer} data-vesta="move-lights" role="group" aria-label={t('prefs.appearance.move-lights')}>
        <For each={lights()} keyed={false}>
          {(light, index) => {
            let keyed = false;
            let drag: AbortController | undefined;
            // The release that ends a drag is also a click on the handle. It opens nothing.
            let dragged = false;
            onCleanup(() => drag?.abort());
            const startDrag = (handle: HTMLElement, press: PointerEvent) => {
              const rect = handle.getBoundingClientRect();
              const dx = press.clientX - rect.left - rect.width / 2;
              const dy = press.clientY - rect.top - rect.height / 2;
              let moved = false;
              drag = new AbortController();
              const { signal } = drag;
              const move = (event: PointerEvent) => {
                if (event.pointerId !== press.pointerId) return;
                // Captured only once it moves, so a plain press is still a click on the handle.
                if (!moved) {
                  if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < 4) return;
                  moved = true;
                  handle.setPointerCapture(event.pointerId);
                  handle.dataset.dragging = '';
                  setPicking(undefined);
                }
                const x = ((event.clientX - dx) / window.innerWidth) * 100;
                const y = ((event.clientY - dy) / window.innerHeight) * 100;
                change((recipe) => moveLight(recipe, index, x, y), false);
              };
              const end = (event: PointerEvent) => {
                if (event.pointerId !== press.pointerId) return;
                drag?.abort();
                drag = undefined;
                delete handle.dataset.dragging;
                if (!moved) return;
                dragged = true;
                setTimeout(() => { dragged = false; });
                (event.type === 'pointerup' ? finishGesture : dropGesture)();
              };
              window.addEventListener('pointermove', move, { signal });
              window.addEventListener('pointerup', end, { signal });
              window.addEventListener('pointercancel', end, { signal });
            };
            // Events from the colour picker's popover reach here too. Only the handle itself moves.
            const own = (event: Event & { currentTarget: HTMLElement }) => event.currentTarget.contains(event.target as Node);
            return (
              <div
                data-vesta="move-light"
                data-picked={picked() === index ? '' : undefined}
                role="group"
                aria-label={position(index)}
                aria-description={t('prefs.appearance.light-keys')}
                style={{ '--light-x': `${light().x}%`, '--light-y': `${light().y}%`, '--light-color': light().color }}
                onFocusIn={() => setPicked(index)}
                onPointerDown={(event) => {
                  if (event.button !== 0 || drag || !own(event)) return;
                  event.currentTarget.querySelector('button')?.focus();
                  startDrag(event.currentTarget, event);
                }}
                onKeyDown={(event) => {
                  const step = arrows[event.key];
                  if (!step || !own(event)) return;
                  event.preventDefault();
                  const by = event.shiftKey ? 5 : 1;
                  const { x, y } = untrack(light);
                  keyed = true;
                  change((recipe) => moveLight(recipe, index, x + step[0] * by, y + step[1] * by), false);
                }}
                onKeyUp={(event) => {
                  if (!keyed || !arrows[event.key]) return;
                  keyed = false;
                  finishGesture();
                  setSpoken(untrack(() => position(index)));
                }}
                onFocusOut={() => {
                  if (!keyed) return;
                  keyed = false;
                  finishGesture();
                }}
              >
                <ColourPicker
                  label={t('prefs.appearance.light', { light: index + 1 })}
                  value={light().color}
                  presets={presets()}
                  open={picking() === index}
                  onOpenChange={(open) => { if (!open || !dragged) setPicking(open ? index : undefined); }}
                  onChange={(hex) => change((recipe) => paintLight(recipe, index, hex, untrack(() => props.scheme)), false)}
                  onCommit={(hex) => change((recipe) => paintLight(recipe, index, hex, untrack(() => props.scheme)))}
                  hexLabel={t('prefs.appearance.paint-hex')}
                  shadeLabel={t('prefs.appearance.paint-shade')}
                  hueLabel={t('prefs.appearance.paint-hue')}
                />
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M12 3v18M3 12h18M9.5 5.5 12 3l2.5 2.5M9.5 18.5 12 21l2.5-2.5M5.5 9.5 3 12l2.5 2.5M18.5 9.5 21 12l-2.5 2.5" />
                </svg>
              </div>
            );
          }}
        </For>
        <div data-vesta="move-lights-bar" role="toolbar" aria-label={t('prefs.appearance.lights')}>
          <Show when={lights().length > 0}>
            <label data-vesta="move-lights-size">
              <span aria-hidden="true">{t('prefs.appearance.light-size')}</span>
              <Slider
                showValue={false}
                size="sm"
                aria-label={t('prefs.appearance.light-size')}
                min={10}
                max={100}
                value={[lights()[chosen()]?.size ?? LIGHT_SIZE]}
                onChange={([size]) => resize(size!, false)}
                onChangeEnd={([size]) => resize(size!, true)}
              />
            </label>
          </Show>
          <Button size="sm" variant="ghost" disabled={lights().length >= MAX_LIGHTS} onClick={add}>{t('prefs.appearance.add-light')}</Button>
          <Button size="sm" variant="ghost" disabled={lights().length === 0} onClick={remove}>{t('prefs.appearance.remove-light')}</Button>
          <Button size="sm" onClick={() => { finishGesture(); props.onDone(); }}>{t('prefs.appearance.lights-done')}</Button>
        </div>
        <span data-vesta="move-lights-spoken" role="status">{spoken()}</span>
      </div>
    </Portal>
  );
}
