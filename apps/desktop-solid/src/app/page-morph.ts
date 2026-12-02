/**
 * Page morphs: the geometry and the View Transition run behind transition.ts (which decides when
 * one plays) and the rules in page-morph.css (which own timing, curves and fades).
 *
 * Only the board and what is on it are captured. The shell, titlebar and rail stay live and take
 * clicks, so nothing of them is doubled and a see-through window never shows the desktop through.
 * Movement is transform only: the browser's own group animation (width and height) is replaced.
 */
import { flush } from 'solid-js';
import { ownViewTransition } from './view-transition';

/** open, close: a card and its page. settings-open, settings-close: the page header folds and unfolds. */
export type MorphKind = 'open' | 'close' | 'settings-open' | 'settings-close';

export interface Box { x: number; y: number; width: number; height: number }

export interface MorphImage {
  width: number;
  height: number;
  /** Where the vertical crop holds, 0 top to 1 bottom. */
  focus: number;
  /** Keep the picture at the box's width instead of growing it to cover the height. */
  fitWidth?: boolean;
}

const STEPS = 48;
/** The header art sits at 35% of its crop (page-header.css), a card's in the middle. */
const HEADER_FOCUS = 0.35;
const CARD_FOCUS = 0.5;

/**
 * A box that moves and resizes while its pictures keep their proportions, as transforms alone: the
 * clip box scales out of shape and each picture undoes it. Sampled, because the inverse of a
 * changing scale is not a straight line between two keyframes.
 */
export function boxFrames(first: Box, last: Box, images: MorphImage[]) {
  const box: { transform: string }[] = [];
  const pictures: { transform: string }[][] = images.map(() => []);
  for (let step = 0; step <= STEPS; step += 1) {
    const at = step / STEPS;
    const mix = (from: number, to: number) => from + (to - from) * at;
    const width = mix(first.width, last.width);
    const height = mix(first.height, last.height);
    const scaleX = width / last.width;
    const scaleY = height / last.height;
    box.push({ transform: `translate(${mix(first.x, last.x)}px, ${mix(first.y, last.y)}px) scale(${scaleX}, ${scaleY})` });
    for (const [index, image] of images.entries()) {
      const scale = image.fitWidth ? width / image.width : Math.max(width / image.width, height / image.height);
      const x = (width - image.width * scale) / 2;
      const y = (height - image.height * scale) * image.focus;
      pictures[index]!.push({ transform: `scale(${1 / scaleX}, ${1 / scaleY}) translate(${x}px, ${y}px) scale(${scale})` });
    }
  }
  return { box, pictures };
}

const boxOf = (element: Element): Box => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};

/** The sheet on screen: Create and Browse stay mounted, hidden, beside the page. */
const boardElement = () => [...document.querySelectorAll<HTMLElement>('[data-vesta="scene"] [data-vesta="board"]')]
  .find((element) => element.getClientRects().length > 0);

const byMorphId = (hook: string, id: string) =>
  [...document.querySelectorAll<HTMLElement>(`[data-vesta="scene"] [data-vesta="${hook}"]`)].filter((element) => element.dataset.morphId === id);

/** The card, only when all of it shows: a cut-off one would pop out over whatever hides the rest. */
const visibleCard = (id: string) => byMorphId('instance-card', id).find((card) => {
  const field = card.closest('[data-vesta="board"]')?.getBoundingClientRect();
  const { top, bottom, left, right, width, height } = card.getBoundingClientRect();
  return !!field && width > 0 && height > 0
    && top >= field.top - 1 && bottom <= field.bottom + 1 && left >= field.left - 1 && right <= field.right + 1;
});

type Parts = Map<string, { element: HTMLElement; box: Box }>;

