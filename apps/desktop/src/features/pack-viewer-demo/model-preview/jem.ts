// DEMO (VES-241): OptiFine CEM / Entity Model Features .jem and .jpm models, drawn in their rest
// pose (animations are not run). The OptiFine docs don't define the frames, so they were worked
// out against vanilla geometry (Fresh Animations' cow.jem): with invertAxis "xy" the space is y-up
// with the ground at 0; a top-level part pivots at -translate and its boxes are absolute; a
// submodel pivots at its parent's frame + translate and its boxes are relative to that pivot;
// rotations are degrees, applied Z then Y then X.
import * as THREE from 'three';

type Uv = [number, number, number, number];
export interface JemBox {
  coordinates?: number[];
  textureOffset?: [number, number];
  uvNorth?: Uv; uvSouth?: Uv; uvEast?: Uv; uvWest?: Uv; uvUp?: Uv; uvDown?: Uv;
  uvFront?: Uv; uvBack?: Uv; uvLeft?: Uv; uvRight?: Uv;
  sizeAdd?: number;
  sizesAdd?: number[];
}
export interface JemPart {
  part?: string; id?: string; baseId?: string; attach?: boolean | string; model?: string;
  translate?: number[]; rotate?: number[]; invertAxis?: string; mirrorTexture?: string; scale?: number;
  texture?: string; textureSize?: number[];
  boxes?: JemBox[]; sprites?: JemBox[];
  submodel?: JemPart; submodels?: JemPart[];
  animations?: Record<string, unknown>[];
}
export interface Jem { texture?: string; textureSize?: number[]; shadowSize?: number; models?: JemPart[] }

export interface PartRow { name: string; depth: number; boxes: number; animations: number; attach: boolean; jpm?: string; texture?: string }

const children = (p: JemPart) => [...(p.submodel ? [p.submodel] : []), ...(p.submodels ?? [])];

/** A jem entry with its .jpm (model=) and baseId merged in; the entry keeps its part, id and attach. */
export function mergePart(entry: JemPart, jpms: Map<string, JemPart>, byId: Map<string, JemPart>): JemPart {
  let part = entry;
  if (entry.model && jpms.get(entry.model)) part = { ...entry, ...jpms.get(entry.model), part: entry.part, id: entry.id ?? jpms.get(entry.model)!.id, attach: entry.attach };
  if (part.baseId && byId.get(part.baseId) && byId.get(part.baseId) !== entry) part = { ...byId.get(part.baseId), ...part };
  return part;
}

/** Flattened part tree for the list. */
export function partRows(jem: Jem, jpms: Map<string, JemPart>): PartRow[] {
  const byId = new Map((jem.models ?? []).filter((m) => m.id).map((m) => [m.id!, m]));
  const rows: PartRow[] = [];
  const walk = (p: JemPart, depth: number, jpm?: string) => {
    rows.push({ name: (depth === 0 ? p.part : p.id) ?? p.id ?? '(unnamed)', depth, boxes: (p.boxes?.length ?? 0) + (p.sprites?.length ?? 0), animations: p.animations?.reduce((n, a) => n + Object.keys(a).length, 0) ?? 0, attach: p.attach === true || p.attach === 'true', jpm, texture: p.texture });
    for (const c of children(p)) walk(c, depth + 1);
  };
  for (const m of jem.models ?? []) walk(mergePart(m, jpms, byId), 0, m.model);
  return rows;
}

/** .jpm files a jem references (model=), relative to the jem's folder. */
export const jpmRefs = (jem: Jem) => [...new Set((jem.models ?? []).map((m) => m.model).filter((m): m is string => !!m))];

export type ImageLoader = (reference: string | undefined) => Promise<HTMLImageElement | undefined>;

const rad = Math.PI / 180;

