/**
 * Props: the buildings and the street furniture of the road, placed by rule
 * from the layout and the seed.
 *
 *   1. Building rows (layout.buildings that have a model): Delhi lanes and the
 *      market street from DelhiHouse, the village, the Baltimore rowhouse
 *      streets from Rowhouse A to D (never the same one twice in a row), the
 *      New York shore and the Mall from the civic pack. A row's blockout is
 *      hidden once its model stands (blockout.hide(row id)).
 *   2. Frontage pieces: civic buildings (school, hospital, post office, fire
 *      station, stations, bank, cinema, petrol pump, playground, grounds)
 *      standing back from the road at chosen s.
 *   3. Street furniture and market props: see props-street.js rules below.
 *
 * Everything is pushed into the scatter plan (world/scatter.js) and shown by
 * chunk. Api: add(placements), remove(handles), stats(), exclude(), rows().
 */
import { getScatter, reserveSites } from './scatter.js'
import { createRng, hashSeed } from '../config.js'

const HALF_PI = Math.PI / 2

/** Linear-space colour multipliers: walls of Delhi in faded pink, mint, turquoise and limewash (the model is ochre). */
const DELHI_TINTS = [
  null, null, null,
  [1.04, 0.96, 1.9], // faded pink
  [0.88, 1.18, 1.7], // mint
  [1.08, 1.22, 2.2], // limewash
  [0.78, 1.05, 2.6], // turquoise
  [1.1, 1.1, 1.3], // sandy ochre
]
const BRICK_TINTS = [null, null, [0.94, 0.92, 0.92], [1.06, 1.02, 0.96], [0.9, 0.94, 1.0], [1.0, 0.96, 0.9]]
const ROWHOUSES = ['Rowhouse', 'RowhouseB', 'RowhouseC', 'RowhouseD']
/** The Delhi lanes: the original townhouse and five more with their own fronts (pack homes), never the same one twice running. */
const DELHI_FACES = ['DelhiHouse', 'DelhiHouseB', 'DelhiHouseC', 'DelhiHouseD', 'DelhiHouseE', 'DelhiHouseF', 'DelhiHouse']
/** American suburban houses along the parkway (pack homes). */
const SUBURBS = ['SuburbColonial', 'SuburbCraftsman', 'SuburbVictorian', 'SuburbRanch', 'SuburbCape']

/** Frontage pieces: one civic or commercial building standing back from the road at s. */
const FRONTAGE = [
  // India: the town edge where the market street becomes the highway, and the village
  { id: 'town-school', model: 'SchoolIN', s: 668, side: -1, setback: 20, mirror: false },
  { id: 'town-petrol', model: 'PetrolPump', s: 676, side: 1, setback: 11 },
  { id: 'town-hospital', model: 'HospitalIN', s: 702, side: 1, setback: 24, alt: [[714, 24], [720, 24], [708, 30]] },
  // the post office stands in the market row's left side, in a gap the row keeps for it (MARKET_GAPS)
  { id: 'market-post', model: 'PostOfficeIN', s: 350, side: -1, setback: 6, alt: [[350, 8], [348, 6], [352, 6]] },
  { id: 'town-fire', model: 'FireStationIN', s: 740, side: -1, setback: 24 },
  { id: 'town-playground', model: 'Playground', s: 655, side: -1, setback: 38, yawJitter: 0, alt: [[650, 40], [646, 40], [655, 44], [642, 38]] },
  { id: 'town-cricket', model: 'CricketGround', s: 810, side: -1, setback: 78 },
  { id: 'rail-station', model: 'RailwayStationIN', s: 625, side: 1, setback: 60 },
  // USA
  { id: 'harbour-post', model: 'PostOfficeUS', s: 2300, side: 1, setback: 14 },
  { id: 'row-fire', model: 'FireStationUS', s: 2470, side: 1, setback: 18 },
  { id: 'campus-hospital', model: 'HospitalUS', s: 2745, side: 1, setback: 30 },
  { id: 'parkway-school', model: 'SchoolUS', s: 2890, side: -1, setback: 32 },
  { id: 'parkway-ball', model: 'BaseballField', s: 2960, side: -1, setback: 60 },
  { id: 'park-1', model: 'Park01', s: 2610, side: 1, setback: 26 },
  { id: 'park-2', model: 'Park02', s: 3250, side: 1, setback: 50 },
  { id: 'park-3', model: 'Park03', s: 3330, side: -1, setback: 50, alt: [[3330, 34], [3334, 34], [3326, 34]] },
]
/** Stretches of a Delhi row kept free of houses for a frontage piece: row id -> [[from, to] in s]. */
const MARKET_GAPS = { 'market-left': [[338, 362]] }
/** Rowhouses on a tight bend (the line half way back shorter than 0.95 of the centre line) lose depth, down to this. */
const TIGHT_DEPTH = 0.55

