let stopActive: (() => void) | undefined;

/** Finish the previous capture before this one sets its snapshot names. */
export function ownViewTransition(stop: () => void) {
  stopActive?.();
  stopActive = stop;
  return () => { if (stopActive === stop) stopActive = undefined; };
}
