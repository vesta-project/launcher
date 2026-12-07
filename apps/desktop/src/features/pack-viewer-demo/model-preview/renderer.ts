// DEMO (VES-241): renders resolved models with three.js and orbit controls. No launcher
// imports, so it can move to a shared component later. Blockstate parts are rotated (x, y)
// about the block centre; uvlock keeps textures world-aligned (see uvLocked). Approximations: no ambient occlusion, one fixed
// tint colour, `shade: false` ignored, animated textures show their first frame, and
// `builtin/generated` items are flat sprites (not extruded).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { faceTexture, type DisplayContext, type DisplayTransform, type ModelElement, type ModelFace, type ResolvedModel } from './resolve';

export type TextureLoader = (resourceId: string) => Promise<HTMLImageElement | undefined>;
/** One model placed by a blockstate: rotated about the block centre, x then y, in 90° steps. */
export interface ModelPart { model: ResolvedModel; x?: number; y?: number; uvlock?: boolean }
type FaceName = keyof ModelElement['faces'];
type V3 = [number, number, number];

/** Face corners as seen from outside: top-left, top-right, bottom-right, bottom-left. */
function corners(face: FaceName, [x1, y1, z1]: V3, [x2, y2, z2]: V3): V3[] {
  switch (face) {
    case 'north': return [[x2, y2, z1], [x1, y2, z1], [x1, y1, z1], [x2, y1, z1]];
    case 'south': return [[x1, y2, z2], [x2, y2, z2], [x2, y1, z2], [x1, y1, z2]];
    case 'west': return [[x1, y2, z1], [x1, y2, z2], [x1, y1, z2], [x1, y1, z1]];
    case 'east': return [[x2, y2, z2], [x2, y2, z1], [x2, y1, z1], [x2, y1, z2]];
    case 'up': return [[x1, y2, z1], [x2, y2, z1], [x2, y2, z2], [x1, y2, z2]];
    case 'down': return [[x1, y1, z2], [x2, y1, z2], [x2, y1, z1], [x1, y1, z1]];
  }
}

/** Vanilla's default UVs when a face omits `uv`. */
function defaultUv(face: FaceName, [x1, y1, z1]: V3, [x2, y2, z2]: V3): [number, number, number, number] {
  switch (face) {
    case 'north': return [16 - x2, 16 - y2, 16 - x1, 16 - y1];
    case 'south': return [x1, 16 - y2, x2, 16 - y1];
    case 'west': return [z1, 16 - y2, z2, 16 - y1];
    case 'east': return [16 - z2, 16 - y2, 16 - z1, 16 - y1];
    case 'up': return [x1, z1, x2, z2];
    case 'down': return [x1, 16 - z2, x2, 16 - z1];
  }
}

const faceNormals: Record<FaceName, V3> = { north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0] };

/** Blockstate rotation as the game applies it: rotateYXZ(-y, -x, 0) about the block centre. */
function blockRotation(x: number, y: number) {
  return new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((-x * Math.PI) / 180, (-y * Math.PI) / 180, 0, 'YXZ'));
}

/**
 * uvlock: the game keeps the texture fixed to the world while the element turns. For a box
 * element turned in 90° steps, that is the same as authoring the turned box directly: every
 * face lands on a world direction and takes that direction's default UVs. Matches vanilla
 * whenever a face's UV is its default (true for stairs, walls, fences and most vanilla
 * models); faces with hand-picked UVs lose their offset.
 */
function uvLocked(element: ModelElement, x: number, y: number): { face: FaceName; source: ModelFace; from: V3; to: V3 }[] {
  const m = blockRotation(x, y);
  const turn = (p: V3): V3 => { const v = new THREE.Vector3(p[0] - 8, p[1] - 8, p[2] - 8).applyMatrix4(m); return [v.x + 8, v.y + 8, v.z + 8].map((n) => Math.round(n * 1e4) / 1e4) as V3; };
  const a = turn(element.from), b = turn(element.to);
  const from: V3 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
  const to: V3 = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
  const out: { face: FaceName; source: ModelFace; from: V3; to: V3 }[] = [];
  for (const [name, source] of Object.entries(element.faces) as [FaceName, ModelFace][]) {
    if (!source) continue;
    const n = new THREE.Vector3(...faceNormals[name]).applyMatrix4(m);
    const face = (Object.keys(faceNormals) as FaceName[]).find((k) => faceNormals[k].every((c, i) => Math.round([n.x, n.y, n.z][i]) === c))!;
    out.push({ face, source, from, to });
  }
  return out;
}

