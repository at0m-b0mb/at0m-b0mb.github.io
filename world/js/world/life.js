/**
 * Life: the people along the road, in the idle pose their models carry
 * (the cast is "posed-static": one frozen pose each, so nothing animates and
 * nothing walks), by district and by the life blend of plan 3.8. Parked
 * vehicles come from props.js; ambient traffic comes later.
 *
 *   - the chai stall: the seller behind the counter, a customer, a pair on the bench;
 *   - the market street: shopkeepers in front of the shops, vendors at the fruit carts,
 *     women and school children on the footpaths;
 *   - the countryside, the river terrace and the coast: a few, by habit (fisher folk on the sand);
 *   - New York, Times Square, the harbour, Baltimore's stoops, the campus quad and benches,
 *     the parkway and the Mall: the American cast.
 * The Pentagon, the Capitol and the Qutub court carry no people at all (plan 2.4a, 3.8).
 * The Delhi lanes and the harbour are topped up to plan 3.8's numbers, and India Gate gets its visitors (6.1),
 * from their own seeds after everything else is placed (topUps).
 *
 * Api: stats(); the cast is also listed in CAST for the art directors.
 */
import { getScatter, reserveSites } from './scatter.js'
import { createRng, hashSeed } from '../config.js'

const HALF_PI = Math.PI / 2
const TAU = Math.PI * 2
const n3 = prefix => [1, 2, 3].map(i => `${prefix}0${i}`)

export const CAST = {
  seller: n3('ChaiSeller'), vendor: n3('FruitVendor'), kids: n3('SchoolKids'), shop: n3('Shopkeeper'), sitters: n3('StoopSitters'),
  salwar: n3('WomanSalwar'), sari: n3('WomanSari'),
  cricket: n3('CricketKids'), dog: n3('DogWalker'), reader: n3('ElderReader'), fisher: n3('FisherFolk'), kite: n3('KiteFlyer'),
  office: n3('OfficeGoer'), student: n3('Student'),
  bench: n3('BenchElder'), cart: n3('CartVendor'), jogger: n3('Jogger'), pier: n3('PierFisher'), prof: n3('Professor'), quad: n3('QuadStudents'),
  school: n3('SchoolRun'), // Baltimore children walked to school hand in hand (jointed since 2026-12-20: they walk)
}

/** Walkers per 100 m of road by district: [from, to, count per 100 m, cast, side offsets [min, max] from the centre line, no-go zones]. */
const WALKERS = [
  { id: 'delhi', from: 30, to: 305, d: 5.5, cast: ['sari', 'salwar', 'kids'], off: [3.1, 4.3] },
  { id: 'market', from: 320, to: 625, d: 9, cast: ['sari', 'salwar', 'kids', 'salwar'], off: [3.8, 5.4], skipLeft: [395, 605] },
  { id: 'fort-apron', from: 410, to: 600, d: 3.5, cast: ['sari', 'salwar', 'kids'], off: [9, 30], sides: [-1] },
  { id: 'countryside', from: 640, to: 1070, d: 1, cast: ['sari', 'salwar'], off: [4.5, 7] },
  { id: 'river', from: 1080, to: 1350, d: 2.5, cast: ['salwar', 'office', 'kite'], off: [5, 12], sides: [1] },
  { id: 'coast', from: 1360, to: 1520, d: 3, cast: ['fisher', 'fisher', 'sari'], off: [6, 20], sides: [1, -1] },
  // (art pass 2026-12-19: each country's cast mostly in its own country; a sari or salwar kameez now and then in New York)
  { id: 'newyork', from: 1810, to: 2005, d: 7, cast: ['office', 'jogger', 'dog', 'kite', 'student', 'office', 'jogger', 'student', 'dog', 'sari'], off: [4.6, 8], sides: [1] },
  { id: 'timessquare', from: 2030, to: 2200, d: 26, cast: ['office', 'student', 'prof', 'dog', 'office', 'jogger', 'student', 'office', 'prof', 'dog', 'office', 'salwar', 'jogger', 'student'], off: [3.3, 8] },
  { id: 'harbour', from: 2270, to: 2445, d: 5, cast: ['office', 'dog', 'jogger', 'student', 'school'], off: [4.5, 9] },
  { id: 'rowhouses', from: 2465, to: 2672, d: 4, cast: ['office', 'school', 'student', 'dog', 'school', 'jogger'], off: [3.6, 4.7] },
  { id: 'campus', from: 2695, to: 2830, d: 9, cast: ['student', 'quad', 'prof', 'student'], off: [4, 14] },
  { id: 'parkway', from: 2850, to: 2960, d: 1.5, cast: ['jogger', 'dog'], off: [5, 9], sides: [-1] },
  { id: 'mall', from: 3050, to: 3330, d: 8, cast: ['jogger', 'dog', 'kite', 'student', 'office', 'reader'], off: [5, 26] },
]

