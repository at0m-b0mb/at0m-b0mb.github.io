/**
 * The scatter engine shared by props.js, vegetation.js and life.js.
 *
 * ONE BatchedMesh per (contract material, casts-a-shadow) draws every placed
 * model of the world, so the whole scatter costs at most about 10 draw calls
 * plus the shadow pass. Each model part (the Matte part of a house, its Glass
 * part, ...) is a geometry in the batch of its material; an instance is one
 * part of one placement. The LODs (`<Name>Lod1`, `<Name>Lod2`, or a massing
 * box made here) are further geometries; an instance changes its geometry id
 * with distance (BatchedMesh.setGeometryIdAt, verified on r187).
 *
 * The three systems do not place anything themselves at load: they push
 * plain placement records into the plan (scatter.plan), the plan sorts them
 * into chunks, and chunk:load / chunk:unload (core/chunks.js) turn a chunk's
 * records into instances and colliders and back. Density is a per-record
 * `rank` (0 always shown .. 1 first to go): a tier only compares it with
 * quality.settings.scatterDensity, so a tier change needs no rebuild.
 *
 * Streaming (plan 7.2: only the start's own pack is in the first payload):
 * build() waits for the pack of the spawn's country (india, or usa for a
 * ?at= in America) and for the bounds of the other building packs, read from
 * their glTF JSON alone (packbounds.js). The generators lay out the whole road
 * at once from those bounds (scatter.model() answers { box, size, proxy } for
 * a model still streaming); every other pack comes through packs.js nearest
 * first, and when it arrives its models are baked into the batches (which grow
 * with setGeometrySize) and the records that waited for it in loaded chunks
 * appear. scatter.pending() lists the packs still to come.
 *
 *   ctx.scatter = createScatter(ctx)   (first caller makes it, the others share it)
 *   scatter.prepare(models)            [{ name, mirror?, shadow?, cull?, massing?, colliders? }] before build; async
 *   scatter.plan.add(record)           { model, x, z, y?, yaw, scale?|sx,sy,sz, tint?, rank?, mirror?, owner, group?, sink? }
 *   scatter.excl                       exclusion grid: circle(), obb(), hit(x, z, r)
 *   scatter.tick(dt)                   LOD, visibility and density; idempotent per frame
 *
 * Fades (2026-12-20): a level swap while the camera moves, and a model reaching
 * or leaving its cull, cross-fade with a screen-door dither instead of
 * switching in one frame. The instance's own ids show the new level fading in
 * and, for the fade's FADE seconds (materials.fadeSeconds), a ghost instance per
 * part shows the old level fading out; the instance colour's alpha carries the
 * fade to the shader (core/materials.js). A ghost follows every setMatrixAt of
 * its instance (motion-life moves people and animals). Spawns, quality changes,
 * teleports and the camera standing inside a model stay instant.
 */
import * as THREE from 'three'
import { createRng, hashSeed } from '../config.js'
import { readPackBounds, readPackParts } from './packbounds.js'

const PACK_URL = name => new URL(`../../../assets/models/world/${name}.glb`, import.meta.url).href
export const MATERIALS = ['Matte', 'Foliage', 'Cloth', 'Glass', 'Glow', 'Gold']
const SKIP_NODE = /^(col_|anchor_)/
const CHUNK = 128
/**
 * Packs whose models are placed by name alone (vegetation.js, life.js): their
 * bounds are not read ahead of the pack. A generator that needs the box of one
 * of their models through scatter.model() must take its pack out of this set.
 */
const NAMED_ONLY = new Set(['nature', 'nature-2', 'people', 'people-2', 'people-3', 'fauna'])
const UPDATE_MOVE = 4
const UPDATE_EVERY = 0.4
/** A fade starts up to this many seconds late (fixed per instance), so the swaps of one refresh spread over frames. */
const FADE_JITTER = 0.15
/** The fade clock moves at most this much per frame, so a fade spans at least ~15 frames however slow the frames are. */
const FADE_MAX_STEP = 1 / 30
/** A camera jump longer than this between two refreshes (a teleport) swaps at once instead of fading. */
const FADE_JUMP = 60
/** Instance slots each batch keeps free beyond the ghosts of a fade; with fewer the swap is instant. */
const GHOST_RESERVE = 256
/** The camera never looks out from inside a scattered model: one it stands in (box grown by this, metres) is hidden. */
const NEAR_MARGIN = 0.8
/** Only models within this distance of the camera (metres, each axis) are tested; the largest is well inside it. */
const NEAR_REACH = 60

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()
const _v4 = new THREE.Vector4()
const _gm = new THREE.Matrix4()
const _up = new THREE.Vector3(0, 1, 0)

// ------------------------------------------------------------ exclusion grid

/** Circles and oriented boxes in a hash grid; hit() asks whether a disc touches any of them. */
export function createExclusions(cell = 12) {
  const grid = new Map()
  const key = (i, j) => i * 73856093 ^ j * 19349663
  const shapes = []
  function insert(shape, x0, z0, x1, z1) {
    shapes.push(shape)
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) {
      for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
        const k = key(i, j)
        let list = grid.get(k)
        if (!list) grid.set(k, (list = []))
        list.push(shape)
      }
    }
  }
  return {
    shapes,
    circle(x, z, r, tag = '') {
      insert({ x, z, r, tag }, x - r, z - r, x + r, z + r)
    },
    /** Oriented box: centre, yaw, half width (local x), half depth (local z). */
    obb(x, z, yaw, hw, hd, tag = '') {
      const r = Math.hypot(hw, hd)
      insert({ x, z, c: Math.cos(yaw), s: Math.sin(yaw), hw, hd, tag }, x - r, z - r, x + r, z + r)
    },
    /** True when a disc of radius r at (x, z) touches a shape (tag filters: a string, or a Set of tags to ignore). */
    hit(x, z, r = 0, ignore = null) {
      const list = grid.get(key(Math.floor(x / cell), Math.floor(z / cell)))
      if (!list) return false
      for (const shape of list) {
        if (ignore && (ignore instanceof Set ? ignore.has(shape.tag) : ignore === shape.tag)) continue
        if (shape.r !== undefined) {
          if (Math.hypot(shape.x - x, shape.z - z) < shape.r + r) return true
        } else {
          const dx = x - shape.x
          const dz = z - shape.z
          // local coordinates: u along the box's x axis (yaw rotates +z to (sin, cos), so x is (cos, -sin))
          const u = dx * shape.c - dz * shape.s
          const v = dx * shape.s + dz * shape.c
          const ex = Math.max(Math.abs(u) - shape.hw, 0)
          const ez = Math.max(Math.abs(v) - shape.hd, 0)
          if (ex * ex + ez * ez < r * r) return true
        }
      }
      return false
    },
  }
}

// ------------------------------------------------------------ model baking