/** Civic models placed along a row in place of a blockout row that has no model of its own. */
const CIVIC_ROWS = {
  // Art pass 2026-12-19: the street rows use the usa-streets pack's midrise blocks (shopfronts, awnings) and brick
  // warehouses, built for these rows; the civic halls stay as single frontage pieces and on the Mall.
  'newyork-shore': { models: ['MidriseBlockC', 'BrickWarehouseA', 'MidriseBlockF', 'Bank', 'MidriseBlockA', 'BrickWarehouseD'], gap: 5, tints: BRICK_TINTS },
  'harbour-warehouses': { models: ['BrickWarehouseB', 'BrickWarehouseE', 'BrickWarehouseC', 'BrickWarehouseF', 'BrickWarehouseA', 'BrickWarehouseD'], gap: 6, tints: [null, [0.95, 0.92, 0.9]] },
  // the Mumbai dock godowns (pack india, art pass 2026-12-19): three colourways of their own, so no tint
  'coast-godowns': { models: ['Godown01', 'Godown02', 'Godown03'], gap: 6, tints: [null] },
  // the Mall keeps its museum-like halls (no cinema on the Mall)
  'mall-halls': { models: ['PublicLibrary01', 'Bank', 'PublicLibrary02'], gap: 18, tints: [null] },
  // Art pass 2026-12-13: the avenue into Times Square and the canyon after it stood as tall grey-white slabs.
  // Art pass 2026-12-19: the midrise blocks with their shop storeys make the avenue; one cinema stays on each side.
  'avenue-left': { models: ['MidriseBlockB', 'Cinema', 'MidriseBlockD'], gap: 1.5, tints: BRICK_TINTS },
  'avenue-right': { models: ['MidriseBlockE', 'MidriseBlockC', 'Cinema'], gap: 1.5, tints: BRICK_TINTS },
  'canyon-left': { models: ['Cinema', 'Bank'], gap: 1.5, tints: BRICK_TINTS },
  'canyon-right': { models: ['FireStationUS', 'Cinema'], gap: 1.5, tints: BRICK_TINTS },
}