/** Snapshot names for one side of a morph, or undefined when its lead is missing or cut off. */
function findParts(kind: MorphKind, id: string, side: 'old' | 'new'): Parts | undefined {
  const found: Parts = new Map();
  const add = (name: string, element: Element | null | undefined) => {
    // An element that takes no space (the icon in a very narrow window) has nothing to show.
    if (element instanceof HTMLElement && element.getClientRects().length) found.set(name, { element, box: boxOf(element) });
  };
  add('vesta-board', boardElement());
  if (side === 'old' ? kind === 'open' : kind === 'close') {
    const card = visibleCard(id);
    if (!card) return undefined;
    add('vesta-lead', card);
    // Named on their own, so the card's words never stretch with its art.
    for (const name of ['top', 'bottom', 'overlay']) add(`vesta-card-${name}`, card.querySelector(`[data-vesta="instance-card-${name}"]`));
  } else {
    const header = byMorphId('instance-header', id)[0];
    if (!header) return undefined;
    add('vesta-lead', header);
    const names = kind === 'open' || kind === 'close' ? ['main'] : ['icon', 'copy', 'actions'];
    for (const name of names) add(`vesta-header-${name}`, header.querySelector(`[data-vesta="instance-header-${name}"]`));
    header.querySelectorAll('[data-vesta="instance-notice"]').forEach((notice, index) => add(`vesta-header-notice-${index}`, notice));
    // Everything under the header: the tabs and their pane, or the settings.
    const body = header.parentElement?.lastElementChild;
    if (body !== header) add('vesta-body', body);
  }
  // Toasts stay over the page they were over.
  const toasts = document.querySelector('[data-vesta="toast-region"]');
  if (toasts?.querySelector('[data-vesta="toast"]')) add('vesta-toasts', toasts);
  return found;
}

/**
 * Transforms for the parts that move, in place of the browser's own group animations. Returns the
 * animations it added: they belong to the root, so they have to be cancelled with the morph.
 */
function animateParts(kind: MorphKind, first: Parts, last: Parts, corners: Corners | undefined): Animation[] {
  const root = document.documentElement;
  const groups = new Map<string, KeyframeEffect>();
  for (const animation of document.getAnimations()) {
    const effect = animation.effect as KeyframeEffect | null;
    const name = /^::view-transition-group\((.+)\)$/.exec(effect?.pseudoElement ?? '')?.[1];
    if (effect && name) groups.set(name, effect);
  }
  const field = boardElement();
  const rtl = !!field && getComputedStyle(field).direction === 'rtl';
  // Timing is whatever page-morph.css gave the group, so the motion tokens stay in the stylesheet.
  const retime = (name: string, frames: Keyframe[]) => {
    const effect = groups.get(name);
    const easing = effect?.getKeyframes()[0]?.easing;
    if (!effect || !easing) return undefined;
    effect.setKeyframes(frames);
    effect.updateTiming({ easing });
    return { duration: effect.getTiming().duration as number, easing, fill: 'both' as const };
  };
  const settings = kind === 'settings-open' || kind === 'settings-close';
  const from = first.get('vesta-lead')!.box;
  const to = last.get('vesta-lead')!.box;
  const image = (box: Box, card: boolean): MorphImage => ({ width: box.width, height: box.height, focus: card ? CARD_FOCUS : HEADER_FOCUS, fitWidth: settings });
  const { box, pictures } = boxFrames(from, to, [image(from, kind === 'open'), image(to, kind === 'close')]);
  const timing = retime('vesta-lead', box);
  if (!timing) return [];
  const added = [
    root.animate(pictures[0]!, { ...timing, pseudoElement: '::view-transition-old(vesta-lead)' }),
    root.animate(pictures[1]!, { ...timing, pseudoElement: '::view-transition-new(vesta-lead)' }),
  ];
  if (corners) added.push(...clipCorners(kind, from, to, corners));
  if (!settings) return added;
  for (const [name, { box: end }] of last) {
    const start = first.get(name)?.box;
    if (!start || !name.startsWith('vesta-header-')) continue;
    const icon = name === 'vesta-header-icon';
    // Words and buttons keep their own size and slide from the edge they are aligned to.
    const fromRight = name === 'vesta-header-actions' ? !rtl : rtl;
    const x = fromRight && !icon ? start.x + start.width - end.width : start.x;
    const y = icon ? start.y : start.y + (start.height - end.height) / 2;
    retime(name, [
      { transform: `translate(${x}px, ${y}px) scale(${icon ? start.width / end.width : 1})` },
      { transform: `translate(${end.x}px, ${end.y}px) scale(1)` },
    ]);
  }
  // The outgoing body travels with the header's edge instead of jumping to the new one.
  const shift = (first.get('vesta-body')?.box.y ?? 0) - (last.get('vesta-body')?.box.y ?? 0);
  if (shift && first.has('vesta-body') && last.has('vesta-body'))
    added.push(root.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { ...timing, pseudoElement: '::view-transition-old(vesta-body)' }));
  return added;
}