/** Merge the meshes of a node into one normalised geometry per contract material. */
function bakeParts(node, mirror) {
  node.updateMatrixWorld(true)
  const inverse = new THREE.Matrix4().copy(node.matrixWorld).invert()
  const groups = new Map()
  node.traverse(o => {
    if (!o.isMesh || SKIP_NODE.test(o.name)) return
    for (let a = o.parent; a && a !== node; a = a.parent) if (SKIP_NODE.test(a.name)) return
    const material = o.material && o.material.name
    if (!MATERIALS.includes(material)) return
    let list = groups.get(material)
    if (!list) groups.set(material, (list = []))
    list.push(o)
  })
  const parts = []
  for (const [material, meshes] of groups) {
    let vertices = 0
    let indices = 0
    for (const mesh of meshes) {
      const g = mesh.geometry
      vertices += g.attributes.position.count
      indices += g.index ? g.index.count : g.attributes.position.count
    }
    const position = new Float32Array(vertices * 3)
    const normal = new Float32Array(vertices * 3)
    const color = new Float32Array(vertices * 3).fill(1)
    const wind = new Float32Array(vertices)
    const index = new Uint32Array(indices)
    let v = 0
    let i = 0
    const matrix = new THREE.Matrix4()
    const normalMatrix = new THREE.Matrix3()
    for (const mesh of meshes) {
      const g = mesh.geometry
      matrix.multiplyMatrices(inverse, mesh.matrixWorld)
      normalMatrix.getNormalMatrix(matrix)
      const pa = g.attributes.position
      const na = g.attributes.normal
      const ca = g.attributes.color
      const wa = g.attributes._wind
      for (let k = 0; k < pa.count; k++) {
        _p.fromBufferAttribute(pa, k).applyMatrix4(matrix)
        position.set([mirror ? -_p.x : _p.x, _p.y, _p.z], (v + k) * 3)
        if (na) {
          _p.fromBufferAttribute(na, k).applyMatrix3(normalMatrix).normalize()
          normal.set([mirror ? -_p.x : _p.x, _p.y, _p.z], (v + k) * 3)
        }
        if (ca) color.set([ca.getX(k), ca.getY(k), ca.getZ(k)], (v + k) * 3)
        if (wa) wind[v + k] = wa.getX(k)
      }
      const count = g.index ? g.index.count : pa.count
      for (let k = 0; k < count; k += 3) {
        const a = g.index ? g.index.getX(k) : k
        const b = g.index ? g.index.getX(k + 1) : k + 1
        const c = g.index ? g.index.getX(k + 2) : k + 2
        if (mirror) index.set([v + a, v + c, v + b], i + k)
        else index.set([v + a, v + b, v + c], i + k)
      }
      v += pa.count
      i += count
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3))
    geometry.setAttribute('_wind', new THREE.BufferAttribute(wind, 1))
    geometry.setIndex(new THREE.BufferAttribute(index, 1))
    parts.push({ material, geometry })
  }
  return parts
}

/** Collider shapes from the col_ nodes of a model: boxes, cylinders and hulls (as boxes), in model space. */
function bakeColliders(node, mirror) {
  node.updateMatrixWorld(true)
  const inverse = new THREE.Matrix4().copy(node.matrixWorld).invert()
  const out = []
  const box = new THREE.Box3()
  node.traverse(o => {
    if (!SKIP_NODE.test(o.name) || !o.name.startsWith('col_') || !o.isMesh) return
    const g = o.geometry
    g.computeBoundingBox()
    box.copy(g.boundingBox).applyMatrix4(_m.multiplyMatrices(inverse, o.matrixWorld))
    const size = box.getSize(new THREE.Vector3())
    const centre = box.getCenter(new THREE.Vector3())
    if (mirror) centre.x = -centre.x
    const cylinder = /^col_cyl/.test(o.name)
    out.push({ shape: cylinder ? 'cyl' : 'box', c: centre.toArray(), h: [size.x / 2, size.y / 2, size.z / 2] })
  })
  return out
}

/**
 * A tree's far LOD for a model with no Lod2 of its own (art pass 2026-12-19; every
 * tree of the packs now ships its own Lod2, which the engine prefers): four
 * faceted lobes, a crown on three lower ones, shaded from the crown's dark colour
 * at the bottom to its light colour at the top, on a tapered trunk. About 340
 * triangles, the size of the packs' own Lod2s.
 */
export function massingTree(parts) {
  const out = []
  const average = geometry => {
    const c = geometry.attributes.color
    let r = 0
    let g = 0
    let b = 0
    for (let k = 0; k < c.count; k++) {
      r += c.getX(k)
      g += c.getY(k)
      b += c.getZ(k)
    }
    return [r / c.count, g / c.count, b / c.count]
  }
  /** The crown's light and dark colours: the averages above and below its median brightness. */
  const tones = geometry => {
    const c = geometry.attributes.color
    const lum = new Float32Array(c.count)
    for (let k = 0; k < c.count; k++) lum[k] = 0.3 * c.getX(k) + 0.59 * c.getY(k) + 0.11 * c.getZ(k)
    const median = Float32Array.from(lum).sort()[c.count >> 1]
    const sum = [[0, 0, 0, 0], [0, 0, 0, 0]]
    for (let k = 0; k < c.count; k++) {
      const t = sum[lum[k] >= median ? 0 : 1]
      t[0] += c.getX(k)
      t[1] += c.getY(k)
      t[2] += c.getZ(k)
      t[3]++
    }
    const avg = t => (t[3] ? [t[0] / t[3], t[1] / t[3], t[2] / t[3]] : average(geometry))
    return { light: avg(sum[0]), dark: avg(sum[1]) }
  }
  const finish = (geometry, colourAt, wind) => {
    geometry = geometry.index ? geometry.toNonIndexed() : geometry
    const pos = geometry.attributes.position
    const count = pos.count
    const col = new Float32Array(count * 3)
    const w = new Float32Array(count)
    for (let k = 0; k < count; k++) {
      col.set(colourAt(pos.getY(k)), k * 3)
      w[k] = wind ? 0.35 + 0.65 * Math.min(1, Math.max(0, pos.getY(k) / Math.max(wind, 0.01))) : 0
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(col, 3))
    geometry.setAttribute('_wind', new THREE.BufferAttribute(w, 1))
    geometry.deleteAttribute('uv')
    const idx = new Uint32Array(count)
    for (let k = 0; k < count; k++) idx[k] = k
    geometry.setIndex(new THREE.BufferAttribute(idx, 1))
    return geometry
  }
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
  const foliage = parts.find(p => p.material === 'Foliage')
  const matte = parts.find(p => p.material === 'Matte')
  if (foliage) {
    foliage.geometry.computeBoundingBox()
    const b = foliage.geometry.boundingBox
    const size = b.getSize(new THREE.Vector3())
    const centre = b.getCenter(new THREE.Vector3())
    const { light, dark } = tones(foliage.geometry)
    const mid = mix(dark, light, 0.5)
    // [x, y, z] offsets as fractions of the crown's size, the lobe's radius as a fraction, and its tone range
    const lobes = [
      [0, 0.2, 0, 0.36, mid, light],
      [0.2, -0.1, 0.06, 0.3, dark, mid],
      [-0.13, -0.08, 0.18, 0.3, dark, mid],
      [-0.08, -0.12, -0.2, 0.3, dark, mix(dark, light, 0.4)],
    ]
    const geometries = lobes.map(([ox, oy, oz, r, lo, hi]) => {
      const lobe = new THREE.IcosahedronGeometry(1, 1)
      lobe.scale(size.x * r, size.y * r, size.z * r)
      const cy = centre.y + oy * size.y
      lobe.translate(centre.x + ox * size.x, cy, centre.z + oz * size.z)
      const y0 = cy - size.y * r
      const span = 2 * size.y * r
      return finish(lobe, y => mix(lo, hi, Math.min(1, Math.max(0, (y - y0) / span)) ** 0.8), b.max.y)
    })
    out.push({ material: 'Foliage', geometry: mergeSimple(geometries) })
  }
  if (matte) {
    matte.geometry.computeBoundingBox()
    const b = matte.geometry.boundingBox
    const top = foliage ? foliage.geometry.boundingBox.min.y + 1 : b.max.y
    const height = Math.max(0.5, Math.min(b.max.y, top) - Math.max(b.min.y, 0))
    const girth = foliage ? Math.min(0.45, Math.max(0.16, foliage.geometry.boundingBox.getSize(new THREE.Vector3()).x * 0.035)) : 0.25
    const trunk = new THREE.CylinderGeometry(girth * 0.65, girth, height, 6)
    trunk.translate(0, Math.max(b.min.y, 0) + height / 2, 0)
    const bark = average(matte.geometry)
    out.push({ material: 'Matte', geometry: finish(trunk, () => bark, 0) })
  }
  return out
}