export async function create(ctx) {
  const scatter = getScatter(ctx)
  await scatter.build()
  const { route, layout } = ctx
  const seed = ctx.config.seed
  const excl = scatter.excl
  const info = { total: 0, byDistrict: {}, standing: {} }
  const pick = (rng, list) => list[Math.floor(rng() * list.length)]
  const toWorld = (rec, lx, lz) => [rec.x + lx * Math.cos(rec.yaw) + lz * Math.sin(rec.yaw), rec.z - lx * Math.sin(rec.yaw) + lz * Math.cos(rec.yaw)]

  const person = (model, x, z, yaw, district, { rank = 0.2, tint = null, sink = 0.02, scale = 1, stepped = false } = {}) => {
    const rec = scatter.plan.add({ model, x, z, yaw, scale, rank, tint, owner: 'person', collide: false, sink })
    if (stepped) rec.stepped = true
    info.total++
    info.byDistrict[district] = (info.byDistrict[district] || 0) + 1
  }

  /** The Pentagon, the Capitol and the Qutub court are people-free. */
  function barred(x, z) {
    const near = (a, b, r) => Math.hypot(x - a, z - b) < r
    return near(1400, 365, 150) || near(1264, -165, 110) || near(-905, 40, 36)
  }

  /** The countryside's solid footprints (its parked buses, barns, silos): its boxes in the exclusion grid. */
  function countrySolids() {
    const at = new Set()
    for (const chunk of scatter.plan.chunks.values()) for (const r of chunk.records) if (r.owner === 'country') at.add(`${r.x},${r.z}`)
    return (excl.shapes || []).filter(b => b.tag === 'building' && b.hw !== undefined && at.has(`${b.x},${b.z}`))
  }
  const inBox = (b, x, z, r) => {
    const u = (x - b.x) * b.c - (z - b.z) * b.s
    const v = (x - b.x) * b.s + (z - b.z) * b.c
    return Math.abs(u) < b.hw + r && Math.abs(v) < b.hd + r
  }

  function chai(slot) {
    const district = 'chai'
    const stall = { x: slot.x, z: slot.z, yaw: slot.yaw }
    const place = (name, lx, lz, dyaw, opts) => {
      const [x, z] = toWorld(stall, lx, lz)
      person(name, x, z, stall.yaw + dyaw, district, { rank: 0, ...opts })
    }
    // the seller stands behind the counter, facing the street
    place('ChaiSeller01', -0.3, -0.35, 0)
    // a customer at the counter and a pair on the bench beside it (the customer stands between the counter's
    // step and the bench: 1.95 m out she stood inside the bench, its seat half a metre up her legs)
    place('WomanSalwar01', -0.9, 1.45, Math.PI)
    place('StoopSitters02', 1.35, 1.9, 0.1)
    place('Shopkeeper02', -2.6, 1.4, 0.8, { rank: 0.3 })
  }

  function fruitVendor(slot, rng) {
    person(pick(rng, CAST.vendor), slot.x, slot.z, slot.yaw, 'market', { rank: 0 })
  }

  function generate() {
    reserveSites(ctx, scatter)
    const rng = createRng(hashSeed(seed, 'life'))
    for (const slot of scatter.slots || []) {
      if (slot.kind === 'chai') chai(slot)
      else if (slot.kind === 'fruitVendor') fruitVendor(slot, rng)
      else if (slot.kind === 'cartVendor') person(pick(rng, CAST.cart), slot.x, slot.z, slot.yaw, 'newyork', { rank: 0 })
    }
    // shopkeepers on the market street: one in front of every other shop, facing the street
    for (let s = 326; s < 618; s += 14 + rng() * 10) {
      const pose = route.poseAt(s, 5.6)
      if (excl.hit(pose.x, pose.z, 0.7, new Set(['building', 'tree-crown', 'plant']))) continue
      if (excl.hit(pose.x, pose.z, 0.8, new Set(['prop']))) continue
      person(pick(rng, CAST.shop), pose.x, pose.z, pose.heading - HALF_PI, 'market', { rank: 0.05 })
    }
    // sitters on the stoops of the Baltimore rows
    const stoops = []
    const stoop = (r, s, side) => {
      const pose = route.poseAt(s, side * 6.9)
      if (excl.hit(pose.x, pose.z, 0.5, new Set(['building', 'tree-crown', 'plant', 'tree']))) return
      person(pick(r, CAST.sitters), pose.x, pose.z, pose.heading + (side < 0 ? -HALF_PI : HALF_PI), 'rowhouses', { rank: 0.1, sink: 0.55 })
      stoops.push(s)
    }
    for (let s = 2476; s < 2668; s += 22 + rng() * 14) {
      const side = rng() < 0.5 ? -1 : 1
      stoop(rng, s, side)
    }
    // and topped up from their own seed: the pass above draws from the stream every district before it shares, so
    // a placement change upstream (a shop front in Delhi) reshuffles it and can leave long rows empty. A stoop
    // gets a sitter where no one sits within 12 m (they stay on the steps, 6.9 m out, nowhere near the cars)
    const rngStoop = createRng(hashSeed(seed, 'life-stoops'))
    for (let s = 2480; s < 2668; s += 8 + rngStoop() * 6) {
      const side = rngStoop() < 0.5 ? -1 : 1
      if (stoops.some(t => Math.abs(t - s) < 12)) continue
      stoop(rngStoop, s, side)
    }
    // walkers: one rule per district
    const solids = countrySolids()
    /** (x, z) as it is, or the nearest spot beside the countryside solid it stands in; null if there is none. */
    function outOfSolid(x, z, r) {
      const box = solids.find(b => inBox(b, x, z, r))
      if (!box) return [x, z]
      const u = (x - box.x) * box.c - (z - box.z) * box.s
      const v = (x - box.x) * box.s + (z - box.z) * box.c
      const m = r + 0.3
      const ways = [[box.hw + m, v], [-box.hw - m, v], [u, box.hd + m], [u, -box.hd - m]]
      ways.sort((p, q) => Math.hypot(p[0] - u, p[1] - v) - Math.hypot(q[0] - u, q[1] - v))
      for (const [lu, lv] of ways) {
        const tx = box.x + lu * box.c + lv * box.s
        const tz = box.z - lu * box.s + lv * box.c
        if (barred(tx, tz) || route.water(tx, tz) || solids.some(b => inBox(b, tx, tz, r))) continue
        if (excl.hit(tx, tz, r, new Set(['tree-crown', 'plant', 'person']))) continue
        const wet = ctx.terrain.ground && ctx.terrain.ground.waterAt(tx, tz)
        if (wet && wet.record && wet.sd < 1.5) continue
        const near = route.nearest(tx, tz)
        if (Math.abs(near.offset) < route.widthAt(near.s) / 2 + 1.2) continue
        return [tx, tz]
      }
      return null
    }
    for (const zone of WALKERS) {
      for (let s = zone.from; s < zone.to; s += 2) {
        for (const side of zone.sides || [-1, 1]) {
          if (zone.skipLeft && side < 0 && s > zone.skipLeft[0] && s < zone.skipLeft[1]) continue
          if (rng() > (zone.d / 100) * 2 / (zone.sides ? zone.sides.length : 2)) continue
          const off = zone.off[0] + rng() * (zone.off[1] - zone.off[0])
          const pose = route.poseAt(s + rng() * 2, side * off)
          if (barred(pose.x, pose.z) || route.water(pose.x, pose.z)) continue
          if (excl.hit(pose.x, pose.z, 0.5, new Set(['building', 'tree-crown', 'plant', 'tree', 'prop', 'site', 'person']))) continue
          const wet = ctx.terrain.ground && ctx.terrain.ground.waterAt(pose.x, pose.z)
          if (wet && wet.record && wet.sd < 1.5) continue
          const kind = pick(rng, zone.cast)
          const model = pick(rng, CAST[kind])
          // standing or strolling along the footpath, either way
          const yaw = pose.heading + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.7
          const rank = rng() * 0.8
          excl.circle(pose.x, pose.z, 0.9, 'person')
          // the test above lets people stand against buildings, so it lets them into a parked bus or a barn too:
          // one drawn inside a countryside solid steps out of it and stands there (motion-life.js gives a stepped
          // record no path but draws for it as before: the draws stay as they were, so nobody else moves)
          const spot = outOfSolid(pose.x, pose.z, 0.5)
          if (spot) person(model, spot[0], spot[1], yaw, zone.id, { rank, stepped: spot[0] !== pose.x || spot[1] !== pose.z })
        }
      }
    }
    // and the far end of the Mall topped up from its own seed, as the stoops are: the walkers share one stream
    // with every district before them, so a placement change upstream slid this stretch's people about 28 m
    // back along the road, behind the visitor driving toward the Capitol. A kite flyer or a reader (models that
    // never get a path, so motion-life.js draws nothing for them) stands where nobody stands within 10 m
    const rngMall = createRng(hashSeed(seed, 'life-mall'))
    const near = (x, z, r) => {
      for (const chunk of scatter.plan.chunks.values()) for (const q of chunk.records) if (q.owner === 'person' && Math.hypot(q.x - x, q.z - z) < r) return true
      return false
    }
    for (let s = 3200; s < 3330; s += 9 + rngMall() * 6) {
      const side = rngMall() < 0.5 ? -1 : 1
      const off = 6 + rngMall() * 8
      const model = pick(rngMall, rngMall() < 0.6 ? CAST.kite : CAST.reader)
      const yaw = rngMall() * TAU
      const pose = route.poseAt(s, side * off)
      if (barred(pose.x, pose.z) || route.water(pose.x, pose.z) || near(pose.x, pose.z, 10)) continue
      if (excl.hit(pose.x, pose.z, 0.6, new Set(['tree-crown', 'plant'])) || solids.some(b => inBox(b, pose.x, pose.z, 0.6))) continue
      const wet = ctx.terrain.ground && ctx.terrain.ground.waterAt(pose.x, pose.z)
      if (wet && wet.record && wet.sd < 1.5) continue
      person(model, pose.x, pose.z, yaw, 'mall', { rank: 0.3 })
      excl.circle(pose.x, pose.z, 0.9, 'person')
    }
    // the campus benches
    const rng2 = createRng(hashSeed(seed, 'life2'))
    for (let s = 2706; s < 2826; s += 30) {
      for (const side of [-1, 1]) {
        const pose = route.poseAt(s, side * 5.2)
        if (excl.hit(pose.x, pose.z, 0.5, new Set(['tree-crown']))) continue
        if (rng2() < 0.5) person(pick(rng2, CAST.reader), pose.x, pose.z, pose.heading + (side < 0 ? -HALF_PI : HALF_PI), 'campus', { rank: 0.1, sink: 0.02 })
      }
    }
    info.standing = { slots: (scatter.slots || []).length }
  }
  scatter.plan.generator(50, generate)

  /**
   * Top-ups, from their own seeds, in a generator that runs after every other (75: after the walkers and the
   * animals of motion-life.js at 70), so nobody placed before them moves and no random draw before them changes:
   *   - the Delhi lanes and the Baltimore harbour, to the people plan 3.8 gives them (6 per 100 m of road): the
   *     walker stream above, shared with every district before them, kept 11 and 5 there (the drive saw 3.6 and 2
   *     people where the life QA asks for 4 and 3);
   *   - visitors at India Gate (plan 6.1: "visitors and tourists in ordinary clothes, in pairs and small groups"):
   *     its avenue and forecourt had nobody.
   * Women and men in equal numbers (plan 6.1): at India Gate one visitor in two is a man, taken in turn, and nobody in
   * a group wears another's model; of the Delhi lanes' newcomers, whose walker cast holds women and school children
   * only, one in two is a man going to the office (the harbour's cast holds both). Only the choice among the drawn
   * models changes, after the draws: every place, turn and rank stays as it was.
   * They stand, as people do (motion-life.js plans its walkers before them): near the camera a figure takes its
   * standing pose (puppets.js). Each keeps clear of everyone's place and path and of the animals, off the
   * carriageways and the water, out of the buildings and the monuments, never at the people-free sites, and out of
   * reach of the lane the visitor drives (LANE_ROOM).
   */
  const PLAN = { delhi: 6, harbour: 6 }
  /**
   * Someone standing keeps this far from the centre of the lane the visitor drives (the car's half width 0.8 m, a
   * person 0.25 m, the 1.5 m the life QA keeps between people and a moving car, and a little room): a figure that
   * stands cannot step out of the way in time, so in the Delhi lanes, 5.5 m wide, they stand on the far footpath.
   */
  const LANE_ROOM = 2.9
  const VISITORS = ['sari', 'salwar', 'office', 'kite', 'salwar', 'sari']
  /** The men and boys of the casts the top-ups take (build_people.py); the school children walk as a girl and a boy. */
  const MEN = new Set(['OfficeGoer01', 'OfficeGoer03', 'KiteFlyer01', 'KiteFlyer03'])
  /**
   * The model for a man (or a woman) of the drawn kind and variant v: v itself when it fits and nobody in `used` has
   * it, else the next of that kind (v + 1, v + 2, round the three), else the same in the kinds `other` (for a man of a
   * kind with none); when every one that fits is in `used`, the first that fits.
   */
  function cast(kind, v, man, used, other) {
    for (const free of [true, false]) {
      for (const k of [kind, ...other]) {
        const list = CAST[k]
        for (let i = 0; i < list.length; i++) {
          const model = list[(v + i) % list.length]
          if (MEN.has(model) === man && !(free && used.has(model))) return model
        }
      }
    }
    return CAST[kind][v]
  }
  function topUps() {
    const solids = countrySolids()
    // everyone's place and path, and the animals, in 4 m cells
    const cells = new Map()
    const cellKey = (x, z) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`
    const mark = (x, z, r) => {
      const k = cellKey(x, z)
      if (!cells.has(k)) cells.set(k, [])
      cells.get(k).push([x, z, r])
    }
    for (const chunk of scatter.plan.chunks.values()) {
      for (const r of chunk.records) {
        if (r.owner === 'person') {
          mark(r.x, r.z, 1.5)
          if (r._a && r._a.pts) for (const p of r._a.pts) mark(p.x, p.z, 1.5)
        } else if (r.owner === 'fauna') mark(r.x, r.z, 3)
      }
    }
    const crowded = (x, z, more = 0) => {
      const i = Math.floor(x / 4)
      const j = Math.floor(z / 4)
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          for (const [px, pz, r] of cells.get(`${i + di},${j + dj}`) || []) if (Math.hypot(px - x, pz - z) < r + more) return true
        }
      }
      return false
    }
    // the monuments' own footprints (the exclusion grid's 'site' also holds the lawns kept clear round them)
    const pieces = []
    for (const site of layout.sites) {
      for (const p of site.pieces) {
        if (p.run || !p.size || p.x === undefined) continue
        // as reserveSites lays them in the grid (scatter.js), the same box
        pieces.push({ x: p.x, z: p.z, c: Math.cos(p.facing || 0), s: Math.sin(p.facing || 0), hw: p.size[0] / 2, hd: p.size[1] / 2 })
      }
    }
    const inPiece = (x, z, r) => pieces.some(b => inBox(b, x, z, r))
    const IGNORE = new Set(['tree-crown', 'plant', 'spur', 'site'])
    const roadside = (x, z, r) => {
      const n = route.nearest(x, z)
      if (Math.abs(n.offset) < route.widthAt(n.s) / 2 + r) return false
      const ground = ctx.terrain && ctx.terrain.ground
      const hit = ground && ground.spurAt ? ground.spurAt(x, z) : null
      return !(hit && hit.line && hit.d < hit.half + r)
    }
    const standing = (x, z, r) => {
      if (barred(x, z) || route.water(x, z) || !roadside(x, z, 0.8) || inPiece(x, z, r + 1)) return false
      if (excl.hit(x, z, r, IGNORE) || solids.some(b => inBox(b, x, z, r))) return false
      const wet = ctx.terrain.ground && ctx.terrain.ground.waterAt(x, z)
      return !(wet && wet.record && wet.sd < 1.5)
    }

    // Delhi and the harbour: the people still to come, spread evenly along the district (a few tries each)
    for (const zone of WALKERS.filter(z => PLAN[z.id])) {
      const rngZ = createRng(hashSeed(seed, `life-topup-${zone.id}`))
      const want = Math.round((PLAN[zone.id] * (zone.to - zone.from)) / 100) - (info.byDistrict[zone.id] || 0)
      const span = (zone.to - zone.from) / Math.max(want, 1)
      let placed = 0
      const men = new Set()
      for (let k = 0; k < want; k++) {
        for (let tries = 0; tries < 6; tries++) {
          const s = zone.from + (k + 0.5 + (rngZ() - 0.5) * 0.8) * span
          let side = zone.sides ? pick(rngZ, zone.sides) : rngZ() < 0.5 ? -1 : 1
          const off = zone.off[0] + rngZ() * (zone.off[1] - zone.off[0])
          // within reach of the driven lane: the footpath across the road (when the district has both)
          if (!zone.sides && Math.abs(side * off - route.laneOffset(s, true)) < LANE_ROOM) side = -side
          const kind = pick(rngZ, zone.cast.filter(c => c !== 'jogger' && c !== 'school'))
          const v = Math.floor(rngZ() * CAST[kind].length)
          const turn = rngZ() < 0.5 ? 0 : Math.PI
          const lean = (rngZ() - 0.5) * 0.7
          const rank = 0.1 + rngZ() * 0.6
          const pose = route.poseAt(s, side * off)
          if (Math.abs(side * off - route.laneOffset(s, true)) < LANE_ROOM) continue
          if (!standing(pose.x, pose.z, 0.35) || crowded(pose.x, pose.z)) continue
          // Delhi: one in two a man going to the office (the two of them in turn), the women as drawn
          const man = zone.id === 'delhi' && placed % 2 === 0
          const model = man ? cast(kind, v, true, men, ['office']) : CAST[kind][v]
          if (man) men.add(model)
          person(model, pose.x, pose.z, pose.heading + turn + lean, zone.id, { rank })
          mark(pose.x, pose.z, 1.5)
          placed++
          break
        }
      }
    }

    // India Gate: pairs and threes on the lawns either side of the avenue and on the forecourt round the gate
    const gate = layout.sites.find(site => site.id === 'indiagate')
    if (gate) {
      const rngV = createRng(hashSeed(seed, 'life-visitors-indiagate'))
      // [x off the axis, z]: the avenue's lawns from 45 m short of the forecourt, then the forecourt's front and side
      const spots = [[-8, -38], [8.5, -14], [-8, 12], [8, 34], [-11, 56], [12, 57], [14, 74]]
      let shown = 0
      for (const [dx, z0] of spots) {
        const n = rngV() < 0.6 ? 2 : 3
        const cx = gate.x + dx + (rngV() - 0.5) * 2
        const cz = z0 + (rngV() - 0.5) * 4
        // most face the gate, some each other
        const toGate = rngV() < 0.65
        const t0 = rngV() * TAU
        const members = []
        for (let i = 0; i < n; i++) {
          const t = t0 + (i / n) * TAU
          const r = n === 2 ? 0.6 : 0.75
          const x = cx + Math.sin(t) * r
          const z = cz + Math.cos(t) * r
          const kind = pick(rngV, VISITORS)
          const v = Math.floor(rngV() * CAST[kind].length)
          const look = toGate ? Math.atan2(gate.x - x, gate.z - z) : Math.atan2(cx - x, cz - z)
          const yaw = look + (rngV() - 0.5) * 0.5
          const rank = 0.1 + rngV() * 0.4
          members.push({ x, z, kind, v, yaw, rank })
        }
        if (crowded(cx, cz, 1.5)) continue
        const used = new Set()
        for (const m of members) {
          if (!standing(m.x, m.z, 0.35)) continue
          // a man and a woman in turn; a man of a kind with none goes to the office or flies a kite, and a woman
          // whose kind's one woman is taken wears a sari or a salwar kameez
          const man = shown++ % 2 === 0
          const model = cast(m.kind, m.v, man, used, man ? (m.v % 2 ? ['kite', 'office'] : ['office', 'kite']) : m.v % 2 ? ['salwar', 'sari'] : ['sari', 'salwar'])
          used.add(model)
          person(model, m.x, m.z, m.yaw, 'indiagate', { rank: m.rank })
        }
        mark(cx, cz, 3)
      }
    }
  }
  scatter.plan.generator(75, topUps)

  return {
    stats: () => ({ ...info }),
    update(dt) {
      scatter.tick(dt)
    },
    dispose() {},
  }
}