function rotatePoint(p: V3, rotation: NonNullable<ModelElement['rotation']>): V3 {
  const rad = (rotation.angle * Math.PI) / 180;
  const [ox, oy, oz] = rotation.origin;
  let [x, y, z] = [p[0] - ox, p[1] - oy, p[2] - oz];
  const scale = rotation.rescale ? 1 / Math.cos(rad) : 1;
  const c = Math.cos(rad), s = Math.sin(rad);
  if (rotation.axis === 'x') [y, z] = [(y * c - z * s) * scale, (y * s + z * c) * scale];
  else if (rotation.axis === 'y') [x, z] = [(x * c + z * s) * scale, (-x * s + z * c) * scale];
  else [x, y] = [(x * c - y * s) * scale, (x * s + y * c) * scale];
  return [x + ox, y + oy, z + oz];
}

function missingTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 3 ? '#000' : '#f800f8'; ctx.fillRect((i % 2) * 8, Math.floor(i / 2) * 8, 8, 8); }
  return canvas;
}

/** First animation frame (square, from the top) so tall animated strips map correctly. */
function firstFrame(image: HTMLImageElement): HTMLCanvasElement | HTMLImageElement {
  if (image.height <= image.width) return image;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = image.width;
  canvas.getContext('2d')!.drawImage(image, 0, 0, image.width, image.width, 0, 0, image.width, image.width);
  return canvas;
}

/**
 * One WebGL renderer for every preview in the window: a WebGL context (and its buffers) per
 * preview costs far more than drawing each frame into the shared one and copying it out. It is
 * released a moment after the last preview goes, so swapping models doesn't rebuild it.
 */
let shared: { renderer: THREE.WebGLRenderer; users: number; timer?: ReturnType<typeof setTimeout> } | undefined;
function acquireRenderer() {
  shared ??= { renderer: new THREE.WebGLRenderer({ antialias: true, alpha: true }), users: 0 };
  clearTimeout(shared.timer);
  shared.users++;
  return shared.renderer;
}
function releaseRenderer() {
  const current = shared;
  if (!current || --current.users > 0) return;
  current.timer = setTimeout(() => {
    if (shared !== current || current.users > 0) return;
    shared = undefined;
    current.renderer.dispose();
    // Hands the WebGL context back now; dispose alone leaves it to garbage collection.
    current.renderer.forceContextLoss();
  }, 2000);
}
/** Live WebGL contexts and previews, for the memory notes. */
export const previewStats = () => ({ contexts: shared ? 1 : 0, previews: shared?.users ?? 0 });

/** Frees a subtree's geometries, materials and their textures. */
function disposeTree(object: THREE.Object3D) {
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh && !(o as THREE.LineSegments).isLineSegments) return;
    mesh.geometry.dispose();
    for (const material of ([] as THREE.Material[]).concat(mesh.material)) {
      (material as THREE.MeshLambertMaterial).map?.dispose();
      material.dispose();
    }
  });
}