/** Concatenate non-indexed geometries that carry position, normal, color and _wind (and a trivial index). */
function mergeSimple(list) {
  const names = ['position', 'normal', 'color', '_wind']
  const total = list.reduce((n, g) => n + g.attributes.position.count, 0)
  const merged = new THREE.BufferGeometry()
  for (const name of names) {
    const size = list[0].attributes[name].itemSize
    const array = new Float32Array(total * size)
    let at = 0
    for (const g of list) {
      array.set(g.attributes[name].array, at)
      at += g.attributes[name].array.length
    }
    merged.setAttribute(name, new THREE.BufferAttribute(array, size))
  }
  const idx = new Uint32Array(total)
  for (let k = 0; k < total; k++) idx[k] = k
  merged.setIndex(new THREE.BufferAttribute(idx, 1))
  return merged
}

/** A massing LOD: one box in the model's average wall colour (used where a model has no LOD of its own). */
function massingBox(parts) {
  const matte = parts.find(p => p.material === 'Matte')
  if (!matte) return null
  const g = matte.geometry
  g.computeBoundingBox()
  const b = g.boundingBox
  const lowest = Math.max(b.min.y, -0.3)
  const size = [b.max.x - b.min.x, b.max.y - lowest, b.max.z - b.min.z]
  const box = new THREE.BoxGeometry(size[0], size[1], size[2]).toNonIndexed()
  const colors = g.attributes.color
  let r = 0
  let gr = 0
  let bl = 0
  let n = 0
  for (let k = 0; k < colors.count; k += 3) {
    const y = g.attributes.position.getY(k)
    if (y < 1 || y > b.max.y * 0.85) continue
    const cr = colors.getX(k)
    const cg = colors.getY(k)
    const cb = colors.getZ(k)
    const w = 0.1 + (Math.max(cr, cg, cb) - Math.min(cr, cg, cb))
    r += cr * w
    gr += cg * w
    bl += cb * w
    n += w
  }
  n = Math.max(n, 1)
  const count = box.attributes.position.count
  const col = new Float32Array(count * 3)
  for (let k = 0; k < count; k++) col.set([(r / n) * 0.9, (gr / n) * 0.9, (bl / n) * 0.9], k * 3)
  box.translate((b.max.x + b.min.x) / 2, lowest + size[1] / 2, (b.max.z + b.min.z) / 2)
  box.setAttribute('color', new THREE.BufferAttribute(col, 3))
  box.setAttribute('_wind', new THREE.BufferAttribute(new Float32Array(count), 1))
  const pos = box.attributes.position
  const idx = new Uint32Array(count)
  for (let k = 0; k < count; k++) idx[k] = k
  box.setIndex(new THREE.BufferAttribute(idx, 1))
  return { material: 'Matte', geometry: box }
}


// ---------------------------------------------------------------- manifest