export async function create(ctx) {
  const scatter = getScatter(ctx)
  await scatter.build()
  const route = ctx.route
  const layout = ctx.layout
  const seed = ctx.config.seed
  const excl = scatter.excl
  const info = { rows: {}, frontage: {}, furniture: {}, misses: {} }
  const handles = []

  const pick = (rng, list) => list[Math.floor(rng() * list.length)]
  const modelOf = name => scatter.model(name)

  /**
   * Footprints (oriented boxes) of the buildings placed so far, props-local: scatter's exclusion grid reads only
   * the cell under a disc's centre, so a large footprint could stand in a neighbour's (the post office stood inside
   * three shop-houses).
   */
  const footprints = []
  /** True when two oriented boxes overlap by more than `margin` on every separating axis. */
  function boxesMeet(a, b, margin) {
    const axes = [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]]
    const dx = b.x - a.x
    const dz = b.z - a.z
    for (const [ux, uz] of axes) {
      const ra = a.hw * Math.abs(a.c * ux - a.s * uz) + a.hd * Math.abs(a.s * ux + a.c * uz)
      const rb = b.hw * Math.abs(b.c * ux - b.s * uz) + b.hd * Math.abs(b.s * ux + b.c * uz)
      if (Math.abs(dx * ux + dz * uz) >= ra + rb - margin) return false
    }
    return true
  }
  const standsIn = (box, margin = 0.3) => footprints.some(other => boxesMeet(box, other, margin))
  /**
   * True when the footprint's edge reaches a side road's carriageway or kerb (every 1.5 m round it): the scatter's
   * test reads only a disc at the centre, and the canyon's cinema would have stood 3 m into the Times Square loop.
   */
  function onSideRoad(box) {
    const ground = ctx.terrain && ctx.terrain.ground
    if (!ground || !ground.spurAt) return false
    for (const [u0, v0, u1, v1] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) {
      const n = Math.max(1, Math.ceil((Math.hypot((u1 - u0) * box.hw, (v1 - v0) * box.hd)) / 1.5))
      for (let k = 0; k <= n; k++) {
        const u = (u0 + ((u1 - u0) * k) / n) * box.hw
        const v = (v0 + ((v1 - v0) * k) / n) * box.hd
        const hit = ground.spurAt(box.x + u * box.c + v * box.s, box.z - u * box.s + v * box.c)
        if (hit && hit.line && hit.d < hit.half + 0.6) return true
      }
    }
    return false
  }

  // The civic pieces stand on thin forecourt and lawn plates 0.05-0.06 m above their floor, with no skirt under
  // them: seated with the floor 0.05 m down the plate lay level with the land and fought it, in shards where the
  // land dipped. 0.12 down (the old pivot seat's depth) keeps the plate under the land at the front.
  const PLATE_SINK = 0.12

  /**
   * Height to seat a model with a skirt (the walls run down below its floor): PLATE_SINK below the land at the
   * middle of its front, or of front and back ('mean', the suburb houses on their sloping lots), but never so high that
   * the lowest land under the footprint shows below the skirt. Returns { y, fit } (fit false when the fall is more
   * than the skirt covers: then it stays at the pivot seat or the skirt's reach, whichever is higher, so it is never
   * worse than the pivot seat at the front or the back), or null for a model with a skirt under 0.9 m (the parks,
   * the playground and the ball field keep the pivot seat: their ground is for the sites lane to level).
   */
  function seat(m, x, z, yaw, sx, sy, sz, mode) {
    const skirt = -m.box.min.y * sy
    if (skirt < 0.9) return null
    const c = Math.cos(yaw)
    const sn = Math.sin(yaw)
    const land = (lx, lz) => ctx.terrain.heightAt(x + lx * c + lz * sn, z - lx * sn + lz * c)
    const x0 = m.box.min.x * sx
    const x1 = m.box.max.x * sx
    const z0 = m.box.min.z * sz + 0.2
    const z1 = m.box.max.z * sz - 0.2
    const front = land((x0 + x1) / 2, z1)
    const back = land((x0 + x1) / 2, z0)
    let low = Infinity
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) low = Math.min(low, land(x0 + ((x1 - x0) * i) / 4, z0 + ((z1 - z0) * j) / 4))
    const want = (mode === 'mean' ? (front + back) / 2 : front) - PLATE_SINK
    const fit = want - low <= skirt - 0.1
    return { y: fit ? want : Math.max(low + skirt - 0.1, ctx.terrain.heightAt(x, z) - 0.12), fit }
  }

  /** True when the house footprint would reach the carriageway on the inside of a bend, or stand in water or a site. */
  function blocked(x, z, yaw, hw, hd, s) {
    if (route.water(x, z)) return true
    if (excl.hit(x, z, Math.min(hw, hd) * 0.8, new Set(['building', 'prop', 'tree', 'plant']))) return true
    const half = route.widthAt(s) / 2 + 1.2
    const out = {}
    for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const cx = x + Math.cos(yaw) * u * hw + Math.sin(yaw) * v * hd
      const cz = z - Math.sin(yaw) * u * hw + Math.cos(yaw) * v * hd
      route.nearest(cx, cz, out)
      if (out.distance < half) return true
    }
    return false
  }

  /** Counts why frontage() placed nothing (stats().misses: blocked, clear, fall); returns null. */
  const miss = why => {
    info.misses[why] = (info.misses[why] || 0) + 1
    return null
  }
  /**
   * One model with its front face on the line `setback` from the centre line. clear: never in a building already
   * placed; strict: only where the skirt covers the fall; mode 'mean': seated between front and back.
   * @returns {object|null} the record, or null when the spot is blocked
   */
  function frontage(model, s, side, setback, { yawJitter = 0, sx = 1, sy = 1, sz = 1, tint = null, mirror = false, owner = 'building', rank = 0, shiftZ = 0, skipBlock = false, clear = false, strict = false, mode = 'front' } = {}) {
    const m = modelOf(mirror ? model + '~m' : model) || modelOf(model)
    if (!m) return null
    const zmax = m.box.max.z * sz
    const pose = route.poseAt(s, side * (setback + zmax + shiftZ))
    const yaw = pose.heading + (side < 0 ? -HALF_PI : HALF_PI) + yawJitter
    const hw = ((m.box.max.x - m.box.min.x) / 2) * sx
    const hd = ((m.box.max.z - m.box.min.z) / 2) * sz
    // the footprint's centre is not the origin: shift the test box to where the walls are
    const cx = ((m.box.max.x + m.box.min.x) / 2) * sx
    const cz = ((m.box.max.z + m.box.min.z) / 2) * sz
    const bx = pose.x + cx * Math.cos(yaw) + cz * Math.sin(yaw)
    const bz = pose.z - cx * Math.sin(yaw) + cz * Math.cos(yaw)
    if (!skipBlock && blocked(bx, bz, yaw, hw * 0.98, hd, s)) return miss('blocked')
    const box = { x: bx, z: bz, c: Math.cos(yaw), s: Math.sin(yaw), hw, hd }
    // a civic piece, a civic row or a suburb house never stands in a building already placed
    if (clear && standsIn(box)) return miss('clear')
    if (clear && onSideRoad(box)) return miss('spur')
    // seated on the land at its front (doors at the pavement), the skirt taking the fall behind (F059)
    const at = seat(m, pose.x, pose.z, yaw, sx, sy, sz, mode)
    if (strict && at && !at.fit) return miss('fall')
    const record = scatter.plan.add({ model, mirror, x: pose.x, z: pose.z, ...(at ? { y: at.y + 0.12 } : {}), yaw, sx, sy, sz, tint, rank, owner, sink: 0.12, group: owner })
    record.footprint = { hw, hd, bx, bz }
    footprints.push(box)
    excl.obb(bx, bz, yaw, hw, hd, 'building')
    return record
  }

  /** Length of the facade line at this offset over `width` of centre line, per metre (1 on a straight). */
  function facadeStretch(s, width, offset) {
    const a = route.poseAt(s - width / 2, offset)
    const b = route.poseAt(s + width / 2, offset)
    const k = Math.hypot(b.x - a.x, b.z - a.z) / width
    return k > 0.5 && k < 2 ? k : 1
  }

  function rows(plan) {
    reserveSites(ctx, scatter)
    const byId = new Map(layout.buildings.map(row => [row.id, row]))
    // ---- Delhi lanes, the market street and the village
    for (const row of layout.buildings) {
      if (!row.assets.length || !/delhi|market|village/.test(row.id)) continue
      const rng = createRng(hashSeed(seed, 'row:' + row.id))
      const village = /village/.test(row.id)
      let cursor = row.from + rng() * (village ? 6 : 0.5)
      let n = 0
      let last = null
      let previousShop = null
      let previousFace = null
      while (cursor < row.to) {
        const mirror = rng() < 0.5
        const sx = village ? 0.78 + rng() * 0.2 : 1 + rng() * 0.28
        const sy = village ? 0.62 + rng() * 0.18 : 0.94 + rng() * 0.14
        const sz = village ? 0.8 : 1 + rng() * 0.08
        // the market is shop-houses: twelve fronts, never the same one twice running
        let shop = null
        if (/market/.test(row.id) && modelOf('ShopHouse01')) {
          do shop = 'ShopHouse' + String(1 + Math.floor(rng() * 12)).padStart(2, '0')
          while (shop === previousShop)
          previousShop = shop
        }
        // lane houses: one of six fronts (the village keeps the plain original, squashed low)
        let face = 'DelhiHouse'
        if (!shop && !village && modelOf('DelhiHouseB')) {
          do face = DELHI_FACES[Math.floor(rng() * DELHI_FACES.length)]
          while (face === previousFace)
          previousFace = face
        }
        const m = modelOf(shop || face)
        const width = (m.box.max.x - m.box.min.x) * (shop ? 1 : sx)
        // the terraces touch at their fronts: on a bend the facade line is longer (outside) or shorter (inside)
        // than the centre line, so the step along s is the house's width measured on the facade line
        const stretch = village ? 1 : facadeStretch(cursor + width / 2, width, row.side * row.setback)
        const span = width / stretch
        // and the box, not the origin, is centred on its share of the row (some fronts are not symmetric)
        const box = ((!shop && mirror && modelOf(face + '~m')) || m).box
        const mid = ((box.min.x + box.max.x) / 2) * (shop ? 1 : sx)
        const s = cursor + span / 2 - (village ? 0 : (row.side < 0 ? mid : -mid) / stretch)
        if (cursor + span > row.to + 0.5) break
        // a stretch kept for a frontage piece (the post office in the market's left side): the row resumes after it
        const gap = (MARKET_GAPS[row.id] || []).find(([a, b]) => cursor < b && cursor + span > a)
        if (gap) {
          cursor = gap[1]
          continue
        }
        const tint = DELHI_TINTS[Math.floor(rng() * DELHI_TINTS.length)]
        // a slight splay and stagger only (2026-12-20: more opened slits between neighbours)
        const jitter = (rng() - 0.5) * 0.06
        // the splay turns the house about its origin, behind the front: slide it back so the front corners stay put
        const sAt = village || shop ? s : s + (row.side * box.max.z * sz * Math.sin(jitter)) / stretch
        const model = shop ? shop : face
        const rec = frontage(model, sAt, row.side, row.setback + (village ? 2 : rng() * 0.25 - 0.05), shop ? { owner: 'building' } : { sx, sy, sz, mirror, tint: face === 'DelhiHouse' ? tint : null, yawJitter: jitter, owner: 'building' })
        cursor += span + (village ? row.gap * (0.6 + rng()) : row.gap)
        if (rec) {
          n++
          last = rec
        } else if (!village) {
          // a gap in the row (a site, a spur or a bend): the next house starts after it
          cursor += 0
        }
      }
      info.rows[row.id] = n
    }
    // ---- the Baltimore rowhouse streets: A to D, never the same twice in a row
    for (const row of layout.buildings) {
      if (!/^rowhouses/.test(row.id)) continue
      const rng = createRng(hashSeed(seed, 'row:' + row.id))
      let cursor = row.from
      let previous = -1
      let n = 0
      const width = 4.8
      const corners = row.side < 0 ? [2562] : [2478, 2656]
      // the houses touch at their fronts: on a bend the step along s is the width measured on the facade line (F060)
      const offset = row.side * row.setback
      const depth = modelOf('Rowhouse') ? modelOf('Rowhouse').box.max.z - modelOf('Rowhouse').box.min.z : 9.7
      while (cursor + width / 2 <= row.to + 0.5) {
        const stretch = facadeStretch(cursor + width / 2, width, offset)
        const span = width / stretch
        const s = cursor + span / 2
        const corner = corners.some(c => Math.abs(s - c) < 6)
        if (corner) {
          // a corner store: wider, with its door on the chamfered corner
          const m = modelOf('CornerStore')
          const w = m.box.max.x - m.box.min.x
          const ws = w / facadeStretch(cursor + w / 2, w, offset)
          const cmid = facadeStretch(cursor + ws / 2, w, row.side * (row.setback + (m.box.max.z - m.box.min.z) / 2))
          const csz = cmid < 0.95 ? Math.max(TIGHT_DEPTH, 1 - (0.95 - cmid) * 2.5) : 1
          const rec = frontage('CornerStore', cursor + ws / 2, row.side, row.setback - 0.5, { owner: 'building', mirror: false, tint: pick(rng, BRICK_TINTS), sz: csz })
          if (rec) {
            n++
            cursor += ws
            corners.splice(corners.findIndex(c => Math.abs(s - c) < 6), 1)
            previous = -1
            continue
          }
        }
        let k
        do k = Math.floor(rng() * 4)
        while (k === previous)
        previous = k
        // on the inside of a tight bend the backs close in on each other: a shallower house keeps them apart
        // (the stretch half way back, 0.73 at s 2659 right: 0.55 of the depth there)
        const mid = facadeStretch(s, width, row.side * (row.setback + depth / 2))
        const sz = mid < 0.95 ? Math.max(TIGHT_DEPTH, 1 - (0.95 - mid) * 2.5) : 1
        const rec = frontage(ROWHOUSES[k], s, row.side, row.setback, { mirror: rng() < 0.5, tint: pick(rng, BRICK_TINTS), sy: 0.98 + rng() * 0.05, sz, owner: 'building' })
        if (rec) n++
        cursor += span
      }
      info.rows[row.id] = n
    }
    // ---- the suburban houses of the parkway: five different houses in turn, each on its own lawn
    for (const row of layout.buildings) {
      if (!/^suburb/.test(row.id) || !modelOf('SuburbColonial')) continue
      const rng = createRng(hashSeed(seed, 'row:' + row.id))
      let cursor = row.from + 2
      let previous = -1
      let n = 0
      while (cursor < row.to - 8) {
        let k
        do k = Math.floor(rng() * SUBURBS.length)
        while (k === previous)
        previous = k
        const m = modelOf(SUBURBS[k])
        const width = m.box.max.x - m.box.min.x
        const mirror = rng() < 0.5
        const yawJitter = (rng() - 0.5) * 0.05
        // each house on its own lot: where it would stand in its neighbour's, it moves on a little (F065); on the
        // sloping lots it sits at the mean of its front and back (F059)
        let rec = null
        for (let shift = 0; shift <= 6 && !rec; shift += 1.5) {
          rec = frontage(SUBURBS[k], cursor + shift + width / 2, row.side, row.setback, { mirror, owner: 'building', yawJitter, clear: true, mode: 'mean' })
          if (rec) cursor += shift
        }
        if (rec) n++
        cursor += width + row.gap
      }
      info.rows[row.id] = n
    }
    // ---- civic models along a row that had no model of its own
    for (const [id, spec] of Object.entries(CIVIC_ROWS)) {
      const row = byId.get(id)
      // with none of its models known (a pack missing) the loop below would never advance
      if (!row || !spec.models.some(name => modelOf(name))) continue
      const rng = createRng(hashSeed(seed, 'civic:' + id))
      let cursor = row.from
      let n = 0
      let k = 0
      // a spur mouth, a site or a neighbour in the way: the same model is tried 2 m on, up to
      // 6 m, then the next model from the same start (the canyon's 38 m row got only two tries, a whole stride
      // per try, F011); when none fits, the start moves on 8 m
      let start = cursor
      let miss = 0
      let tried = 0
      while (cursor < row.to - 12) {
        const name = spec.models[k % spec.models.length]
        const m = modelOf(name)
        if (!m) {
          k++
          if (++tried > spec.models.length) break
          continue
        }
        const w = m.box.max.x - m.box.min.x
        const s = cursor + w / 2
        if (s + w / 2 > row.to + 6) break
        const tint = pick(rng, spec.tints)
        // (not strict about the fall: the avenue's land drops 1.2-1.6 m behind the front everywhere, so a row
        // that waited for level ground would stand empty; the seat takes what the skirt allows)
        const rec = frontage(name, s, row.side, row.setback, { owner: 'building', tint, sy: 1, clear: true })
        if (rec) {
          n++
          k++
          cursor += w + spec.gap + rng() * 4
          start = cursor
          miss = 0
          tried = 0
        } else if (++miss < 4) cursor += 2
        else {
          miss = 0
          k++
          if (++tried < spec.models.length) cursor = start
          else {
            tried = 0
            start += 8
            cursor = start
          }
        }
      }
      info.rows[id] = n
    }
    // ---- the frontage pieces
    // each at its own spot or the first of its alternatives that is clear of the buildings already standing and
    // level enough for its skirt; failing those, its own spot with the seat lowered to the skirt
    for (const item of FRONTAGE) {
      const m = modelOf(item.model)
      if (!m) continue
      const base = { owner: 'building', yawJitter: item.yawJitter ?? 0, skipBlock: false, clear: true }
      let rec = null
      for (const [s, setback] of [[item.s, item.setback], ...(item.alt || [])]) {
        rec = frontage(item.model, s, item.side, setback, { ...base, strict: true })
        if (rec) break
      }
      if (!rec) rec = frontage(item.model, item.s, item.side, item.setback, base)
      info.frontage[item.id] = Boolean(rec)
    }
    // hide the blockout of every row that now stands as models; keep trees and props out of the blocks that remain
    const blockout = ctx.systems.blockout
    if (blockout && blockout.hide) {
      // a civic row's blockout goes even when none of its models fitted (canyon-right never can): bare land reads
      // better than a paper-white slab at the end of the Times Square vista (F011)
      const hidden = new Set(Object.keys(info.rows).filter(id => info.rows[id] > 0 || id in CIVIC_ROWS))
      for (const id of hidden) blockout.hide(id)
      const remaining = []
      for (const piece of blockout.pieces.values()) {
        if (piece.kind !== 'building' || hidden.has(piece.group)) continue
        excl.obb(piece.x, piece.z, piece.facing, piece.size[0] / 2 + 0.5, piece.size[1] / 2 + 0.5, 'blockout')
        remaining.push(piece.group)
      }
      info.blockoutLeft = [...new Set(remaining)]
    }
  }
  scatter.plan.generator(10, rows)

  // ------------------------------------------------------- street furniture
  const LAMPS = [
    { id: 'bridge', from: 1540, to: 1785, step: 25, sides: [-1, 1], off: 7.35, deck: true },
    { id: 'seawall', from: 1805, to: 2010, step: 26, sides: [1], off: 3.9 },
    { id: 'avenue', from: 2020, to: 2205, step: 21, sides: [-1, 1], off: 3.4, alt: true },
    { id: 'harbour', from: 2262, to: 2450, step: 26, sides: [-1, 1], off: 3.9, alt: true },
    { id: 'rowhouses', from: 2462, to: 2672, step: 28, sides: [-1, 1], off: 3.85, alt: true },
    { id: 'campus', from: 2692, to: 2830, step: 22, sides: [-1, 1], off: 3.5 },
    { id: 'parkway', from: 2850, to: 3030, step: 38, sides: [-1, 1], off: 4.2, alt: true },
    { id: 'mall', from: 3050, to: 3420, step: 32, sides: [-1, 1], off: 4.3 },
  ]
  const HYDRANT_ZONES = [[1810, 2005, 52], [2030, 2200, 44], [2262, 2450, 60], [2462, 2672, 48], [2692, 2830, 70], [3050, 3400, 90]]
  const MAILBOX_ZONES = [[1830, 2000, 85], [2300, 2440, 80], [2470, 2670, 72], [2700, 2830, 80]]
  const LADDERS = [2122, 2300, 2470, 2560, 2650, 2845, 3045, 3160]
  /** Crossings of the harbour, the parkway and the Mall get a mast arm on the right; the rowhouse streets keep posts. */
  const MAST_ARMS = new Set([2300, 2845, 3045, 3160])
  const BENCH_ZONES = [
    { from: 1815, to: 2000, step: 42, off: 5.3, sides: [1] },
    { from: 2270, to: 2445, step: 46, off: 5.3, sides: [1] },
    { from: 2700, to: 2828, step: 38, off: 5.2, sides: [-1, 1] },
    { from: 3060, to: 3410, step: 44, off: 5.8, sides: [-1, 1] },
    { from: 2860, to: 3020, step: 60, off: 6.0, sides: [1] },
  ]

  const free = (x, z, r = 0.6) => !excl.hit(x, z, r, new Set(['tree-crown', 'plant', 'tree']))

  /**
   * True when a point keeps out of every site's arrival: 6 m round where the car is set down, and the follow
   * camera's corridor behind it (16 m back, 4 m either side). A signal head filled the monument's arrival view (F069).
   */
  function clearOfArrivals(x, z) {
    for (const site of layout.sites) {
      const a = site.arrive
      if (!a) continue
      const dx = x - a.x
      const dz = z - a.z
      if (Math.hypot(dx, dz) < 6) return false
      const fx = Math.sin(a.heading)
      const fz = Math.cos(a.heading)
      const along = dx * fx + dz * fz
      if (along < 0 && along > -16 && Math.abs(dx * fz - dz * fx) < 4) return false
    }
    return true
  }

  /** Own radius of each prop across the road, for the clearance rule below (metres). */
  const PROP_R = { StreetLamp: 0.2, FireHydrant: 0.25, Mailbox: 0.4, ParkBench: 0.45, TrafficLight: 0.3, AutoRickshaw: 0.85, FruitCart: 1.0, Charpai: 0.6, HandPump: 0.3 }
  const EDGE_GAP = 1.2 // least gap between the road edge and a prop's near side, on a straight
  /**
   * Offset from the centre line that keeps a prop clear of the road: the asked offset, or the road edge + 1.2 m +
   * the prop's own radius, plus up to 2.5 m more on the outside of a bend (a car that cuts the bend swings wide).
   */
  function clearOff(s, side, off, r) {
    const dh = route.headingAt(Math.min(route.length, s + 8)) - route.headingAt(Math.max(0, s - 8))
    const turn = dh - Math.round(dh / (2 * Math.PI)) * 2 * Math.PI
    const bend = Math.abs(turn) / 16 // rad per metre
    const outside = side * turn > 0
    return Math.max(off, route.widthAt(s) / 2 + EDGE_GAP + r + (outside ? Math.min(2.5, bend * 40) : 0))
  }

  /**
   * A free spot for a prop of radius r: the asked place pushed out to the clearance rule, else slid along the road
   * by a few metres (and to the other side) until the footpath has room. Returns { pose, side } or null.
   */
  function spot(s, side, off, r, freeR, hitR, sides = [side, -side]) {
    const blockers = new Set(['tree-crown', 'plant', 'tree', 'building'])
    for (const ds of [0, 3, -3, 6, -6, 10, -10]) {
      for (const sd of sides) {
        const s2 = s + ds
        const pose = route.poseAt(s2, sd * clearOff(s2, sd, off, r))
        if (free(pose.x, pose.z, freeR) && !excl.hit(pose.x, pose.z, hitR, blockers) && !route.water(pose.x, pose.z)) return { pose, side: sd }
      }
    }
    return null
  }

  /**
   * A mast-arm signal (art pass 2026-12-19) on the right-hand kerb before a crossing: the pole keeps the props'
   * clearance, the 5 m arm reaches over the near lane and the heads face the car coming up the road. The model's
   * arm runs along its +X and its heads face +Z, so it stands mirrored and turned a quarter from facing the road.
   */
  function mastArm(s) {
    for (const ds of [0, 2.5, -2.5]) {
      const off = clearOff(s + ds, 1, 4.15, PROP_R.TrafficLight)
      const p = route.poseAt(s + ds, off)
      if (!free(p.x, p.z, 0.5) || route.water(p.x, p.z) || !clearOfArrivals(p.x, p.z)) continue
      const yaw = p.heading + HALF_PI + HALF_PI
      scatter.plan.add({ model: 'TrafficLightArm', mirror: true, x: p.x, z: p.z, yaw, rank: 0, owner: 'prop', sink: 0.04 })
      excl.circle(p.x, p.z, 0.6, 'prop')
      return true
    }
    return false
  }

  /** Put a prop beside the road: its yaw faces the road (or along it). */
  function beside(model, s, side, off, { deck = false, tint = null, scale = 1, jitter = 0, rank = 0, collide = true } = {}) {
    let pose = null
    for (const ds of deck ? [0] : [0, 2.5, -2.5, 5, -5]) {
      const o = deck ? off : clearOff(s + ds, side, off, PROP_R[model] || 0.3)
      const p = route.poseAt(s + ds, side * o)
      if (model === 'TrafficLight' && !clearOfArrivals(p.x, p.z)) continue
      if (free(p.x, p.z, 0.5) && (deck || !route.water(p.x, p.z))) { pose = p; break }
    }
    if (!pose) return null
    const toRoad = pose.heading + (side < 0 ? -HALF_PI : HALF_PI)
    const yaw = toRoad + jitter
    const record = scatter.plan.add({ model, x: pose.x, z: pose.z, yaw, scale, tint, rank, owner: 'prop', collide, sink: 0.04 })
    excl.circle(pose.x, pose.z, 0.6, 'prop')
    return record
  }

  function furniture() {
    const counts = {}
    const bump = k => (counts[k] = (counts[k] || 0) + 1)
    const rng = createRng(hashSeed(seed, 'furniture'))
    for (const row of LAMPS) {
      let k = 0
      for (const side of row.sides) {
        for (let s = row.from + (row.alt && side > 0 ? row.step / 2 : 0); s < row.to; s += row.step) {
          if (beside('StreetLamp', s, side, row.off + (rng() - 0.5) * 0.15, { rank: 0, deck: row.deck })) { k++; bump('lamp') }
        }
      }
      info.furniture[row.id] = k
    }
    for (const [from, to, step] of HYDRANT_ZONES) {
      let side = 1
      for (let s = from + 12; s < to; s += step * (0.8 + rng() * 0.4)) {
        side = -side
        if (beside('FireHydrant', s, side, 3.95, { rank: 0.1 })) bump('hydrant')
      }
    }
    for (const [from, to, step] of MAILBOX_ZONES) {
      for (let s = from + 20; s < to; s += step * (0.85 + rng() * 0.3)) {
        const side = rng() < 0.6 ? 1 : -1
        if (beside('Mailbox', s, side, 4.1, { rank: 0.1 })) bump('mailbox')
      }
    }
    for (const z of BENCH_ZONES) {
      for (const side of z.sides) {
        for (let s = z.from + (side < 0 ? z.step / 2 : 0); s < z.to; s += z.step * (0.9 + rng() * 0.2)) {
          if (beside('ParkBench', s, side, z.off, { rank: 0.05 })) bump('bench')
        }
      }
    }
    for (const s of LADDERS) {
      for (const side of [-1, 1]) {
        if (side > 0 && MAST_ARMS.has(s) && mastArm(s - 3.2)) bump('mastArm')
        else if (beside('TrafficLight', s - 3.2, side, 4.15, { rank: 0 })) bump('trafficLight')
      }
    }
    info.furniture.total = counts
  }
  scatter.plan.generator(20, furniture)

  // ------------------------------------------------- India: market and lane props
  /** Local point of a model placed at record (x, z, yaw) -> world x, z. */
  const toWorld = (rec, lx, lz) => [rec.x + lx * Math.cos(rec.yaw) + lz * Math.sin(rec.yaw), rec.z - lx * Math.sin(rec.yaw) + lz * Math.cos(rec.yaw)]
  scatter.slots = scatter.slots || []

  function indiaProps() {
    const rng = createRng(hashSeed(seed, 'india-props'))
    const counts = {}
    const bump = k => (counts[k] = (counts[k] || 0) + 1)
    // parked auto-rickshaws on the footpaths of the lanes and the market street
    for (const [from, to, n, off] of [[40, 300, 7, 3.75], [330, 620, 9, 4.6]]) {
      for (let i = 0; i < n; i++) {
        const s = from + ((i + rng() * 0.8) / n) * (to - from)
        const side = rng() < 0.5 ? -1 : 1
        const sp = spot(s, side, off, PROP_R.AutoRickshaw, 1.2, 1.4)
        if (!sp) continue
        const pose = sp.pose
        const rec = scatter.plan.add({ model: 'AutoRickshaw', x: pose.x, z: pose.z, yaw: pose.heading + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.12, rank: 0.05, owner: 'prop', sink: 0.02 })
        excl.circle(pose.x, pose.z, 1.5, 'prop')
        bump('auto')
      }
    }
    // fruit carts along the market street, a vendor slot at the end of each
    for (const [from, to, step] of [[336, 396, 30], [400, 620, 52], [60, 290, 95]]) {
      for (let s = from + rng() * 10; s < to; s += step * (0.8 + rng() * 0.4)) {
        const side = from < 300 ? (rng() < 0.5 ? -1 : 1) : s < 396 ? (rng() < 0.5 ? -1 : 1) : 1
        const off = clearOff(s, side, from < 300 ? 3.8 : 5.0, PROP_R.FruitCart)
        const pose = route.poseAt(s, side * off)
        if (!free(pose.x, pose.z, 1.5) || excl.hit(pose.x, pose.z, 1.6, new Set(['tree-crown', 'plant', 'tree', 'building']))) continue
        const yaw = pose.heading + HALF_PI * (side < 0 ? 1 : -1)
        const rec = scatter.plan.add({ model: 'FruitCart', x: pose.x, z: pose.z, yaw, rank: 0, owner: 'prop', sink: 0.02 })
        excl.circle(pose.x, pose.z, 1.8, 'prop')
        const [vx, vz] = toWorld(rec, 2.05, 0)
        scatter.slots.push({ kind: 'fruitVendor', x: vx, z: vz, yaw: pose.heading + (side < 0 ? -HALF_PI : HALF_PI) })
        bump('fruitCart')
      }
    }
    // charpais in front of houses, in the village and by the chai stall
    for (const [from, to, step, off] of [[60, 300, 60, 4.1], [336, 620, 70, 5.0], [905, 962, 12, 5.5]]) {
      for (let s = from + rng() * 8; s < to; s += step * (0.7 + rng() * 0.6)) {
        const side = rng() < 0.5 ? -1 : 1
        if (from === 336 && side < 0 && s > 392) continue
        const sp = spot(s, side, off, PROP_R.Charpai, 1, 1.1, from === 336 && s > 380 ? [1] : [side, -side])
        if (!sp) continue
        const pose = sp.pose
        scatter.plan.add({ model: 'Charpai', x: pose.x, z: pose.z, yaw: pose.heading + HALF_PI + (rng() - 0.5) * 0.2, rank: 0.1, owner: 'prop', sink: 0.02 })
        excl.circle(pose.x, pose.z, 1.1, 'prop')
        bump('charpai')
      }
    }
    // hand pumps: the village, the lanes, the highway
    for (const s of [180, 262, 912, 948, 1018, 1204]) {
      const side = s > 1000 ? -1 : s > 900 ? (s > 930 ? 1 : -1) : s < 200 ? 1 : -1
      const sp = spot(s, side, s < 300 ? 4.0 : route.widthAt(s) / 2 + 4, PROP_R.HandPump, 1, 1, [side])
      if (!sp) continue
      const pose = sp.pose
      scatter.plan.add({ model: 'HandPump', x: pose.x, z: pose.z, yaw: pose.heading + (side < 0 ? -HALF_PI : HALF_PI), rank: 0, owner: 'prop', sink: 0.02 })
      excl.circle(pose.x, pose.z, 1, 'prop')
      bump('handPump')
    }
    // by the chai stall: a charpai on each side of the counter and a slot for the cast
    const chai = layout.sites.find(site => site.id === 'chai')
    if (chai) {
      const stall = { x: chai.x, z: chai.z, yaw: chai.facing }
      for (const lx of [-3.6, 3.8]) {
        const [x, z] = toWorld(stall, lx, 2.4)
        scatter.plan.add({ model: 'Charpai', x, z, yaw: chai.facing + HALF_PI + (lx < 0 ? 0.15 : -0.1), rank: 0, owner: 'prop', sink: 0.02 })
        excl.circle(x, z, 1.1, 'prop')
        bump('charpai')
      }
      scatter.slots.push({ kind: 'chai', ...stall })
    }
    // hauled-up boats on the coast
    for (let s = 1366; s < 1520; s += 17 + rng() * 14) {
      for (const side of [1, -1]) {
        if (rng() < 0.4) continue
        for (let tries = 0; tries < 6; tries++) {
          const pose = route.poseAt(s, side * (route.widthAt(s) / 2 + 5 + rng() * 26))
          const wet = ctx.terrain.ground.waterAt(pose.x, pose.z)
          if (!wet.record || wet.sd < 2 || wet.sd > 9 || excl.hit(pose.x, pose.z, 2.5, new Set(['tree-crown', 'plant']))) continue
          scatter.plan.add({ model: 'Rowboat', x: pose.x, z: pose.z, yaw: pose.heading + (rng() - 0.5) * 0.6 + HALF_PI * (rng() < 0.5 ? 0 : 1), scale: 0.95 + rng() * 0.25, rank: 0.1, owner: 'prop', sink: 0.1 })
          excl.circle(pose.x, pose.z, 2.5, 'prop')
          bump('boat')
          break
        }
      }
    }
    info.furniture.india = counts
  }
  scatter.plan.generator(22, indiaProps)

  return {
    stats: () => ({ ...info, scatter: scatter.stats() }),
    /** Place assets at runtime (a placement is { model, x, z, yaw, ... }). */
    add(placements) {
      return placements.map(p => scatter.plan.add({ owner: 'api', ...p }))
    },
    remove(list) {
      for (const record of list) {
        const chunk = scatter.plan.chunks.get(`${Math.floor(record.x / 128)},${Math.floor(record.z / 128)}`)
        if (!chunk) continue
        chunk.records = chunk.records.filter(r => r !== record)
      }
    },
    exclude: (x, z, r) => excl.circle(x, z, r, 'api'),
    update(dt) {
      scatter.tick(dt)
    },
    dispose() {},
  }
}
