// DEMO (VES-241): model / blockstate / item definition view: a 3D preview (model-preview/)
// over the JSON source. Parents and textures resolve from the pack, then the instance's client jar.
import { Show, createEffect, createSignal, onSettled } from 'solid-js';
import type { PackSession } from './api';
import { TextView } from './viewer';
import { useLoaded } from './use-loaded';
import { firstModelId, modelIdFromPath, resolveModel, texturePath, type ResolvedModel } from './model-preview/resolve';
import { createModelPreview } from './model-preview/renderer';

export function ModelView(props: { session: PackSession; path: string }) {
  let canvas!: HTMLCanvasElement;
  let stage!: HTMLDivElement;
  const [preview, setPreview] = createSignal<ReturnType<typeof createModelPreview>>();
  const resolved = useLoaded(
    () => props.path,
    async (path): Promise<ResolvedModel | undefined> => {
      // models/ files are models; blockstates/ and items/ point at one (first variant shown).
      const id = modelIdFromPath(path) ?? firstModelId(await props.session.json(path));
      return id ? resolveModel(id, (p) => props.session.assetJson(p)) : undefined;
    },
    'pack-model:resolved',
  );
  onSettled(() => {
    const view = createModelPreview(canvas);
    const resize = () => { const r = stage.getBoundingClientRect(); view.resize(r.width, r.height); };
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    resize();
    setPreview(view);
    return () => { observer.disconnect(); view.dispose(); };
  });
  createEffect(
    () => ({ view: preview(), model: resolved.value(), session: props.session }),
    ({ view, model, session }) => { if (view && model) void view.show(model, (id) => session.assetImage(texturePath(id))); },
  );
  const notes = () => {
    const m = resolved.value();
    if (!m) return resolved.error() ?? (resolved.loading() ? 'Resolving model…' : 'No model referenced here.');
    const textures = Object.entries(m.textures).map(([k, v]) => `#${k} = ${v}`).join(', ');
    const vanilla = props.session.pack.vanillaVersion ? `vanilla from ${props.session.pack.vanillaVersion} jar` : 'no client jar, vanilla parents show as missing';
    return [`${m.chain.join(' → ')}${m.generated ? ' → builtin/generated' : ''}${m.builtin ? ` → ${m.builtin} (drawn by game code, not shown)` : ''}`, textures, vanilla, ...m.problems].filter(Boolean).join('\n');
  };
  return (
    <div class="pv-detail">
      <div class="pv-model">
        <div class="pv-model-stage pv-checker" ref={stage}>
          <canvas ref={canvas} />
        </div>
        <pre class="pv-model-notes">{notes()}</pre>
      </div>
      <Show when={props.path}>
        <TextView session={props.session} path={props.path} size={0} />
      </Show>
    </div>
  );
}