const range = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}`)
const flat = (names, cull = 110) => names.map(name => ({ name, shadow: false, cull, colliders: false }))

/**
 * Every model the three scatter systems may place, by pack. `massing: true`
 * gives a model with no LOD of its own a coloured box for the far distance;
 * `shadow: false` puts it in the batch that does not cast shadows; `cull` is
 * the distance beyond which it is not drawn at all.
 */
export const MANIFEST = {
  'countryside-in': [
    ...['FieldWheat', 'FieldMustard', 'FieldGreens'].map(name => ({ name, shadow: false, cull: 230, colliders: false })),
    ...['VillageHut', 'Shrine', 'Tubewell', 'BrickKiln', 'Dhaba', 'VillageTank'].map(name => ({ name, cull: 420 })),
    ...['Haystack', 'VillageWell', 'BullockCart'].map(name => ({ name, cull: 200 })),
    { name: 'BillboardIN', cull: 260 },
    { name: 'PowerPole', cull: 220 },
  ],
  festive: [
    ...['BalloonRed', 'BalloonBlue', 'BalloonTeal'].map(name => ({ name, cull: 600, colliders: false })),
    ...['Bunting', 'MarigoldArch'].map(name => ({ name, cull: 260, colliders: false })),
  ],
  'parks-us': [
    { name: 'FlagPole', cull: 320 },
    { name: 'FlowerBed', cull: 170, lodNear: 35 }, // Lod1 from 35 m to the cull (no Lod2)
    ...['HotDogCart', 'PicnicTable'].map(name => ({ name, cull: 170 })),
    { name: 'Fountain', cull: 360, lodNear: 45 }, // Lod1 from 45 m to the cull (no Lod2)
    ...['Statue', 'Bandstand', 'TourBus'].map(name => ({ name, cull: 360 })),
    ...['FoodTruckRed', 'FoodTruckTeal'].map(name => ({ name, cull: 240 })),
  ],
  'countryside-us': [
    ...['CornField', 'PumpkinPatch'].map(name => ({ name, shadow: false, cull: 230, colliders: false })),
    ...['Barn', 'Silo', 'FarmWindmill'].map(name => ({ name, cull: 420 })),
    { name: 'Farmhouse', cull: 420, lodNear: 90 }, // its Lod1 drops the side-wall shutters: keep LOD0 to 90 m
    ...['WaterTower', 'Diner'].map(name => ({ name, cull: 420 })),
    ...['HayBale', 'RailFence', 'Tractor', 'BusStop'].map(name => ({ name, cull: 200 })),
    { name: 'BillboardUS', cull: 260 },
  ],
  'india-streets': Array.from({ length: 12 }, (_, i) => ({ name: 'ShopHouse' + String(i + 1).padStart(2, '0'), massing: true, lodNear: 80, lodFar: 240 })),
  'usa-streets': ['BrickWarehouse', 'MidriseBlock'].flatMap(base => ['A', 'B', 'C', 'D', 'E', 'F'].map(k => ({ name: base + k, massing: true, lodNear: 90, lodFar: 240 }))),
  homes: ['DelhiHouseB', 'DelhiHouseC', 'DelhiHouseD', 'DelhiHouseE', 'DelhiHouseF', 'SuburbColonial', 'SuburbCraftsman', 'SuburbVictorian', 'SuburbRanch', 'SuburbCape'].map(name => ({ name, mirror: true, massing: true, lodNear: 80, lodFar: 240 })),
  vehicles: ['01', '02', '03', '04'].map(n => ({ name: 'Hatchback' + n, cull: 160, lodNear: 45 })), // Lod1 from 45 m (no Lod2: Lod1 to the cull)
  india: [
    { name: 'DelhiHouse', mirror: true, massing: true, lodNear: 80, lodFar: 240 },
    ...['Godown01', 'Godown02', 'Godown03'].map(name => ({ name, massing: true, lodNear: 80, lodFar: 240 })), // Lod1 and Lod2 since 2026-12-20
    { name: 'AutoRickshaw', cull: 150, lodNear: 45 }, // one-mesh Lod1 from 45 m to the cull (no Lod2); colliders from LOD0
    { name: 'BanyanTree', massing: 'tree', lodNear: 80, lodFar: 220 },
    { name: 'AshokaTree', massing: 'tree', lodNear: 80, lodFar: 200 },
    { name: 'FruitCart', cull: 170 },
    { name: 'Charpai', cull: 120 },
    { name: 'HandPump', cull: 120 },
  ],
  usa: [
    ...['Rowhouse', 'RowhouseB', 'RowhouseC', 'RowhouseD'].map(name => ({ name, mirror: true, massing: true, lodNear: 80, lodFar: 240 })),
    { name: 'CornerStore', massing: true, lodNear: 80, lodFar: 240 },
    { name: 'StreetLamp', cull: 200 },
    { name: 'FireHydrant', cull: 110 },
    { name: 'StreetOak', massing: 'tree', lodNear: 80, lodFar: 200 },
    { name: 'TrafficLight', cull: 200 },
    { name: 'TrafficLightArm', mirror: true, cull: 220 },
    { name: 'ParkBench', cull: 150 },
    { name: 'Mailbox', cull: 110 },
  ],
  // the leafy trees (art pass 2026-12-19): the broadleaf autumn trees and the species of India and the coast, each with Lod1 and Lod2
  'nature-2': [...range('BroadleafTree', 6), 'Neem', 'Peepal', 'Gulmohar', 'StreetMaple', 'CoconutPalm', 'Casuarina'].map(name => ({ name, massing: 'tree', lodNear: 70, lodFar: 200 })),
  nature: [
    ...range('PineTree', 4).map(name => ({ name, massing: 'tree', lodNear: 80, lodFar: 200 })),
    ...range('Bush', 4).map(name => ({ name, cull: 220, colliders: false })),
    ...range('FloweringShrub', 4).map(name => ({ name, cull: 200, colliders: false })),
    ...flat(range('GrassTuft', 6)),
    ...flat(range('MeadowPatch', 4), 70),
    ...flat(range('Wildflowers', 6), 70),
    ...flat(range('Pebbles', 3)),
    ...range('Boulder', 6).map(name => ({ name, cull: 180 })),
    ...range('RockOutcrop', 3).map(name => ({ name, cull: 300 })),
    ...range('Reeds', 3).map(name => ({ name, shadow: false, cull: 160, colliders: false })),
    { name: 'Rowboat', cull: 200 },
    { name: 'Log01', cull: 120 },
    { name: 'TreeStump02', cull: 120 },
  ],
  civic: ['SchoolIN', 'SchoolUS', 'HospitalIN', 'HospitalUS', 'FireStationIN', 'FireStationUS'].map(name => ({ name, lodNear: 90, lodFar: 260 })),
  'civic-2': ['Bank', 'Cinema', 'PostOfficeIN', 'PostOfficeUS', 'PublicLibrary01', 'PublicLibrary02', 'RailwayStationIN', 'TrainStationUS', 'TrainStationUSHall'].map(name => ({ name, lodNear: 90, lodFar: 260 })),
  'civic-3': ['PetrolPump', 'Playground', 'Park01', 'Park02', 'Park03', 'CricketGround', 'BaseballField'].map(name => ({ name })),
  people: [
    ...range('ChaiSeller', 3), ...range('FruitVendor', 3), ...range('SchoolKids', 3), ...range('Shopkeeper', 3),
    ...range('StoopSitters', 3), ...range('WomanSalwar', 3), ...range('WomanSari', 3),
  ].map(name => ({ name, cull: 130, lodNear: 40 })), // crisp Lod1s since 2026-12-19; LOD0 to 40 m, as puppets.js NEAR
  'people-2': [
    ...range('CricketKids', 3), ...range('DogWalker', 3), ...range('ElderReader', 3), ...range('FisherFolk', 3),
    ...range('KiteFlyer', 3), ...range('OfficeGoer', 3), ...range('Student', 3),
  ].map(name => ({ name, cull: 130, lodNear: 40 })), // crisp Lod1s since 2026-12-19; LOD0 to 40 m, as puppets.js NEAR
  // the animals of motion-life.js; each bird has a Flight twin it shows in the air, parked under the ground until then
  fauna: [
    'HumpedCow', 'HumpedCowLying', 'WaterBuffalo', 'Horse', 'WhiteTailedDeer', 'Goat', 'StrayDog', 'Monkey', 'Raccoon', 'Squirrel',
    'Crow', 'Pigeon', 'Gull', 'CanadaGoose', 'CrowFlight', 'PigeonFlight', 'GullFlight', 'GooseFlight',
  ].map(name => ({ name, cull: 140, lodNear: 26 })),
  'people-3': [
    ...range('BenchElder', 3), ...range('CartVendor', 3), ...range('Jogger', 3), ...range('PierFisher', 3),
    ...range('Professor', 3), ...range('QuadStudents', 3), ...range('SchoolRun', 3),
  ].map(name => ({ name, cull: 130, lodNear: 40 })), // crisp Lod1s since 2026-12-19; LOD0 to 40 m, as puppets.js NEAR
}

// ------------------------------------------------------------------ engine

/**
 * Build (or fetch) the shared scatter engine of a world.
 * @param {object} ctx
 */
export function getScatter(ctx) {
  if (!ctx.scatter) ctx.scatter = createScatter(ctx)
  return ctx.scatter
}

function createScatter(ctx) {
  const scene = ctx.renderer.scene
  const seed = ctx.config.seed
  const root = new THREE.Group()
  root.name = 'scatter'
  scene.add(root)

  /** @type {Map<string, object>} name -> model */
  const models = new Map()
  const wanted = new Map()
  let built = false
  const batches = new Map() // `${material}|${shadow}` -> BatchedMesh
  const capacity = new Map() // same keys -> { v, i, used: { v, i } } geometry room reserved in the batch, and taken
  let offPack = null
  const excl = createExclusions()

  // ---- the plan: placement records sorted into chunks
  const chunks = new Map() // key -> { records: [], owners: Set }
  const generators = []
  let generated = false
  const stats = { records: 0, instances: 0, parts: 0, colliders: 0, byOwner: {}, chunks: 0 }
  const chunkKey = (x, z) => `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`

  const plan = {
    /** Queue a record; it becomes an instance when its chunk loads. */
    add(record) {
      const key = chunkKey(record.x, record.z)
      let chunk = chunks.get(key)
      if (!chunk) chunks.set(key, (chunk = { key, records: [], live: null }))
      chunk.records.push(record)
      stats.records++
      stats.byOwner[record.owner] = (stats.byOwner[record.owner] || 0) + 1
      if (chunk.live) {
        const inst = spawn(chunk, record)
        if (inst) place(inst)
        else if (pendingPacks.has(packOf.get(record.model))) chunk.waiting.push(record)
      }
      return record
    },
    chunks,
    /** A generator runs once, in priority order, before the first chunk is shown. */
    generator(priority, fn) {
      generators.push({ priority, fn })
    },
  }

  function generate() {
    if (generated) return
    generated = true
    generators.sort((a, b) => a.priority - b.priority)
    for (const { fn } of generators) {
      try {
        fn(plan)
      } catch (error) {
        console.error('[scatter] a generator failed', error)
        ctx.events.emit('scatter:error', { error })
      }
    }
    wantPending()
  }

  // ---- registering and building models
  const packs = new Set()
  function want(list) {
    for (const item of list) {
      const spec = typeof item === 'string' ? { name: item } : item
      wanted.set(spec.name, { ...spec, mirror: false })
      if (spec.mirror) wanted.set(spec.name + '~m', { ...spec, mirror: true })
    }
  }

  async function prepare(list, packNames = []) {
    want(list)
    for (const name of packNames) packs.add(name)
    // one pack named: its models stream with it; otherwise they are baked with whichever pack holds them first
    if (packNames.length === 1) for (const item of list) for (const k of [item.name || item, (item.name || item) + '~m']) packOf.set(k, packNames[0])
  }

  let buildPromise = null
  function build() {
    if (!buildPromise) buildPromise = doBuild()
    return buildPromise
  }

  // The packs the first view needs are loaded before build() resolves; every other pack is
  // laid out from its bounds alone (packbounds.js) and streams in later through packs.js.
  const packOf = new Map() // model key -> pack
  const proxies = new Map() // model key -> { key, name, spec, box, size, proxy: true } until its pack is baked
  const pendingPacks = new Set()
  const bakedPacks = new Set()
  let sized = new Map() // batch key -> { v, i }: its room once every pack is in (batchRoom)

  async function doBuild() {
    if (built) return
    for (const [pack, list] of Object.entries(MANIFEST)) {
      packs.add(pack)
      want(list)
      for (const item of list) {
        const name = typeof item === 'string' ? item : item.name
        packOf.set(name, pack)
        packOf.set(name + '~m', pack)
      }
    }
    const first = firstPacks(ctx).filter(pack => packs.has(pack))
    const later = [...packs].filter(pack => !first.includes(pack))
    const sizing = batchRoom().catch(() => new Map()) // read with the bounds; no counts: the batches grow
    const [loaded, bounds] = await Promise.all([
      Promise.allSettled(first.map(pack => ctx.assets.load(PACK_URL(pack), { label: pack }))),
      Promise.allSettled(later.map(pack => (NAMED_ONLY.has(pack) ? Promise.resolve(new Map()) : readPackBounds(PACK_URL(pack), { materials: MATERIALS, skip: SKIP_NODE })))),
    ])
    built = true
    loaded.forEach((r, i) => {
      if (r.status === 'rejected') console.warn('[scatter] pack missing:', first[i], r.reason && r.reason.message)
    })
    sized = await sizing
    for (const pack of first) bakePack(pack)
    bounds.forEach((r, i) => {
      const pack = later[i]
      if (r.status === 'rejected') {
        console.warn('[scatter] pack missing:', pack, r.reason && r.reason.message)
        return
      }
      pendingPacks.add(pack)
      for (const [key, spec] of wanted) {
        if (packOf.get(key) !== pack || models.has(key)) continue
        const b = r.value.get(spec.name)
        if (!b) continue
        const box = spec.mirror
          ? new THREE.Box3(new THREE.Vector3(-b.max[0], b.min[1], b.min[2]), new THREE.Vector3(-b.min[0], b.max[1], b.max[2]))
          : new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))
        proxies.set(key, { key, name: spec.name, spec, box, size: box.getSize(new THREE.Vector3()), proxy: true })
      }
    })
    const system = ctx.systems.packs
    const onLoaded = ({ pack }) => {
      if (!pendingPacks.has(pack)) return
      pendingPacks.delete(pack)
      bakePack(pack)
      wake(pack)
    }
    offPack = ctx.events.on('pack:loaded', onLoaded)
    if (system) for (const pack of [...pendingPacks]) if (system.isLoaded(pack)) onLoaded({ pack })
    // Without the streaming system (an isolation run) the rest is fetched in order, one at a time.
    if (!system) {
      ;(async () => {
        for (const pack of [...pendingPacks]) {
          await ctx.assets.load(PACK_URL(pack), { label: pack }).then(() => onLoaded({ pack }), () => {})
        }
      })()
    }
  }

  /**
   * The room each batch needs once every pack is in, from bounds.json's vertex and index counts: what bakePack's
   * `need` adds up (every part of a model and of its LODs, a mirror twice, a massing LOD by its size). A batch is
   * then made once at its final size instead of growing (a full copy and upload) with each pack; the packs the
   * table lacks add nothing, and their batches grow.
   */
  async function batchRoom() {
    const MASSING = { tree: { Foliage: [960, 960], Matte: [72, 72] }, box: { Matte: [36, 36] } } // massingTree's lobes and trunk, massingBox's box
    const rules = { materials: MATERIALS, skip: SKIP_NODE }
    const tables = new Map(await Promise.all([...packs].map(async pack => [pack, await readPackParts(PACK_URL(pack), rules)])))
    const out = new Map()
    for (const [key, spec] of wanted) {
      const parts = tables.get(packOf.get(key))
      const base = parts && parts[spec.name]
      if (!base) continue
      let far = parts[spec.name + 'Lod2']
      if (!far && spec.massing) far = Object.fromEntries(Object.entries(MASSING[spec.massing === 'tree' ? 'tree' : 'box']).filter(([material]) => base[material]))
      for (const set of [base, parts[spec.name + 'Lod1'], far]) {
        for (const [material, [v, i]] of Object.entries(set || {})) {
          const k = `${material}|${spec.shadow !== false ? 1 : 0}`
          const e = out.get(k) || { v: 0, i: 0 }
          e.v += v
          e.i += i
          out.set(k, e)
        }
      }
    }
    return out
  }

  /** Bake the models of one loaded pack into the batches (growing them as needed). */
  function bakePack(pack) {
    if (bakedPacks.has(pack)) return
    bakedPacks.add(pack)
    const bake = []
    for (const [key, spec] of wanted) {
      const owner = packOf.get(key)
      if (models.has(key) || (owner !== undefined && owner !== pack)) continue
      if (owner === undefined && !ctx.assets.has(spec.name)) continue
      if (!ctx.assets.has(spec.name)) {
        console.warn('[scatter] no model', spec.name)
        continue
      }
      const mirror = Boolean(spec.mirror)
      const node = ctx.assets.kit(spec.name)
      const parts = bakeParts(node, mirror)
      if (!parts.length) continue
      const lods = []
      for (const suffix of ['Lod1', 'Lod2']) {
        if (ctx.assets.has(spec.name + suffix)) lods.push(bakeParts(ctx.assets.kit(spec.name + suffix), mirror))
        else lods.push(null)
      }
      if (!lods[1] && spec.massing === 'tree') lods[1] = massingTree(parts)
      else if (!lods[1] && spec.massing) lods[1] = [massingBox(parts)].filter(Boolean)
      const box = new THREE.Box3()
      for (const part of parts) {
        part.geometry.computeBoundingBox()
        box.union(part.geometry.boundingBox)
      }
      const size = box.getSize(new THREE.Vector3())
      const model = {
        key,
        name: spec.name,
        spec,
        parts,
        lods,
        box,
        size,
        colliders: spec.colliders === false ? [] : bakeColliders(node, mirror),
        shadow: spec.shadow !== false,
        cull: spec.cull || 0,
        lodNear: spec.lodNear || 0,
        lodFar: spec.lodFar || 0,
      }
      models.set(key, model)
      proxies.delete(key)
      bake.push(model)
    }
    // room in each batch: grow the ones that exist, make the ones that do not
    const need = new Map()
    const batchKey = (model, material) => `${material}|${model.shadow ? 1 : 0}`
    for (const model of bake) {
      for (const set of [model.parts, ...model.lods.filter(Boolean)]) {
        for (const part of set) {
          const k = batchKey(model, part.material)
          const e = need.get(k) || { v: 0, i: 0 }
          e.v += part.geometry.attributes.position.count
          e.i += part.geometry.index.count
          need.set(k, e)
        }
      }
    }
    for (const [k, e] of need) {
      const room = capacity.get(k)
      if (room) {
        room.used.v += e.v
        room.used.i += e.i
        if (room.used.v <= room.v && room.used.i <= room.i) continue
        // past the room batchRoom gave it (a pack bounds.json lacks): half as much again, so a few copies, not one per pack
        room.v = Math.max(room.used.v + 64, Math.ceil(room.v * 1.5))
        room.i = Math.max(room.used.i + 192, Math.ceil(room.i * 1.5))
        batches.get(k).setGeometrySize(room.v, room.i)
        continue
      }
      const [material, shadow] = k.split('|')
      const full = sized.get(k) || e
      capacity.set(k, { v: Math.max(e.v, full.v) + 64, i: Math.max(e.i, full.i) + 192, used: { ...e } })
      const mesh = new THREE.BatchedMesh(INSTANCES[material] || 4000, capacity.get(k).v, capacity.get(k).i, ctx.materials.get(material))
      mesh.frustumCulled = false
      mesh.sortObjects = false
      mesh.castShadow = shadow === '1' && (material === 'Matte' || material === 'Foliage' || material === 'Cloth')
      mesh.receiveShadow = material !== 'Glow'
      mesh.name = `scatter-${material}${shadow === '1' ? '' : '-flat'}`
      if (material === 'Foliage' || material === 'Cloth') mesh.customDepthMaterial = ctx.materials.depth(material)
      // the casters' shadows fade with them (three's own depth material has no fade)
      else if (material === 'Matte' && mesh.castShadow) mesh.customDepthMaterial = ctx.materials.depth('Matte')
      followGhosts(mesh)
      root.add(mesh)
      batches.set(k, mesh)
    }
    for (const model of bake) {
      for (const part of model.parts) part.mesh = batches.get(batchKey(model, part.material))
      model.partTris = model.parts.map(part => [part.geometry.index.count / 3, ...model.lods.map(lod => { const m = lod && lod.find(p => p.material === part.material); return m ? m.geometry.index.count / 3 : 0 })])
      model.partIds = model.parts.map(part => {
        const mesh = part.mesh
        const ids = [mesh.addGeometry(part.geometry)]
        for (const lod of model.lods) {
          // A LOD set has its own parts; match by material (a missing material hides the part at that level).
          const match = lod && lod.find(p => p.material === part.material)
          ids.push(match ? mesh.addGeometry(match.geometry) : -1)
        }
        return ids
      })
      // LOD sets can hold a material the base lacks (never drawn): ignored.
    }
    stats.models = models.size
  }

  /** Ask packs.js for the streamed packs where the plan places their models (nearest first). */
  function wantPending() {
    const system = ctx.systems.packs
    if (!system || !pendingPacks.size) return
    for (const chunk of chunks.values()) {
      const seen = new Set()
      for (const record of chunk.records) {
        const pack = packOf.get(record.model)
        if (!pack || seen.has(pack) || !pendingPacks.has(pack)) continue
        seen.add(pack)
        const [cx, cz] = chunk.key.split(',').map(Number)
        system.want(pack, (cx + 0.5) * CHUNK, (cz + 0.5) * CHUNK)
      }
    }
  }

  /** Records that waited for a pack become instances in the chunks that are loaded now. */
  function wake(pack) {
    ctx.renderer.camera.getWorldPosition(eye)
    settings()
    for (const chunk of chunks.values()) {
      if (!chunk.live || !chunk.waiting || !chunk.waiting.length) continue
      const still = []
      for (const record of chunk.waiting) {
        if (packOf.get(record.model) !== pack) {
          still.push(record)
          continue
        }
        const inst = spawn(chunk, record)
        if (inst) place(inst)
      }
      chunk.waiting = still
    }
  }

  // ---- instances
  /** @type {Set<object>} */
  const live = new Set()
  const owners = new Map() // `${chunkKey}` -> Set of instances (for unload)

  function spawn(chunk, record) {
    const model = models.get(record.model + (record.mirror ? '~m' : '')) || models.get(record.model)
    if (!model) return null
    const y = record.y ?? ctx.terrain.heightAt(record.x, record.z)
    const sx = record.sx ?? record.scale ?? 1
    const sy = record.sy ?? record.scale ?? 1
    const sz = record.sz ?? record.scale ?? 1
    _q.setFromAxisAngle(_up, record.yaw || 0)
    _p.set(record.x, y - (record.sink ?? 0.05), record.z)
    _s.set(sx, sy, sz)
    _m.compose(_p, _q, _s)
    const inst = { model, record, chunk, ids: [], lod: -2, shown: true, x: record.x, z: record.z, y, handles: [], rank: record.rank ?? 1, fade: null, faded: false, jitter: fract(Math.sin(record.x * 12.9898 + record.z * 78.233) * 43758.5453) }
    model.parts.forEach((part, k) => {
      const mesh = part.mesh
      const id = mesh.addInstance(model.partIds[k][0])
      mesh.setMatrixAt(id, _m)
      // every instance has a colour: its alpha is the fade (1 drawn), and a reused id keeps the last one's
      if (record.tint) mesh.setColorAt(id, _v4.set(record.tint[0], record.tint[1], record.tint[2], 1))
      else mesh.setColorAt(id, _v4.set(1, 1, 1, 1))
      inst.ids.push(id)
      stats.parts++
    })
    if (record.collide !== false && model.colliders.length && (record.collide || model.size.y > 1.2)) addColliders(inst, _m)
    live.add(inst)
    chunk.live.add(inst)
    stats.instances++
    return inst
  }

  function addColliders(inst, matrix) {
    const R = ctx.RAPIER
    const yaw = inst.record.yaw || 0
    const sx = inst.record.sx ?? inst.record.scale ?? 1
    const sy = inst.record.sy ?? inst.record.scale ?? 1
    const sz = inst.record.sz ?? inst.record.scale ?? 1
    const co = Math.cos(yaw)
    const si = Math.sin(yaw)
    for (const c of inst.model.colliders) {
      const lx = c.c[0] * sx
      const lz = c.c[2] * sz
      const wx = inst.x + lx * co + lz * si
      const wz = inst.z - lx * si + lz * co
      const wy = inst.y - (inst.record.sink ?? 0.05) + c.c[1] * sy
      let desc
      if (c.shape === 'cyl') desc = R.ColliderDesc.cylinder(c.h[1] * sy, Math.max(c.h[0] * sx, c.h[2] * sz))
      else desc = R.ColliderDesc.cuboid(c.h[0] * sx, c.h[1] * sy, c.h[2] * sz)
      desc.setTranslation(wx, wy, wz)
      desc.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      desc.setCollisionGroups(ctx.physics.groups.world)
      inst.handles.push(ctx.physics.addStatic(desc))
      stats.colliders++
    }
  }

  function despawn(inst) {
    if (inst.fade) endFade(inst)
    inst.model.parts.forEach((part, k) => part.mesh.deleteInstance(inst.ids[k]))
    for (const handle of inst.handles) {
      ctx.physics.remove(handle)
      stats.colliders--
    }
    live.delete(inst)
    stats.instances--
    stats.parts -= inst.ids.length
  }

  function loadChunk(key) {
    const chunk = chunks.get(key)
    if (!chunk || chunk.live) return
    chunk.live = new Set()
    chunk.waiting = []
    ctx.renderer.camera.getWorldPosition(eye)
    settings()
    for (const record of chunk.records) {
      const inst = spawn(chunk, record)
      if (inst) place(inst)
      else if (pendingPacks.has(packOf.get(record.model))) chunk.waiting.push(record)
    }
  }

  function unloadChunk(key) {
    const chunk = chunks.get(key)
    if (!chunk || !chunk.live) return
    for (const inst of chunk.live) despawn(inst)
    chunk.live = null
    chunk.waiting = null
  }

  // ---- per-frame: LOD, culling distance and density
  let lastX = NaN
  let lastZ = NaN
  let since = 1
  let density = 1
  let drawDistance = 600
  let lodScale = 1
  const eye = new THREE.Vector3()
  /** Instances with a fade under way. */
  const fading = new Set()
  const fadeSeconds = ctx.materials.fadeSeconds || 0.5
  const fadeUniform = ctx.materials.uniforms.uFadeClock || { value: 0 }
  // starts well above a fade's length: a fade carried over is dated back up to one fade, and a stamp must stay >= 2
  let fadeClock = Math.max(fadeUniform.value, 10)
  fadeUniform.value = fadeClock

  function settings() {
    const s = ctx.quality.settings
    density = s.scatterDensity
    drawDistance = s.drawDistance
    lodScale = s.lodScale
  }

  /**
   * Choose an instance's level (0, 1, 2, or -1 hidden) and show it: with a fade
   * when `fade` is set and the instance was placed before, otherwise at once.
   */
  function place(inst, fade = false) {
    const model = inst.model
    const dx = inst.x - eye.x
    const dz = inst.z - eye.z
    const d = Math.hypot(dx, dz)
    const cull = Math.min(drawDistance, model.cull || drawDistance)
    let want = -1
    if (inst.rank <= density && d < cull) {
      const near = (model.lodNear || 60) * lodScale
      const far = (model.lodFar || 160) * lodScale
      want = d < near ? 0 : d < far ? 1 : 2
      // a model with only a massing box jumps straight to it
      if (want === 1 && !model.lods[0] && model.lods[1]) want = 2
    }
    if (inst.nearHidden) want = -1
    if (want === inst.lod) return
    const from = inst.lod
    inst.lod = want
    if (fade && from >= -1 && !inst.nearHidden && startFade(inst, from, want)) return
    show(inst, want)
  }

  /** The geometry id of part k at a level, or -1 where the part is not drawn. */
  function levelGeometry(model, k, level) {
    if (level < 0) return -1
    const ids = model.partIds[k]
    if (level === 0) return ids[0]
    const hasLod1 = Boolean(model.lods[0])
    if (level === 1) return hasLod1 ? ids[1] : ids[0]
    if (model.lods[1]) return ids[2]
    return hasLod1 && ids[1] !== -1 ? ids[1] : ids[0]
  }

  /** Write the fade (the colour's alpha) of one instance id. */
  function setFade(mesh, id, alpha) {
    mesh.getColorAt(id, _v4)
    _v4.w = alpha
    mesh.setColorAt(id, _v4)
  }

  /** Show a level at once (any fade under way ends first). */
  function show(inst, level) {
    if (inst.fade) endFade(inst)
    const model = inst.model
    let any = false
    model.parts.forEach((part, k) => {
      const g = levelGeometry(model, k, level)
      if (g === -1) {
        part.mesh.setVisibleAt(inst.ids[k], false)
      } else {
        part.mesh.setGeometryIdAt(inst.ids[k], g)
        part.mesh.setVisibleAt(inst.ids[k], true)
        any = true
      }
      if (inst.faded) setFade(part.mesh, inst.ids[k], 1)
    })
    inst.faded = false
    inst.shown = any
  }

  /**
   * Cross-fade from level `from` to `to` (-1: nothing). Each part whose geometry
   * changes gets a ghost showing the old one fading out while the instance's own
   * id shows the new one fading in. A fade under way carries its progress over,
   * so a turn back mid-fade does not jump. False when a batch has no room.
   */
  function startFade(inst, from, to) {
    const model = inst.model
    const parts = model.parts
    let carried = 1
    if (inst.fade) {
      carried = Math.min(1, Math.max(0, (fadeClock - inst.fade.start) / fadeSeconds))
      endFade(inst)
    }
    const changes = []
    for (let k = 0; k < parts.length; k++) {
      const a = levelGeometry(model, k, from)
      const b = levelGeometry(model, k, to)
      if (a !== b) changes.push([k, a, b])
    }
    if (!changes.length) return false
    for (const [k, a] of changes) {
      if (a === -1) continue
      const mesh = parts[k].mesh
      if (mesh.maxInstanceCount - mesh.instanceCount < GHOST_RESERVE + changes.length) return false
    }
    // a fresh fade starts a little late (fixed per instance); a carried one is set so its shares stay where they were
    const start = carried < 1 ? fadeClock - (1 - carried) * fadeSeconds : fadeClock + FADE_JITTER * inst.jitter
    const ghosts = parts.map(() => -1)
    let any = false
    for (let k = 0; k < parts.length; k++) {
      const mesh = parts[k].mesh
      const id = inst.ids[k]
      const change = changes.find(c => c[0] === k)
      if (!change) {
        // unchanged part: drawn as it is, whole
        if (inst.faded) setFade(mesh, id, 1)
        if (mesh.getVisibleAt(id)) any = true
        continue
      }
      const [, a, b] = change
      if (a !== -1) {
        const ghost = mesh.addInstance(a)
        mesh.getMatrixAt(id, _gm)
        mesh.setMatrixAt(ghost, _gm)
        mesh.getColorAt(id, _v4)
        _v4.w = -(2 + start)
        mesh.setColorAt(ghost, _v4)
        mesh.ghosts.set(id, ghost)
        ghosts[k] = ghost
        any = true
      }
      if (b !== -1) {
        mesh.setGeometryIdAt(id, b)
        mesh.setVisibleAt(id, true)
        setFade(mesh, id, 2 + start)
        any = true
      } else {
        mesh.setVisibleAt(id, false)
      }
    }
    inst.faded = true
    inst.fade = { start, end: start + fadeSeconds, ghosts }
    inst.shown = any
    fading.add(inst)
    return true
  }

  /** End a fade: its ghosts go (the instance's own ids already show the new level). */
  function endFade(inst) {
    const fade = inst.fade
    inst.model.parts.forEach((part, k) => {
      const ghost = fade.ghosts[k]
      if (ghost === -1) return
      part.mesh.deleteInstance(ghost)
      part.mesh.ghosts.delete(inst.ids[k])
    })
    inst.fade = null
    fading.delete(inst)
    if (inst.lod < 0) inst.shown = false
  }

  /** Advance the fade clock and retire the fades that are over. */
  function advanceFades(dt) {
    fadeClock += Math.min(Math.max(dt, 0), FADE_MAX_STEP)
    fadeUniform.value = fadeClock
    for (const inst of fading) if (fadeClock >= inst.fade.end) endFade(inst)
  }

  function refresh(fade = false) {
    settings()
    for (const inst of live) place(inst, fade)
  }

  let lastTick = -1
  function tick(dt) {
    if (!built) return
    const now = performance.now()
    if (now - lastTick < 4) return
    lastTick = now
    advanceFades(dt)
    ctx.renderer.camera.getWorldPosition(eye)
    hideAroundEye()
    since += dt
    if (since < UPDATE_EVERY) return
    const moved = Math.hypot(eye.x - lastX, eye.z - lastZ)
    if (moved < UPDATE_MOVE && since < UPDATE_EVERY * 5) return
    since = 0
    lastX = eye.x
    lastZ = eye.z
    // fade the swaps of an ordinary move; a teleport (or the first refresh) swaps at once
    refresh(moved < FADE_JUMP)
  }

  /** Instances hidden because the camera stands inside them. */
  const nearHidden = new Set()

  /** True when the eye lies inside the instance's box (its own yaw and scale), grown by NEAR_MARGIN. */
  function holdsEye(inst) {
    const box = inst.model.box
    if (!box || box.isEmpty()) return false
    const r = inst.record
    const dx = eye.x - inst.x
    const dz = eye.z - inst.z
    if (Math.abs(dx) > NEAR_REACH || Math.abs(dz) > NEAR_REACH) return false
    const yaw = r.yaw || 0
    const c = Math.cos(yaw)
    const sn = Math.sin(yaw)
    // into the instance's frame: undo the yaw, then the scale
    const sx = r.sx ?? r.scale ?? 1
    const sy = r.sy ?? r.scale ?? 1
    const sz = r.sz ?? r.scale ?? 1
    const lx = (c * dx - sn * dz) / sx
    const lz = (sn * dx + c * dz) / sz
    const ly = (eye.y - (inst.y - (r.sink ?? 0.05))) / sy
    return (
      lx > box.min.x - NEAR_MARGIN / sx && lx < box.max.x + NEAR_MARGIN / sx &&
      lz > box.min.z - NEAR_MARGIN / sz && lz < box.max.z + NEAR_MARGIN / sz &&
      ly > box.min.y - NEAR_MARGIN / sy && ly < box.max.y + NEAR_MARGIN / sy
    )
  }

  function hideAroundEye() {
    for (const inst of nearHidden) {
      if (live.has(inst) && holdsEye(inst)) continue
      nearHidden.delete(inst)
      inst.nearHidden = false
      if (live.has(inst)) {
        inst.lod = -2
        place(inst)
      }
    }
    for (const inst of live) {
      if (inst.nearHidden || !inst.shown || !holdsEye(inst)) continue
      inst.nearHidden = true
      nearHidden.add(inst)
      inst.lod = -2
      place(inst)
    }
  }

  function forceRefresh() {
    lastX = NaN
    since = 1
    for (const inst of live) inst.lod = -2
    ctx.renderer.camera.getWorldPosition(eye)
    refresh()
  }

  // ---- chunk events
  const offLoad = ctx.events.on('chunk:load', ({ key }) => {
    if (!built) return
    generate()
    // The chunks of the plan are 128 m squares like core/chunks.js's, so the keys agree.
    loadChunk(key)
  })
  const offUnload = ctx.events.on('chunk:unload', ({ key }) => unloadChunk(key))
  const offQuality = ctx.events.on('quality:change', () => forceRefresh())
  // the pause menu holds the world still while it is drawn: end the fades so no stipple waits behind it
  const offPause = ctx.events.on('pause', ({ paused } = {}) => { if (paused) for (const inst of [...fading]) show(inst, inst.lod) })

  /** Triangles drawn by the scatter now (before the shadow pass doubles the casters), by owner. */
  function drawn() {
    const out = { total: 0 }
    for (const inst of live) {
      if (!inst.shown || inst.lod < 0) continue
      const model = inst.model
      const level = inst.lod === 2 ? (model.lods[1] ? 2 : model.lods[0] ? 1 : 0) : inst.lod === 1 ? (model.lods[0] ? 1 : 0) : 0
      let tris = 0
      model.partTris.forEach(t => { tris += t[level] || 0 })
      out[inst.record.owner] = (out[inst.record.owner] || 0) + tris
      out.total += tris
    }
    return out
  }

  function loaded() {
    return [...chunks.values()].filter(c => c.live).length
  }

  function dispose() {
    offLoad()
    offUnload()
    offQuality()
    offPause()
    if (offPack) offPack()
    for (const inst of [...live]) despawn(inst)
    for (const mesh of batches.values()) {
      scene.remove(mesh)
      mesh.dispose()
    }
    scene.remove(root)
  }

  return {
    root,
    plan,
    excl,
    models,
    batches,
    stats: () => ({ ...stats, drawn: drawn(), chunksLoaded: loaded(), chunksPlanned: chunks.size, batches: batches.size, density, drawDistance, fading: fading.size }),
    prepare,
    build,
    generate,
    tick,
    forceRefresh,
    loadChunk,
    unloadChunk,
    live,
    // A model whose pack still streams answers with its bounds only ({ box, size, proxy: true }).
    model: name => models.get(name) || proxies.get(name),
    has: name => models.has(name) || proxies.has(name),
    pending: () => [...pendingPacks],
    rng: (label, base = seed) => createRng(hashSeed(base, label)),
    dispose,
  }
}

/**
 * The packs loaded before the first frame: the country of the spawn point (a
 * ?at= site or point, else the courtyard gate). The rest streams.
 */
function firstPacks(ctx) {
  const at = ctx.config.flags.at
  let x
  let z
  if (at && Number.isFinite(at.x)) [x, z] = [at.x, at.z]
  else if (at && at.site) {
    const site = ctx.layout.sites.find(entry => entry.id === at.site)
    if (site) [x, z] = [site.arrive.x, site.arrive.z]
  }
  if (x === undefined && ctx.layout.spawn) [x, z] = [ctx.layout.spawn.x, ctx.layout.spawn.z]
  const w = x !== undefined && ctx.terrain && ctx.terrain.biomeAt ? ctx.terrain.biomeAt(x, z).w : 0
  return w < 0.5 ? ['india'] : ['usa']
}

/**
 * A batch's ghosts (instance id -> ghost id while a fade draws both levels) follow
 * every matrix written to their instance, so a moving figure does not leave its old
 * level behind.
 */
function followGhosts(mesh) {
  const ghosts = new Map()
  const setMatrixAt = mesh.setMatrixAt
  mesh.ghosts = ghosts
  mesh.setMatrixAt = function (id, matrix) {
    setMatrixAt.call(this, id, matrix)
    const ghost = ghosts.get(id)
    if (ghost !== undefined) setMatrixAt.call(this, ghost, matrix)
    return this
  }
}

const fract = v => v - Math.floor(v)

/** Instance capacity of each material's batch (houses use 4 to 5 materials, so Matte is the largest). */
const INSTANCES = { Matte: 14000, Foliage: 7000, Cloth: 1500, Glass: 2500, Glow: 2500, Gold: 600 }

/** Exclusion shapes of the sites' pieces, spurs and arrival points (the blockout's own rules); once per scatter. */
export function reserveSites(ctx, scatter) {
  if (scatter.reserved) return
  scatter.reserved = true
  const { layout, route } = ctx
  for (const site of layout.sites) {
    for (const piece of site.pieces) {
      if (piece.run || !piece.size) continue
      const [w, d] = piece.size
      if (Math.max(w, d) <= 2) continue
      let x = piece.x
      let z = piece.z
      if (piece.at) {
        const pose = route.poseAt(piece.at.s, piece.at.offset)
        x = pose.x
        z = pose.z
      }
      if (x === undefined) continue
      scatter.excl.obb(x, z, piece.facing || 0, w / 2, d / 2, 'site')
      // a model reaching past its layout box (the Lincoln Memorial's stair) keeps a clear circle as well
      if (piece.reserveRadius) scatter.excl.circle(x, z, piece.reserveRadius, 'site')
    }
    scatter.excl.circle(site.arrive.x, site.arrive.z, 4.5, 'site')
  }
  // the whole spur, not only its control points (houses stood across the mouth of the India Gate avenue)
  // (only along the line as drawn: ground.js cuts each line at the main carriageway, and the monument loop's
  // crescent across the road is gone, so its ground is free again)
  const ground = ctx.terrain && ctx.terrain.ground
  for (const spur of layout.spurs) {
    const pts = spur.points || []
    const r = (spur.width || 5) / 2 + 3
    const line = ground && ground.spurs ? ground.spurs.find(entry => entry.id === spur.id && !entry.disc) : null
    const off = (x, z) => {
      let best = Infinity
      for (let i = 0; i < line.xs.length - 1; i++) {
        const ax = line.xs[i]
        const az = line.zs[i]
        const dx = line.xs[i + 1] - ax
        const dz = line.zs[i + 1] - az
        const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
        best = Math.min(best, Math.hypot(ax + dx * u - x, az + dz * u - z))
      }
      return best
    }
    const circle = (x, z) => {
      if (line && off(x, z) > r) return
      scatter.excl.circle(x, z, r, 'spur')
    }
    for (let i = 0; i < pts.length; i++) {
      circle(pts[i][0], pts[i][1])
      if (i === 0) continue
      const [ax, az] = pts[i - 1]
      const [bx, bz] = pts[i]
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 3)
      for (let k = 1; k < n; k++) circle(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n)
    }
  }
}
