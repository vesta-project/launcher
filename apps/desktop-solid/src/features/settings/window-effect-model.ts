/** Pure window effect request model: no DOM, native API or settings dependency. */
export type Scheme = "light" | "dark";
/** What the native window should show: an effect name plus the scheme Mica/acrylic follow. */
export interface WindowEffectRequest {
  effect: string;
  scheme: Scheme;
}

/** Desired/applied identity. The scheme is part of it: a light/dark switch must reapply Mica. */
export const windowEffectKey = (request: WindowEffectRequest) => `${request.effect}:${request.scheme}`;

/**
 * How much of the frame tint stays over the window effect, from the app-wide strength (0 to 100).
 * Native Mica and Acrylic cannot be scaled, so strength thins or thickens the launcher's own frame
 * tint above them instead: 50 is the original look (1), 100 lets most of the effect through (0.3)
 * and 0 is nearly solid (1.9, capped at a full tint in CSS). Panels keep their own cover, so text
 * on them reads the same at every strength.
 */
export function windowEffectCover(strength: number): number {
  const value = Number.isFinite(strength) ? Math.min(100, Math.max(0, strength)) : 50;
  const cover = value <= 50 ? 1 + ((50 - value) / 50) * 0.9 : 1 - ((value - 50) / 50) * 0.7;
  return Math.round(cover * 1000) / 1000;
}

/** The effect actually requested: unsupported, or reduced transparency, falls back to solid. */
export function resolveWindowEffect(requested: string, supportedEffects: readonly string[], reducedTransparency: boolean): string {
  if (reducedTransparency) return "none";
  return supportedEffects.includes(requested) ? requested : "none";
}

/**
 * Serialized native application. Requests are coalesced: only the latest desired request is
 * applied after the in-flight call settles. Reveal a material after native application and
 * paint the solid canvas before removing a material.
 * On failure the root falls back to the solid "none" painting (native side clears the effect).
 */
export function createWindowEffectDrain(options: {
  apply: (request: WindowEffectRequest) => Promise<unknown>;
  publish: (effect: string) => void;
  waitForSolidPaint: () => Promise<void>;
  disposed: () => boolean;
}) {
  let desired: WindowEffectRequest = { effect: "none", scheme: "dark" };
  let appliedKey: string | undefined;
  let paintedEffect: string | undefined;
  let active = false;
  let current: Promise<void> = Promise.resolve();
  const publish = (effect: string) => {
    if (options.disposed() || paintedEffect === effect) return;
    paintedEffect = effect;
    options.publish(effect);
  };
  const drain = async () => {
    try {
      while (!options.disposed() && appliedKey !== windowEffectKey(desired)) {
        const request = desired;
        const key = windowEffectKey(request);
        try {
          if (request.effect === "none" && paintedEffect && paintedEffect !== "none") {
            publish("none");
            await options.waitForSolidPaint();
            if (options.disposed()) return;
          }
          await options.apply(request);
          publish(request.effect);
        } catch {
          // A failed request is not retried until something changes.
          publish("none");
        }
        appliedKey = key;
      }
    } finally {
      active = false;
    }
  };
  return {
    request(next: WindowEffectRequest): Promise<void> {
      desired = next;
      // The drain may finish synchronously (nothing to do), so track activity, not the promise.
      if (!active) {
        active = true;
        current = drain();
      }
      return current;
    },
  };
}