/** A 3D preview drawn into `canvas` (a plain 2D canvas) through the shared renderer. */
export function createModelPreview(canvas: HTMLCanvasElement) {
  const renderer = acquireRenderer();
  const output = canvas.getContext('2d')!;
  let size = { width: 0, height: 0, ratio: 1 };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 500);
  camera.position.set(30, 26, 30);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0, 0);
  controls.enableDamping = false;
  scene.add(new THREE.AmbientLight(0xffffff, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(0.4, 1, 0.7);
  scene.add(sun);
  // xf holds a display transform (gui, ground, ...); root centres the 16px model space on it.
  const xf = new THREE.Group();
  scene.add(xf);
  const root = new THREE.Group();
  root.position.set(-8, -8, -8);
  xf.add(root);
  // The untransformed 16px model space, drawn while a display context is shown.
  const cube = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(16, 16, 16)), new THREE.LineBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.45 }));
  cube.visible = false;
  scene.add(cube);
  let context: DisplayContext | undefined;
  let lastParts: ModelPart[] = [];
  /** Approximate cameras: what each context is usually seen from. */
  const cameras: Record<DisplayContext, [number, number, number]> = {
    gui: [0, 0, 64], fixed: [0, 0, 64], ground: [34, 30, 34], head: [12, 8, 60],
    thirdperson_righthand: [60, 12, 10], thirdperson_lefthand: [-60, 12, 10],
    firstperson_righthand: [-14, 10, 44], firstperson_lefthand: [14, 10, 44],
  };
  const defaultCamera = () => (lastParts.length && lastParts.every((p) => p.model.generated) ? [4, 3, 40] : [30, 26, 30]) as [number, number, number];
  let disposed = false;
  const render = () => {
    const { width, height, ratio } = size;
    if (disposed || !width || !height) return;
    const pixels = [Math.round(width * ratio), Math.round(height * ratio)];
    if (renderer.domElement.width !== pixels[0] || renderer.domElement.height !== pixels[1]) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
    }
    renderer.render(scene, camera);
    output.clearRect(0, 0, canvas.width, canvas.height);
    output.drawImage(renderer.domElement, 0, 0);
  };
  controls.addEventListener('change', render);
  let generation = 0;

  /** Renders one model, or several blockstate parts (a variant or every matching multipart case). */
  async function show(input: ResolvedModel | ModelPart[], loadTexture: TextureLoader) {
    const parts = Array.isArray(input) ? input : [{ model: input }];
    const mine = ++generation;
    const cache = new Map<string, Promise<THREE.Texture>>();
    const texture = (id: string | undefined) => {
      const key = id ?? '';
      let pending = cache.get(key);
      if (!pending) {
        pending = (id ? loadTexture(id).catch(() => undefined) : Promise.resolve(undefined)).then((image) => {
          const tex = new THREE.CanvasTexture(image ? firstFrame(image) : missingTexture());
          tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter;
          tex.colorSpace = THREE.SRGBColorSpace;
          return tex;
        });
        cache.set(key, pending);
      }
      return pending;
    };
    const groups: THREE.Group[] = [];
    /** Builds one face; resolves once its texture has loaded and it is attached to `target`. */
    const addQuad = async (target: THREE.Group, points: V3[], uv: [number, number, number, number], face: ModelFace, textureId: string | undefined, doubleSided = false) => {
      // Rotating face UVs rotates which corner gets which texture corner.
      const uvCorners: [number, number][] = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
      const turn = ((face.rotation ?? 0) / 90) % 4;
      const order = [0, 1, 2, 3].map((i) => uvCorners[(i + 4 - turn) % 4]);
      const geometry = new THREE.BufferGeometry();
      const [tl, tr, br, bl] = points;
      geometry.setAttribute('position', new THREE.Float32BufferAttribute([...tl, ...bl, ...br, ...tl, ...br, ...tr], 3));
      const t = (c: [number, number]) => [c[0] / 16, 1 - c[1] / 16];
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute([...t(order[0]), ...t(order[3]), ...t(order[2]), ...t(order[0]), ...t(order[2]), ...t(order[1])], 2));
      geometry.computeVertexNormals();
      const material = new THREE.MeshLambertMaterial({
        map: await texture(textureId), transparent: true, alphaTest: 0.05,
        side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        // Grass/foliage tint stands in for biome colours.
        color: face.tintindex !== undefined && face.tintindex >= 0 ? 0x91bd59 : 0xffffff,
      });
      target.add(new THREE.Mesh(geometry, material));
    };
    const jobs: Promise<void>[] = [];
    for (const { model, x = 0, y = 0, uvlock } of parts) {
      const pivot = new THREE.Group();
      pivot.position.set(8, 8, 8);
      pivot.rotation.set((-x * Math.PI) / 180, (-y * Math.PI) / 180, 0, 'YXZ');
      const inner = new THREE.Group();
      inner.position.set(-8, -8, -8);
      pivot.add(inner);
      groups.push(pivot);
      if (model.generated) {
        // Flat sprite for builtin/generated items: every layerN stacked on one plane.
        for (let i = 0; model.textures[`layer${i}`]; i++) {
          const z = 8 + i * 0.01;
          jobs.push(addQuad(inner, [[0, 16, z], [16, 16, z], [16, 0, z], [0, 0, z]], [0, 0, 16, 16], { texture: `#layer${i}` }, model.textures[`layer${i}`], true));
        }
      }
      // uvlocked faces are built already turned, so they go in an unrotated group.
      const locked = new THREE.Group();
      groups.push(locked);
      for (const element of model.elements) {
        if (uvlock && (x || y) && !element.rotation?.angle) {
          for (const { face, source, from, to } of uvLocked(element, x, y)) {
            jobs.push(addQuad(locked, corners(face, from, to), defaultUv(face, from, to), source, faceTexture(model, source.texture)));
          }
          continue;
        }
        for (const [name, face] of Object.entries(element.faces) as [FaceName, ModelFace][]) {
          if (!face) continue;
          let points = corners(name, element.from, element.to);
          if (element.rotation?.angle) points = points.map((p) => rotatePoint(p, element.rotation!));
          jobs.push(addQuad(inner, points, face.uv ?? defaultUv(name, element.from, element.to), face, faceTexture(model, face.texture)));
        }
      }
    }
    await Promise.all(jobs);
    // Superseded while loading: free what was built (textures included) and stop.
    if (mine !== generation || disposed) { groups.forEach(disposeTree); return; }
    clear();
    if (groups.length) root.add(...groups);
    lastParts = parts;
    // Flat item sprites read best face-on; blocks from the usual three-quarter view.
    camera.position.set(...(context ? cameras[context] : defaultCamera()));
    controls.update();
    render();
  }

  /** Shows a prebuilt object (entity models), centred on its bounds. Takes ownership of it. */
  function showObject(object: THREE.Object3D, bounds: THREE.Box3) {
    if (disposed) { disposeTree(object); return; }
    generation++;
    clear();
    lastParts = [];
    context = undefined;
    cube.visible = false;
    xf.position.set(0, 0, 0); xf.rotation.set(0, 0, 0); xf.scale.set(1, 1, 1);
    const center = bounds.isEmpty() ? new THREE.Vector3() : bounds.getCenter(new THREE.Vector3());
    const size = bounds.isEmpty() ? 16 : Math.max(...bounds.getSize(new THREE.Vector3()).toArray(), 8);
    const holder = new THREE.Group();
    holder.position.set(8 - center.x, 8 - center.y, 8 - center.z);
    holder.add(object);
    root.add(holder);
    // Entities face north (-z): look at the front three-quarter.
    camera.position.set(-size * 1.1, size * 0.8, -size * 1.7);
    controls.target.set(0, 0, 0);
    controls.update();
    render();
  }

  function clear() {
    for (const child of root.children.slice()) {
      disposeTree(child);
      root.remove(child);
    }
  }

  /**
   * Applies a model's display transform the way the game does (ItemTransform.apply): translate,
   * rotate X then Y then Z, scale; left hands mirror x translation and y/z rotation.
   */
  function setDisplay(next: DisplayContext | undefined, transform: DisplayTransform | undefined) {
    context = next;
    const left = !!next?.endsWith('lefthand');
    const [rx, ry, rz] = transform?.rotation ?? [0, 0, 0];
    const [tx, ty, tz] = (transform?.translation ?? [0, 0, 0]).map((v) => Math.max(-80, Math.min(80, v)));
    const [sx, sy, sz] = (transform?.scale ?? [1, 1, 1]).map((v) => Math.max(-4, Math.min(4, v)));
    const rad = Math.PI / 180;
    xf.position.set(left ? -tx : tx, ty, tz);
    xf.rotation.set(rx * rad, (left ? -ry : ry) * rad, (left ? -rz : rz) * rad, 'XYZ');
    xf.scale.set(sx, sy, sz);
    cube.visible = !!next;
    camera.position.set(...(next ? cameras[next] : defaultCamera()));
    controls.target.set(0, 0, 0);
    controls.update();
    render();
  }

  return {
    show,
    showObject,
    setDisplay,
    resize(width: number, height: number, ratio = window.devicePixelRatio) {
      size = { width, height, ratio };
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
      render();
    },
    dispose() {
      if (disposed) return;
      generation++;
      clear();
      disposeTree(cube);
      controls.dispose();
      disposed = true;
      canvas.width = canvas.height = 0;
      releaseRenderer();
    },
  };
}