interface Corners { topLeft: number; topRight: number; bottomRight: number; bottomLeft: number }

/** The board's inner corners, which its children's snapshots are no longer clipped by. */
function boardCorners(): Corners | undefined {
  const field = boardElement();
  if (!field) return undefined;
  const style = getComputedStyle(field);
  const inner = (radius: string, border: string) => Math.max(0, parseFloat(radius) - parseFloat(border));
  return {
    topLeft: inner(style.borderTopLeftRadius, style.borderTopWidth),
    topRight: inner(style.borderTopRightRadius, style.borderTopWidth),
    bottomRight: inner(style.borderBottomRightRadius, style.borderBottomWidth),
    bottomLeft: inner(style.borderBottomLeftRadius, style.borderBottomWidth),
  };
}

/**
 * Those corners on the moving parts, held for the whole morph. The lead's are exact where it meets
 * the board (a card brings its own), so they undo the clip box's scale.
 */
function clipCorners(kind: MorphKind, from: Box, to: Box, { topLeft, topRight, bottomRight, bottomLeft }: Corners) {
  const scaleX = kind === 'close' ? from.width / to.width : 1;
  const scaleY = kind === 'close' ? from.height / to.height : 1;
  const hold = (name: string, style: PropertyIndexedKeyframes) =>
    document.documentElement.animate(style, { duration: 1, fill: 'both', pseudoElement: `::view-transition-group(${name})` });
  const radius = `${topLeft / scaleX}px ${topRight / scaleX}px 0 0 / ${topLeft / scaleY}px ${topRight / scaleY}px 0 0`;
  const clip = `inset(-100vmax 0 0 0 round 0 0 ${bottomRight}px ${bottomLeft}px)`;
  return [hold('vesta-lead', { borderRadius: [radius, radius] }), hold('vesta-body', { clipPath: [clip, clip] })];
}

export interface Morph {
  /** The route has changed; until then a newer navigation can still call it off. */
  committed: boolean;
  /** Ends it now: the live page shows as it is. */
  stop: () => void;
}

/**
 * Runs one morph. `update` changes the route and says whether it happened. Returns undefined, having
 * changed nothing, when a part it needs is missing or cut off: the caller then navigates plainly.
 */
export function startMorph(kind: MorphKind, id: string, update: () => boolean | Promise<boolean>, onEnd: () => void): Morph | undefined {
  const first = findParts(kind, id, 'old');
  if (!first) return undefined;
  const root = document.documentElement;
  // Read while the page is still clean: once it has changed, a read restyles the whole window.
  const corners = boardCorners();
  const named = new Map<HTMLElement, string>();
  const name = (parts: Parts) => {
    for (const [value, { element }] of parts) {
      if (!named.has(element)) named.set(element, element.style.viewTransitionName);
      element.style.viewTransitionName = value;
    }
  };
  const restore = () => { for (const [element, previous] of named) element.style.viewTransitionName = previous; };
  let transition: ViewTransition | undefined;
  let last: Parts | undefined;
  let added: Animation[] = [];
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    release();
    restore();
    for (const animation of added) animation.cancel();
    delete root.dataset.vestaPageMorph;
    onEnd();
  };
  const morph: Morph = { committed: false, stop: () => { end(); transition?.skipTransition(); } };
  const release = ownViewTransition(morph.stop);
  name(first);
  root.dataset.vestaPageMorph = kind;
  try {
    transition = document.startViewTransition(async () => {
      // Called off before the browser asked for the new page.
      if (ended) return;
      const changed = await update();
      if (ended) return;
      morph.committed = true;
      flush();
      last = changed ? findParts(kind, id, 'new') : undefined;
      // Nothing to land on (still loading, gone, or scrolled out of view): the page is simply there.
      if (!last) { morph.stop(); return; }
      // A part that stays mounted may not be one on this side.
      restore();
      name(last);
    });
  } catch {
    end();
    return undefined;
  }
  void transition.updateCallbackDone.catch(() => undefined);
  void transition.ready.then(() => { if (!ended && last) added = animateParts(kind, first, last, corners); }).catch(() => undefined);
  void transition.finished.catch(() => undefined).finally(end);
  return morph;
}