export async function buildJem(jem: Jem, jpms: Map<string, JemPart>, loadImage: ImageLoader) {
  const notes = new Set<string>();
  const root = new THREE.Group();
  const textures = new Map<string, Promise<THREE.Texture>>();
  const textureFor = (reference: string | undefined) => {
    const key = reference ?? '';
    let pending = textures.get(key);
    if (!pending) {
      pending = loadImage(reference).catch(() => undefined).then((image) => {
        if (!image) notes.add(`Texture ${reference ?? '(entity default)'} not found: drawn magenta.`);
        const canvas = image ?? Object.assign(document.createElement('canvas'), { width: 2, height: 2 });
        if (!image) { const c = (canvas as HTMLCanvasElement).getContext('2d')!; c.fillStyle = '#f0f'; c.fillRect(0, 0, 2, 2); }
        const t = new THREE.Texture(canvas); t.needsUpdate = true;
        t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
        return t;
      });
      textures.set(key, pending);
    }
    return pending;
  };
  const byId = new Map((jem.models ?? []).filter((m) => m.id).map((m) => [m.id!, m]));
  const jobs: Promise<void>[] = [];
  let boxCount = 0;

  const addBox = (frame: THREE.Group, box: JemBox, size: [number, number], textureRef: string | undefined, mirror: string, sprite: boolean) => {
    const c = box.coordinates;
    if (!c || c.length < 6) return;
    boxCount++;
    const add = box.sizesAdd ?? [box.sizeAdd ?? 0, box.sizeAdd ?? 0, box.sizeAdd ?? 0];
    const [x1, y1, z1] = [c[0] - add[0], c[1] - add[1], c[2] - add[2]];
    const [x2, y2, z2] = [c[0] + c[3] + add[0], c[1] + c[4] + add[1], c[2] + (sprite ? 1 : c[5]) + add[2]];
    const [w, h, d] = [c[3], c[4], sprite ? 1 : c[5]];
    // Box UV layout (ModelPart cube): top row up/down, side row with the front at u+d.
    const [u, v] = box.textureOffset ?? [0, 0];
    const boxUv: Record<string, Uv> = {
      up: [u + d, v, u + d + w, v + d], down: [u + d + w, v, u + d + 2 * w, v + d],
      east: [u, v + d, u + d, v + d + h], north: [u + d, v + d, u + d + w, v + d + h],
      west: [u + d + w, v + d, u + 2 * d + w, v + d + h], south: [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h],
    };
    // World axes: x is already flipped (invertAxis), so the model's east face is world -x.
    const faces: { name: string; uv?: Uv; points: number[][] }[] = [
      { name: 'north', uv: box.uvNorth ?? box.uvFront, points: [[x2, y2, z1], [x1, y2, z1], [x1, y1, z1], [x2, y1, z1]] },
      { name: 'south', uv: box.uvSouth ?? box.uvBack, points: [[x1, y2, z2], [x2, y2, z2], [x2, y1, z2], [x1, y1, z2]] },
      { name: 'east', uv: box.uvEast ?? box.uvRight, points: [[x2, y2, z2], [x2, y2, z1], [x2, y1, z1], [x2, y1, z2]] },
      { name: 'west', uv: box.uvWest ?? box.uvLeft, points: [[x1, y2, z1], [x1, y2, z2], [x1, y1, z2], [x1, y1, z1]] },
      { name: 'up', uv: box.uvUp, points: [[x2, y2, z1], [x1, y2, z1], [x1, y2, z2], [x2, y2, z2]] },
      { name: 'down', uv: box.uvDown, points: [[x2, y1, z2], [x1, y1, z2], [x1, y1, z1], [x2, y1, z1]] },
    ];
    const perFace = faces.some((f) => f.uv);
    jobs.push(textureFor(textureRef).then((map) => {
      for (const face of faces) {
        let uv = perFace ? face.uv : boxUv[face.name];
        if (!uv) continue;
        if (mirror.includes('u')) uv = [uv[2], uv[1], uv[0], uv[3]];
        if (mirror.includes('v')) uv = [uv[0], uv[3], uv[2], uv[1]];
        const [tl, tr, br, bl] = face.points;
        const t = (a: number, b: number) => [a / size[0], 1 - b / size[1]];
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute([...tl, ...bl, ...br, ...tl, ...br, ...tr], 3));
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute([...t(uv[0], uv[1]), ...t(uv[0], uv[3]), ...t(uv[2], uv[3]), ...t(uv[0], uv[1]), ...t(uv[2], uv[3]), ...t(uv[2], uv[1])], 2));
        geometry.computeVertexNormals();
        frame.add(new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map, transparent: true, alphaTest: 0.05, side: THREE.DoubleSide })));
      }
    }));
  };

  const addPart = (part: JemPart, parent: THREE.Group, top: boolean, size: [number, number], textureRef: string | undefined) => {
    const ownSize = (part.textureSize?.length === 2 ? part.textureSize : size) as [number, number];
    const ownTexture = part.texture ?? textureRef;
    const invert = part.invertAxis ?? '';
    if (!invert.includes('x') || !invert.includes('y')) notes.add('Parts without invertAxis "xy" are drawn as if they had it.');
    if (part.scale !== undefined && part.scale !== 1) notes.add('Part scale is ignored.');
    const [tx, ty, tz] = part.translate ?? [0, 0, 0];
    const pivot = new THREE.Group();
    pivot.position.set(top ? -tx : tx, top ? -ty : ty, top ? -tz : tz);
    const [rx, ry, rz] = part.rotate ?? [0, 0, 0];
    pivot.rotation.set(rx * rad, ry * rad, rz * rad, 'ZYX');
    parent.add(pivot);
    // A top-level part's boxes and children are in absolute coordinates.
    const frame = top ? new THREE.Group() : pivot;
    if (top) { frame.position.set(tx, ty, tz); pivot.add(frame); }
    for (const box of part.boxes ?? []) addBox(frame, box, ownSize, ownTexture, part.mirrorTexture ?? '', false);
    for (const box of part.sprites ?? []) addBox(frame, box, ownSize, ownTexture, part.mirrorTexture ?? '', true);
    for (const child of children(part)) addPart(child, frame, false, ownSize, ownTexture);
  };

  const size = (jem.textureSize?.length === 2 ? jem.textureSize : [64, 32]) as [number, number];
  for (const entry of jem.models ?? []) {
    if (entry.model && !jpms.get(entry.model)) notes.add(`${entry.model} not found.`);
    addPart(mergePart(entry, jpms, byId), root, true, size, jem.texture);
  }
  await Promise.all(jobs);
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(root);
  return { object: root, bounds, boxes: boxCount, notes: [...notes] };
}
