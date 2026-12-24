/**
 * Motion: the people and animals of the road come alive, through the scatter engine's own instances.
 *
 * Nothing here adds a mesh. life.js and this file push plain placement records into the scatter plan; the plan
 * turns them into BatchedMesh instances when their chunk loads (scatter.js); this system then rewrites the
 * per-instance matrices (setMatrixAt) of the few that are near the camera. Chunks that are not loaded, things
 * beyond ACTIVE_R and things the scatter has culled cost nothing. A figure is one rigid mesh, so "walking" is a
 * stride rock (bob, roll, pitch) along a validated path, not swinging limbs.
 *
 *   - fauna: cows (still), dogs, goats, monkeys, buffalo, horses, deer, squirrels, raccoons and four kinds of bird
 *     are placed by rule (district windows, offsets from the road, the exclusion grid) in a generator that runs
 *     after life's. Birds also get a "Flight" twin record parked under the ground; it is shown while the bird flies.
 *   - walkers: a share of the scattered people get a path along their footpath (the same offset from the road,
 *     checked sample by sample against the exclusion grid and the carriageway) and ping-pong along it.
 *   - the car: everyone near it notices (turns to face it, steps back, a deer lifts its head), dogs, monkeys,
 *     squirrels, raccoons, goats and deer move away from the road, birds take off, circle and land again.
 *     A person in the car's path hops clear of it with a little jump and strolls back once it has gone.
 *   - nobody is driven through: the people (and cows, buffalo and horses) nearest the car carry a kinematic body
 *     from a small pool (guard below), so a car that still reaches someone bumps off them as off a post. They
 *     cannot be hurt, knocked over or pushed: the body only follows the figure. It is in the prop group, so the
 *     wheel rays and the camera's line-of-sight sweep never see it. This part runs with reduced motion too.
 *
 * prefers-reduced-motion: the animals are placed and stand in their rest pose, nothing is ever moved.
 *
 * Api: stats(); update(dt) runs after life's, so the scatter has already done its LOD for the frame.
 */
import * as THREE from 'three'
import { getScatter, reserveSites } from './scatter.js'
import { createRng, hashSeed } from '../config.js'
import { createPuppets } from './puppets.js'

const TAU = Math.PI * 2
const ACTIVE_R = 150 // metres from the camera inside which instances are driven
const SCAN_EVERY = 0.3
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const lerp = (a, b, t) => a + (b - a) * t
const wrap = a => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI
const easeYaw = (cur, target, rate, dt) => cur + wrap(target - cur) * Math.min(1, rate * dt)

/** People that may walk (everyone else keeps their post: stalls, benches, stoops, rods). */
const WALKER_MODELS = /^(WomanSalwar|WomanSari|SchoolKids|SchoolRun|OfficeGoer|Student|Jogger|DogWalker|Professor)/
/** People who never turn: seated or behind a counter. */
const STILL_MODELS = /^(StoopSitters|BenchElder|ElderReader|ChaiSeller|PierFisher)/
const WALK_SHARE = 0.85
/** The guard: how many bodies, how far from the car they are handed out, and how close is too close to hand one. */
const GUARD = { people: 18, animals: 6, reach: 30, every: 0.2, tooClose: 2.6 }
const BIG_ANIMALS = /^(HumpedCow|WaterBuffalo|Horse)/
/** Dodge: the gap (metres) a person leaves between themself and the car's line, and how far ahead they look (s). */
// calm: they see it coming early and step aside without a dash or a jump (the car also eases off, see yieldTo)
const DODGE = { gap: 2.2, look: 1.8, lane: 2.2, pace: 1.7, back: 0.9, release: 7, passed: 4, hop: 0 }
/**
 * Room: the space people keep from the car's body (metres from the hull to a person's centre). They wait on their
 * path rather than walk into it (wait), turn back after a while if it stays in the way (turn), and are eased out
 * to `keep` if the car itself comes closer than that. The gap and the lane above are for the Runabout (half width
 * 0.65 m) and grow with the hull of whatever is driven (the pickup is wider and longer).
 */
const ROOM = { wait: 1.5, turn: 1.4, keep: 0.85, push: 3.2, hullW: 0.65 }
/**
 * Room between people: no step (a walker's, a dodge or a keep-out) brings two people closer than `sep` (centre to
 * centre); a walker who meets someone that way waits and turns back after `turn` s. A posed figure (a bystander:
 * kite flyers, shoppers, a rigid figure with no legs to walk with) shifts its weight and steps back at no more than
 * `pose` m/s, so it never glides; only the keep-out, when the car itself comes within ROOM.keep, is quicker.
 */
const CROWD = { sep: 0.6, turn: 1, pose: 0.3, reach: 36 }
/** A walker's path keeps this far from where anyone else stands (centre to centre; path points 1 m apart, so nobody stands within 0.35 m of the line). */
const PATH_ROOM = 0.6
/**
 * Car room (the owner's report: people come too close to the car they drive). On the streets listed, a walker's path
 * on the side the visitor drives that runs closer than `below` m to the centre of the visitor's lane moves out to
 * `to` m. The kerb line there (half the 7 m carriageway and 0.75 m: 4.25 m out) is 2.5 m from that centre, and the
 * Runabout's drawn body, mirrors and all, reaches 0.79 m from it: a walker on that line passed the car at 1.46 m, under
 * the 1.5 m the life QA keeps between a person (0.25 m round) and a moving car. `below` leaves 1.7 m of that, `to`
 * 1.8 m. The paths move once every walker has one, so no random draw changes and nobody else moves (moveOut).
 */
const CAR_ROOM = { below: 2.75, to: 2.85, streets: ['market', 'rowhouses'] }
/**
 * Posts over the road: what countryside.js strings across it (over(): a 10 m model centred on the road, stretched by
 * its sx so its two poles stand 1.3 m out from the kerbs, 5 sx either side of its centre), with each pole's drawn
 * radius at body height (the bunting's pole; the marigold arch's pot at its foot, its widest part). They have no
 * collider and leave no exclusion shape (scatter.js), so no path test sees them. A path moved for car room keeps
 * POST_ROOM (a body, 0.25 m round, and 0.1 m) clear of each pole, at its points and on the steps between them.
 */
const OVER_POSTS = new Map([['Bunting', 0.08], ['MarigoldArch', 0.43]])
const POST_ROOM = 0.35
/**
 * Standing room (createStanding): how far someone found inside a solid may step out, the rings tried, the room kept
 * round the body there, the room kept from everyone's place and path, how far a fixed floor may stand over the feet
 * (the life QA's 0.2 m, less a stride's bob), the reach from the camera, how close to someone's place or path a
 * collider that comes in later must reach to have them checked against it, and the steps of a path looked at
 * together. Its time: at most `ms` a frame, and no more than what the last frame left of `frame` (the rest of the
 * motion's work), though never under `least`; only while someone waits for a check. Colliders that come in with their
 * centre within `near` + `wide` of the camera are taken in at once, and whoever they reach within `near` of it is
 * checked against them on that frame, outside that time (the new colliders only, for the few people they reach).
 */
const STAND = { out: 4, ring: 0.5, body: 0.3, clear: 0.9, floor: 0.19, reach: 160, margin: 1, run: 8, ms: 1, frame: 2.5, least: 0.25, near: 60, wide: 40 }
/** Left where they are placed, as the life QA leaves them: the seated and the chai seller. */
const SEATED = /^(StoopSitters|BenchElder|ElderReader|CricketKids|QuadStudents|PierFisher|ChaiSeller)/

/**
 * Animal rules: [kind, model(s), from, to, per 100 m, [min, max] offset past the road edge, extras].
 * off is metres beyond the road edge, as drawn (negative: into the carriageway; `road` is the share of cows drawn in
 * the lane). No animal is placed on a carriageway, the main road's or a side road's: its centre keeps its radius r
 * (the body, and the guard's box for the big ones) clear of every kerb (`offRoad`). The draws themselves are kept,
 * so every animal and walker planned after them keeps its seeded place: a group drawn on the road is moved straight
 * out to the roadside, and one of a group that would still stand on it is left out (planFauna).
 */
const RULES = [
  // India
  { kind: 'cow', models: ['HumpedCow', 'HumpedCowLying'], from: 40, to: 1070, d: 1.2, off: [-1.3, 6], sides: [-1, 1], r: 1.5, road: 0.4 },
  { kind: 'buffalo', models: ['WaterBuffalo'], from: 640, to: 1350, d: 0.8, off: [5, 22], r: 1.6 },
  { kind: 'dog', models: ['StrayDog'], from: 30, to: 1070, d: 1.7, off: [0.8, 6], r: 0.6, walk: 9 },
  { kind: 'goat', models: ['Goat'], from: 30, to: 1070, d: 0.8, off: [2.5, 12], r: 0.6, group: [2, 3], walk: 3 },
  { kind: 'monkey', models: ['Monkey'], from: 30, to: 625, d: 1, off: [1, 5], r: 0.5, walk: 5 },
  { kind: 'crow', models: ['Crow'], from: 30, to: 1070, d: 2.2, off: [0.8, 6], r: 0.4, group: [1, 2] },
  { kind: 'pigeon', models: ['Pigeon'], from: 30, to: 625, d: 1.8, off: [0.8, 5], r: 0.3, group: [3, 5] },
  // USA
  { kind: 'pigeon', models: ['Pigeon'], from: 1810, to: 2445, d: 1.6, off: [0.8, 6], r: 0.3, group: [3, 5] },
  { kind: 'gull', models: ['Gull'], from: 1360, to: 1520, d: 2.2, off: [2, 22], r: 0.4, group: [2, 4] },
  { kind: 'gull', models: ['Gull'], from: 1810, to: 2445, d: 2.2, off: [2, 22], r: 0.4, group: [2, 4] },
  { kind: 'raccoon', models: ['Raccoon'], from: 2270, to: 2672, d: 0.7, off: [0.8, 5], r: 0.6, walk: 5 },
  { kind: 'squirrel', models: ['Squirrel'], from: 2465, to: 3330, d: 2, off: [1.5, 14], r: 0.3, walk: 6 },
  { kind: 'deer', models: ['WhiteTailedDeer'], from: 2695, to: 3330, d: 1.1, off: [8, 36], r: 1, group: [1, 3], walk: 5 },
  { kind: 'goose', models: ['CanadaGoose'], from: 2695, to: 3330, d: 1.3, off: [5, 30], r: 0.6, group: [3, 5] },
  { kind: 'horse', models: ['Horse'], from: 2850, to: 3330, d: 0.45, off: [8, 34], r: 1.4 },
]

/** What each kind does. R: the distance (plus speed) at which it notices the car. */
const KINDS = {
  cow: { still: true },
  buffalo: { still: true },
  horse: { R: 9, step: 0.45, nod: 0.25 },
  dog: { R: 9, walk: 1.5, flee: 5, bob: 0.025, pause: [1.5, 4], hold: 6 },
  goat: { R: 7, walk: 0.5, flee: 2.8, bob: 0.01, pause: [3, 7], nod: 0.35, hold: 6 },
  monkey: { R: 8, walk: 1.6, flee: 4.5, hop: 0.22, pause: [2, 5], hold: 7 },
  raccoon: { R: 8, walk: 0.8, flee: 3.2, bob: 0.015, pause: [3, 7], hold: 7 },
  squirrel: { R: 7, walk: 3.6, flee: 6, hop: 0.06, pause: [0.8, 3], hold: 5 },
  deer: { R: 22, fleeR: 13, walk: 0.7, flee: 7.5, hop: 0.3, pause: [4, 9], nod: 0.55, hold: 9 },
  crow: { bird: true, R: 11, speed: 7.5, rad: 9, alt: [7, 11], flap: 7, d: 10 },
  pigeon: { bird: true, R: 10, speed: 8, rad: 7, alt: [6, 9], flap: 9, d: 9 },
  gull: { bird: true, R: 12, speed: 7, rad: 14, alt: [10, 15], flap: 3.5, d: 14 },
  goose: { bird: true, R: 14, speed: 9, rad: 16, alt: [12, 17], flap: 3, d: 16 },
}
const TWIN = { Crow: 'CrowFlight', Pigeon: 'PigeonFlight', Gull: 'GullFlight', CanadaGoose: 'GooseFlight' }

export async function create(ctx) {
  const scatter = getScatter(ctx)
  await scatter.build()
  const { route } = ctx
  const reduced = Boolean(ctx.config.reducedMotion)
  const excl = scatter.excl
  const info = { fauna: {}, walkers: 0, apart: 0, twins: 0, actors: 0, active: 0, flying: 0, ms: 0, reduced }
  const IGNORE = new Set(['tree-crown', 'plant', 'spur', 'api'])

  const pick = (rng, list) => list[Math.floor(rng() * list.length)]
  const wet = (x, z) => {
    if (route.water(x, z)) return true
    const w = ctx.terrain.ground && ctx.terrain.ground.waterAt(x, z)
    return Boolean(w && w.record && w.sd < 1.5)
  }
  /** People-free places (plan 2.4a): the Pentagon, the Capitol and the Qutub court. */
  const barred = (x, z) => {
    const near = (a, b, r) => Math.hypot(x - a, z - b) < r
    return near(1400, 365, 150) || near(1264, -165, 110) || near(-905, 40, 36)
  }
  const roadSafe = (x, z, margin) => {
    const n = route.nearest(x, z)
    return Math.abs(n.offset) >= route.widthAt(n.s) / 2 + margin
  }
  /** True when a body of radius r at (x, z) is clear of every carriageway: the main road and the side roads. */
  const offRoad = (x, z, r) => {
    if (!roadSafe(x, z, r)) return false
    const ground = ctx.terrain && ctx.terrain.ground
    const hit = ground && ground.spurAt ? ground.spurAt(x, z) : null
    return !(hit && hit.line && hit.d < hit.half + r)
  }
  const free = (x, z, r, footpath) => !excl.hit(x, z, r, IGNORE) && !wet(x, z) && (!footpath || roadSafe(x, z, 0.7))
  /** A straight line from (ax, az) to (bx, bz) free of anything, sampled every metre. */
  const lineFree = (ax, az, bx, bz, r, footpath) => {
    const n = Math.ceil(Math.hypot(bx - ax, bz - az))
    for (let i = 1; i <= n; i++) {
      const t = i / n
      if (!free(lerp(ax, bx, t), lerp(az, bz, t), r, footpath)) return false
    }
    return true
  }

  /** Walls, props, sites and water only: the other people are checked where they stand now (crowded below). */
  const WALLS_ONLY = new Set([...IGNORE, 'person', 'fauna'])
  const standable = (x, z) => !excl.hit(x, z, 0.3, WALLS_ONLY) && !wet(x, z)

  // ------------------------------------------------------------------------------------------ planning
  function planFauna(rng) {
    for (const rule of RULES) {
      const spec = KINDS[rule.kind]
      for (let s = rule.from; s < rule.to; s += 4) {
        if (rng() > (rule.d / 100) * 4) continue
        if (route.inTunnel(s) || route.onBridge(s)) continue
        const side = pick(rng, rule.sides || [-1, 1])
        const sS = s + rng() * 4
        const half = route.widthAt(sS) / 2
        const inRoad = rule.road && rng() < rule.road
        const off = inRoad ? half - 0.9 - rng() * 0.4 : half + rule.off[0] + rng() * (rule.off[1] - rule.off[0])
        const pose = route.poseAt(sS, side * Math.max(off, 0.5))
        if (barred(pose.x, pose.z)) continue
        const footpath = !spec.still && !spec.bird && rule.kind !== 'deer' && rule.kind !== 'horse'
        const roomFor = (x, z) => free(x, z, rule.r, false) && !excl.hit(x, z, rule.r, new Set([...IGNORE, 'person', 'fauna']))
        if (!roomFor(pose.x, pose.z)) continue
        // drawn on a carriageway (cows lay in the lane): the group moves straight out to the roadside, by (mx, mz),
        // where there is room; else it is left out. Everything else below runs as drawn (see RULES)
        let mx = 0
        let mz = 0
        let gone = false
        if (!offRoad(pose.x, pose.z, rule.r)) {
          const out = route.poseAt(sS, side * (half + rule.r + 0.2))
          if (offRoad(out.x, out.z, rule.r) && roomFor(out.x, out.z) && !barred(out.x, out.z)) {
            mx = out.x - pose.x
            mz = out.z - pose.z
          } else gone = true
        }
        const count = rule.group ? rule.group[0] + Math.floor(rng() * (rule.group[1] - rule.group[0] + 1)) : 1
        const model = pick(rng, rule.models)
        const yawRoad = pose.heading + (rng() < 0.5 ? 0 : Math.PI)
        for (let i = 0; i < count; i++) {
          const ang = rng() * TAU
          const spread = i === 0 ? 0 : 0.6 + rng() * 1.4
          const x = pose.x + Math.cos(ang) * spread
          const z = pose.z + Math.sin(ang) * spread
          if (i > 0 && (!free(x, z, rule.r * 0.6, false) || barred(x, z))) continue
          // where it stands: as drawn, or moved out with its group; one still on a carriageway is left out (a
          // ghost: its random numbers are drawn and its drawn spot kept all the same, see RULES)
          const hx = x + mx
          const hz = z + mz
          const ghost = gone || !offRoad(hx, hz, rule.r)
          const yaw = rule.kind === 'cow' || rule.kind === 'buffalo' || rule.kind === 'horse' ? yawRoad + (rng() - 0.5) * 0.9 : rng() * TAU
          const rec = {
            model, x: hx, z: hz, yaw, scale: 1, rank: rng() * 0.95, owner: 'fauna', collide: false, sink: 0.03,
            fauna: rule.kind,
          }
          if (!ghost) scatter.plan.add(rec)
          excl.circle(x, z, rule.r, 'fauna')
          if (!ghost && (mx || mz)) excl.circle(hx, hz, rule.r, 'fauna')
          if (!ghost) info.fauna[rule.kind] = (info.fauna[rule.kind] || 0) + 1
          if (reduced) continue
          if (spec.still) {
            const b = baseActor(rec, 'breather')
            b.range = 45
            rec._a = b
            continue
          }
          const actor = makeAnimal(rec, rule, spec, rng, side, footpath)
          rec._a = actor
          if (spec.bird && !ghost) {
            const twin = { model: TWIN[model], x: hx, z: hz, y: -500, yaw, scale: 1, rank: rec.rank, owner: 'fauna', collide: false, sink: 0, twinOf: rec }
            scatter.plan.add(twin)
            twin._a = actor
            info.twins++
          }
        }
      }
    }
  }

  function makeAnimal(rec, rule, spec, rng, side, footpath) {
    const a = baseActor(rec, rule.kind)
    a.spec = spec
    a.side = side
    a.stride = spec.stride || 0.6
    if (spec.bird) {
      a.state = 'perch'
      a.delay = rng() * 0.6
      a.trigger = 0
      a.cool = 0
      a.alt = lerp(spec.alt[0], spec.alt[1], rng())
      a.sigma = rng() < 0.5 ? 1 : -1
      return a
    }
    a.state = 'idle'
    a.wait = spec.pause ? lerp(spec.pause[0], spec.pause[1], rng()) : 2
    a.spots = [{ x: rec.x, z: rec.z }]
    a.queue = []
    a.cur = 0
    // roam spots (validated from home, a star), and one flee spot straight away from the road
    const n = rule.walk ? 2 : 0
    for (let i = 0; i < n; i++) {
      const ang = rng() * TAU
      const len = Math.min(rule.walk, 2 + rng() * rule.walk)
      const x = rec.x + Math.cos(ang) * len
      const z = rec.z + Math.sin(ang) * len
      if (lineFree(rec.x, rec.z, x, z, rule.r * 0.8, footpath)) a.spots.push({ x, z })
    }
    if (spec.flee) {
      const near = route.nearest(rec.x, rec.z)
      let ax = rec.x - near.x
      let az = rec.z - near.z
      const l = Math.hypot(ax, az) || 1
      ax /= l
      az /= l
      const len = rule.kind === 'deer' ? 16 : 8 + rng() * 3
      for (const k of [1, 0.7, 0.45]) {
        const x = rec.x + ax * len * k
        const z = rec.z + az * len * k
        if (lineFree(rec.x, rec.z, x, z, rule.r * 0.8, false)) {
          a.flee = a.spots.length
          a.spots.push({ x, z })
          break
        }
      }
    }
    return a
  }

  function baseActor(rec, kind) {
    // every individual gets its own phase and tempo, so no two share an idle rhythm
    const h = Math.abs(Math.sin(rec.x * 12.9898 + rec.z * 78.233) * 43758.5453)
    const ph = (h % 1) * TAU
    return {
      rec, kind, inst: null, twin: null, x: rec.x, z: rec.z, yaw: rec.yaw, y0: null, alert: 0, dirty: true,
      ph, t: ph * 3.1, tempo: 0.75 + ((h * 7.7) % 1) * 0.5, pyaw: rec.yaw, rate: 0, spd: 0, range: ACTIVE_R, stride: 0.7,
      out: { x: rec.x, z: rec.z, dy: 0, yaw: rec.yaw, pitch: 0, roll: 0, sx: 1, sy: 1, sz: 1 },
    }
  }

  /** The poles of the posts over the road (OVER_POSTS), from the records countryside.js put in the plan (planWalkers). */
  let poles = []
  /** True when the step of path from p to q (one point when they are the same) keeps POST_ROOM from every pole. */
  const clearOfPosts = (p, q) => {
    const dx = q.x - p.x
    const dz = q.z - p.z
    for (const o of poles) {
      const t = clamp(((o.x - p.x) * dx + (o.z - p.z) * dz) / (dx * dx + dz * dz || 1), 0, 1)
      if (Math.hypot(p.x + dx * t - o.x, p.z + dz * t - o.z) < o.r + POST_ROOM) return false
    }
    return true
  }

  /** Give a share of the scattered people a path along their footpath. */
  function planWalkers(rng) {
    const chai = ctx.layout.sites.find(site => site.id === 'chai')
    const noBar = new Set([...IGNORE, 'person'])
    // where everyone stands, so no path runs through someone standing (the walk-back only looks near the car)
    const homes = new Map()
    const cellOf = (x, z) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`
    for (const chunk of scatter.plan.chunks.values()) {
      for (const rec of chunk.records) {
        if (rec.owner !== 'person') continue
        const k = cellOf(rec.x, rec.z)
        if (!homes.has(k)) homes.set(k, [])
        homes.get(k).push(rec)
      }
    }
    const byOther = (self, x, z) => {
      const i = Math.floor(x / 4)
      const j = Math.floor(z / 4)
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          for (const r of homes.get(`${i + di},${j + dj}`) || []) if (r !== self && Math.hypot(r.x - x, r.z - z) < PATH_ROOM) return true
        }
      }
      return false
    }
    // car room (CAR_ROOM): the streets' stretches of the road, and the line a path at `offset` from s moves out to
    const carStreets = (ctx.layout.segments || []).filter(seg => CAR_ROOM.streets.includes(seg.id))
    const carLine = (s, offset) => {
      if (!carStreets.some(seg => s >= seg.from && s < seg.to)) return offset
      const lane = route.laneOffset(s, true)
      if (Math.sign(offset) !== Math.sign(lane) || Math.abs(offset - lane) >= CAR_ROOM.below) return offset
      return lane + Math.sign(lane) * CAR_ROOM.to
    }
    const walkers = []
    const carMoves = []
    /** True when (x, z) is within r of the path of a walker other than `self`. */
    const byPath = (self, x, z, r) => {
      for (const w of walkers) {
        if (w === self) continue
        const p = w.pts
        for (let i = 1; i < p.length; i++) {
          const dx = p[i].x - p[i - 1].x
          const dz = p[i].z - p[i - 1].z
          const t = clamp(((x - p[i - 1].x) * dx + (z - p[i - 1].z) * dz) / (dx * dx + dz * dz || 1), 0, 1)
          if (Math.hypot(p[i - 1].x + dx * t - x, p[i - 1].z + dz * t - z) < r) return true
        }
      }
      return false
    }
    // the poles of the posts over the road (OVER_POSTS), from the records countryside.js put in the plan
    const posts = (poles = [])
    for (const chunk of scatter.plan.chunks.values()) {
      for (const o of chunk.records) {
        if (!OVER_POSTS.has(o.model)) continue
        const half = 5 * (o.sx || 1)
        const c = Math.cos(o.yaw || 0)
        const sn = Math.sin(o.yaw || 0)
        for (const side of [-1, 1]) posts.push({ x: o.x + side * half * c, z: o.z - side * half * sn, r: OVER_POSTS.get(o.model) })
      }
    }
    /**
     * Move a walker's path out to CAR_ROOM.to: a moved point passes the tests the path's own points passed, stays
     * half a metre inside the footpath's outer edge, and keeps PATH_ROOM from everyone's place and from every other
     * walker's path (the planning asks no path of another; a moved one must not come to run beside one). The moved
     * path, its points and the steps between them, also keeps POST_ROOM from the poles over the road (OVER_POSTS),
     * which no other test sees. The path keeps the free stretch round its home, within its old extent. Where the
     * moved line is taken beside the home (someone walks or stands just outside it), the home and the place move
     * along the street to the nearest free stretch within the walker's reach. Where no stretch of 4 m is free, the
     * path stays where it was.
     */
    function moveOut({ rec, a, s, offset, lo, hi }) {
      const moved = carLine(s, offset)
      const reach = a.jog ? 26 : 12
      const fits = u => {
        const p = route.poseAt(s + u, moved)
        if (barred(p.x, p.z) || wet(p.x, p.z) || excl.hit(p.x, p.z, 0.45, noBar) || byOther(rec, p.x, p.z) || !clearOfPosts(p, p)) return false
        return Math.abs(moved) <= route.widthAt(s + u) / 2 + ctx.layout.route.shoulder - 0.5 && !byPath(a, p.x, p.z, PATH_ROOM)
      }
      // the step from u to v clears the poles too: a thin pole can stand between two path points 1 m apart
      const step = (u, v) => clearOfPosts(route.poseAt(s + u, moved), route.poseAt(s + v, moved))
      const stretch = (h, from, to) => {
        let l = h
        let r = h
        while (l > from && fits(l - 1) && step(l - 1, l)) l--
        while (r < to && fits(r + 1) && step(r, r + 1)) r++
        return r - l >= 4 ? [h, l, r] : null
      }
      const home = route.poseAt(s, moved)
      let got = Math.hypot(home.x - rec.x, home.z - rec.z) < 1.2 && fits(0) ? stretch(0, lo, hi) : null
      for (let d = 1; d <= reach && !got; d++) {
        for (const h of [-d, d]) if (!got && fits(h)) got = stretch(h, h - reach, h + reach)
      }
      if (!got) return
      const [h, l, r] = got
      a.pts = []
      for (let u = l; u <= r; u++) a.pts.push(route.poseAt(s + u, moved))
      a.cum = [0]
      for (let i = 1; i < a.pts.length; i++) a.cum.push(a.cum[i - 1] + Math.hypot(a.pts[i].x - a.pts[i - 1].x, a.pts[i].z - a.pts[i - 1].z))
      a.len = a.cum[a.cum.length - 1]
      a.tw = (h - l) / a.v
      a.home = h - l
      if (h !== 0) {
        // the place moves with the home (the index of places too, for the moves still to come)
        const p = a.pts[h - l]
        const cell = homes.get(cellOf(rec.x, rec.z)) || []
        if (cell.includes(rec)) cell.splice(cell.indexOf(rec), 1)
        rec.x = p.x
        rec.z = p.z
        const k = cellOf(rec.x, rec.z)
        if (!homes.has(k)) homes.set(k, [])
        homes.get(k).push(rec)
      }
    }
    for (const chunk of scatter.plan.chunks.values()) {
      for (const rec of chunk.records) {
        if (rec.owner !== 'person' || rec._a || !WALKER_MODELS.test(rec.model)) continue
        if ((rec.sink || 0) > 0.3 || rng() > WALK_SHARE) continue
        // stepped out of a parked bus or barn (life.js): drawn inside it, where it never had a path, so it stands
        if (rec.stepped) continue
        if (chai && Math.hypot(rec.x - chai.x, rec.z - chai.z) < 9) continue
        const near = route.nearest(rec.x, rec.z)
        // someone standing on the kerb walks just outside it (no more than half a metre from where they stood)
        const kerb = route.widthAt(near.s) / 2 + 0.75
        const offset = Math.abs(near.offset) < kerb && kerb - Math.abs(near.offset) <= 0.5 ? Math.sign(near.offset || 1) * kerb : near.offset
        const jog = /^Jogger/.test(rec.model)
        const reach = jog ? 26 : 12
        const at = u => route.poseAt(near.s + u, offset)
        const okAt = (u, home) => {
          const p = at(u)
          if (barred(p.x, p.z) || wet(p.x, p.z) || excl.hit(p.x, p.z, 0.45, noBar)) return false
          if (Math.abs(offset) < route.widthAt(near.s + u) / 2 + 0.7) return false
          return !home || Math.hypot(p.x - rec.x, p.z - rec.z) < 1.2
        }
        if (!okAt(0, true)) continue
        let lo = 0
        let hi = 0
        while (lo > -reach && okAt(lo - 1)) lo--
        while (hi < reach && okAt(hi + 1)) hi++
        if (hi - lo < 4) continue
        const v = jog ? 2.3 : /^SchoolKids/.test(rec.model) ? 1.15 : /^SchoolRun/.test(rec.model) ? 1 : 0.85 + rng() * 0.35
        const pause = 1.5 + rng() * 3
        // the path ends short of anyone standing on it; one left too short stays standing. The extent above, and
        // so every random draw, is as before, so no walker planned after this one changes
        const roomAt = u => !byOther(rec, at(u).x, at(u).z)
        if (!roomAt(0)) continue
        let lo2 = 0
        let hi2 = 0
        while (lo2 > lo && roomAt(lo2 - 1)) lo2--
        while (hi2 < hi && roomAt(hi2 + 1)) hi2++
        if (hi2 - lo2 < 4) continue
        lo = lo2
        hi = hi2
        const pts = []
        for (let u = lo; u <= hi; u++) pts.push(at(u))
        const cum = [0]
        for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z))
        const a = baseActor(rec, 'walker')
        a.pts = pts
        a.cum = cum
        a.len = cum[cum.length - 1]
        a.v = v
        a.pause = pause
        a.jog = jog
        a.tw = (-lo) / a.v // the clock starts with the figure at its home
        a.home = -lo // where its home is in pts (the standing room may cut the path back round it)
        a.back = 0
        rec._a = a
        info.walkers++
        walkers.push(a)
        if (carLine(near.s, offset) !== offset) carMoves.push({ rec, a, s: near.s, offset, lo, hi })
      }
    }
    // car room (CAR_ROOM), once every walker has its path (nothing here draws a random number)
    for (const m of carMoves) moveOut(m)
  }

  /**
   * Walkers apart, once everyone is planned (a generator after life.js's top-ups, 75, so that they see the paths as
   * planned; nothing here draws a random number). No walker's path comes within CROWD.sep, the room the crowd rule
   * keeps between people, of an earlier walker's path: on two paths closer than that the walkers pass through each
   * other where the rule does not reach (the car more than CROWD.reach off) and stand inside each other where it does
   * (2026-12-24: DogWalker02 and Professor02 at Times Square, 0.25 m apart). And no walker's path comes within
   * POST_ROOM of a pole over the road, as moveOut keeps the paths it moves (three market walkers walked through
   * bunting poles). The later walker of a close pair, or one at a pole, keeps the free stretch round its home, its
   * points and steps clear, when that is 4 m at least (its clock set so it starts at its home, as when it was
   * planned); else it stands at its place.
   */
  function apart() {
    const kept = []
    const keep = pts => {
      const k = { pts, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
      for (const q of pts) {
        k.x0 = Math.min(k.x0, q.x)
        k.x1 = Math.max(k.x1, q.x)
        k.z0 = Math.min(k.z0, q.z)
        k.z1 = Math.max(k.z1, q.z)
      }
      kept.push(k)
    }
    /** True when (x, z) is within CROWD.sep of a path kept so far (or of the place of one who stands). */
    const close = (x, z) => {
      const m = CROWD.sep
      for (const k of kept) {
        if (x < k.x0 - m || x > k.x1 + m || z < k.z0 - m || z > k.z1 + m) continue
        const q = k.pts
        if (q.length === 1 && Math.hypot(q[0].x - x, q[0].z - z) < m) return true
        for (let i = 1; i < q.length; i++) {
          const dx = q[i].x - q[i - 1].x
          const dz = q[i].z - q[i - 1].z
          const t = clamp(((x - q[i - 1].x) * dx + (z - q[i - 1].z) * dz) / (dx * dx + dz * dz || 1), 0, 1)
          if (Math.hypot(q[i - 1].x + dx * t - x, q[i - 1].z + dz * t - z) < m) return true
        }
      }
      return false
    }
    for (const chunk of scatter.plan.chunks.values()) {
      for (const rec of chunk.records) {
        const a = rec._a
        if (!a || a.kind !== 'walker' || !a.pts || !a.pts.length) continue
        const pts = a.pts
        const n = pts.length
        const h = clamp(a.home ?? 0, 0, n - 1)
        const free = pts.map(q => !close(q.x, q.z) && clearOfPosts(q, q))
        // the step to point i: its middle clear of the paths, the whole step clear of the poles
        const stepFree = i => clearOfPosts(pts[i - 1], pts[i]) && !close((pts[i - 1].x + pts[i].x) / 2, (pts[i - 1].z + pts[i].z) / 2)
        let l = h
        let r = h
        if (free[h]) {
          while (l > 0 && free[l - 1] && stepFree(l)) l--
          while (r < n - 1 && free[r + 1] && stepFree(r + 1)) r++
          if (l === 0 && r === n - 1) {
            keep(pts)
            continue
          }
        }
        info.apart++
        if (free[h] && a.cum[r] - a.cum[l] >= 4 - 1e-6) {
          a.pts = pts.slice(l, r + 1)
          a.cum = [0]
          for (let i = 1; i < a.pts.length; i++) a.cum.push(a.cum[i - 1] + Math.hypot(a.pts[i].x - a.pts[i - 1].x, a.pts[i].z - a.pts[i - 1].z))
          a.len = a.cum[a.cum.length - 1]
          a.home = h - l
          a.tw = a.cum[a.home] / a.v
          keep(a.pts)
        } else {
          // less than 4 m to walk: no path, a person at their place like anyone else (their actor comes when seen)
          rec._a = null
          info.walkers--
          keep([{ x: rec.x, z: rec.z }])
        }
      }
    }
  }

  function generate() {
    reserveSites(ctx, scatter)
    const rng = createRng(hashSeed(ctx.config.seed, 'motion-life'))
    planFauna(rng)
    if (!reduced) planWalkers(createRng(hashSeed(ctx.config.seed, 'motion-walkers')))
  }
  scatter.plan.generator(70, generate)
  if (!reduced) scatter.plan.generator(80, apart)

  // ------------------------------------------------------------------------------------------ the guard
  const guard = createGuard()
  const standing = createStanding()

  function createGuard() {
    const physics = ctx.physics
    const RAPIER = ctx.RAPIER
    if (!physics || !RAPIER || typeof physics.addBody !== 'function') return { update() {}, dispose() {} }
    const group = physics.groups.prop
    const PARK = { x: 0, y: -500, z: 0 }
    const make = (desc, lift) => {
      const handle = physics.addBody(
        null,
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(PARK.x, PARK.y, PARK.z),
        [desc.setCollisionGroups(group).setFriction(0.3).setRestitution(0.25)]
      )
      return { handle, body: handle.body, lift, who: null, yaw: 0 }
    }
    const slots = [
      ...Array.from({ length: GUARD.people }, () => make(RAPIER.ColliderDesc.capsule(0.5, 0.3), 0.82)),
      ...Array.from({ length: GUARD.animals }, () => make(RAPIER.ColliderDesc.cuboid(0.5, 0.6, 1.05), 0.6)),
    ]
    const isAnimal = slot => slot.lift < 0.7
    const _quat = new THREE.Quaternion()
    const _yAxis = new THREE.Vector3(0, 1, 0)
    let t = 1
    let carX = 1e9
    let carZ = 1e9

    /** Where a record's figure stands now: its actor's pose when it has one, else where it was placed. */
    const poseOf = rec => {
      const a = rec._a
      if (a && a.inst && !a.flying) return [a.out.x, a.out.z, a.out.yaw]
      return [rec.x, rec.z, rec.yaw || 0]
    }

    function assign() {
      const want = { person: [], animal: [] }
      for (const chunk of scatter.plan.chunks.values()) {
        if (!chunk.live) continue
        for (const inst of chunk.live) {
          const rec = inst.record
          if (rec.twinOf || rec.hidden || (rec.sink || 0) > 0.3) continue
          const kind = rec.owner === 'person' ? 'person' : rec.owner === 'fauna' && BIG_ANIMALS.test(rec.model) && !rec.collide ? 'animal' : null
          if (!kind) continue
          const [x, z] = poseOf(rec)
          const d = Math.hypot(x - carX, z - carZ)
          if (d < GUARD.reach) want[kind].push({ rec, d })
        }
      }
      for (const kind of ['person', 'animal']) {
        const pool = slots.filter(slot => isAnimal(slot) === (kind === 'animal'))
        const list = want[kind].sort((a, b) => a.d - b.d).slice(0, pool.length)
        const keep = new Set(list.map(e => e.rec))
        // a slot keeps its figure while that figure is still wanted (no swapping a body out from under the car)
        for (const slot of pool) if (slot.who && !keep.has(slot.who)) release(slot)
        const held = new Set(pool.map(slot => slot.who).filter(Boolean))
        for (const entry of list) {
          if (held.has(entry.rec)) continue
          // never appear inside the car: a figure already that close waits until the car has moved off
          if (entry.d < GUARD.tooClose) continue
          const slot = pool.find(sl => !sl.who)
          if (!slot) break
          slot.who = entry.rec
          place(slot, true)
        }
      }
    }

    function release(slot) {
      slot.who = null
      slot.body.setTranslation(PARK, true)
    }

    function place(slot, jump) {
      const rec = slot.who
      const [x, z, yaw] = poseOf(rec)
      const y = (rec.y ?? ctx.terrain.heightAt(x, z)) + slot.lift
      const at = { x, y, z }
      _quat.setFromAxisAngle(_yAxis, yaw)
      const rot = { x: _quat.x, y: _quat.y, z: _quat.z, w: _quat.w }
      if (jump) {
        slot.body.setTranslation(at, true)
        slot.body.setRotation(rot, true)
      } else {
        slot.body.setNextKinematicTranslation(at)
        slot.body.setNextKinematicRotation(rot)
      }
    }

    return {
      slots,
      update(dt) {
        // round the walker when on foot (ctx.player), so people stop the walker as they stop the car
        const v = ctx.player || ctx.vehicle
        if (!v || !v.position) return
        carX = v.position.x
        carZ = v.position.z
        t += dt
        if (t > GUARD.every) {
          t = 0
          assign()
        }
        for (const slot of slots) if (slot.who) place(slot, false)
      },
      stats: () => slots.filter(slot => slot.who).length,
      dispose() {
        for (const slot of slots) physics.remove(slot.handle)
      },
    }
  }

  // ------------------------------------------------------------------------------------------ standing room
  /**
   * Nobody stands or walks inside a wall. The plan cannot see every solid: a landmark's colliders come with its
   * pack and the scatter's with their chunk, after the people were planned, and life.js lets people stand against
   * buildings (their footprints in the exclusion grid are drawn wider than the walls), so some stood inside the
   * towers of Times Square, the Charging Bull's plinth and a scatter block. Each person near the camera is checked
   * against the fixed colliders once they are there, the way the life QA checks them: nothing solid 1 m or 1.5 m
   * over the feet, and no fixed floor (the ground, the sites; not the scatter's pieces) more than STAND.floor over
   * them. A walker whose path runs into a solid walks the free stretch round its home (its home inside: the
   * longest free stretch); one left with less than 4 m stands at the free spot of its path nearest its home;
   * anyone else inside steps out to the nearest roomy spot within STAND.out m (off the carriageways, out of the
   * water, clear of everyone's place and path); one with nowhere to go is put away (scaled to nothing, so a chunk
   * that loads again keeps them away). After that, someone is checked again only against a collider that comes in
   * later (a pack or a chunk) and reaches their place or path, and against that one only. The checks take at most
   * STAND.ms a frame, nearest the camera first; a walker's path is looked at STAND.run steps at a time (bandFree),
   * point by point only where something stands near it. Only records that already exist move: nothing is planned
   * again and no random draw changes. The seated (stoops, benches, the quad, the pier) and the chai seller are left
   * as they are, as the QA leaves them.
   */
  function createStanding() {
    const R = ctx.RAPIER
    const world = ctx.physics && ctx.physics.world
    const none = { tick: () => false, stepped() {}, stats: () => null }
    if (!R || !world || !R.QueryFilterFlags || typeof world.intersectionsWithPoint !== 'function' || typeof world.castRay !== 'function') return none
    const QF = R.QueryFilterFlags.EXCLUDE_KINEMATIC | R.QueryFilterFlags.EXCLUDE_DYNAMIC | R.QueryFilterFlags.EXCLUDE_SENSORS
    const ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })
    const shapes = typeof world.intersectionsWithShape === 'function' && Boolean(R.Cuboid)
    // a thin upright strip along a path's step, from just under 1 m to 1.6 m over the feet: what a figure's middle
    // sweeps through between two samples (a pole or a post can stand between them)
    const STRIP = { w: 0.02, h: 0.33, l: 0.56, y: 1.27 }
    const strip = shapes ? new R.Cuboid(STRIP.w, STRIP.h, STRIP.l) : null
    // Rapier's shape kinds (its ShapeType numbers, should a build not export the enum)
    const SHAPE = R.ShapeType || { Ball: 0, Cuboid: 1, Capsule: 2, TriMesh: 6, HeightField: 7, ConvexPolyhedron: 9, Cylinder: 10, Cone: 11, RoundCuboid: 12, RoundCylinder: 14, RoundCone: 15, RoundConvexPolyhedron: 16 }
    const ROUND = new Set([SHAPE.RoundCuboid, SHAPE.RoundCylinder, SHAPE.RoundCone, SHAPE.RoundConvexPolyhedron])
    const _sm = new THREE.Matrix4()
    const _sq = new THREE.Quaternion()
    const _sp = new THREE.Vector3()
    const _ss = new THREE.Vector3()
    const _up = new THREE.Vector3(0, 1, 0)
    const _at = { x: 0, y: 0, z: 0 }
    const _turn = { x: 0, y: 0, z: 0, w: 1 }
    const seen = new THREE.Vector3()
    const NONE = []
    const st = { epoch: 0, checked: 0, rechecked: 0, bands: 0, close: 0, trimmed: 0, stood: 0, moved: 0, away: 0, ms: 0, max: 0, busy: 0, waits: 0 }
    let count = -1
    /** How many colliders there were at the end of the last whole step (stepped): the queries hold just those. */
    let whole = -1
    let liveN = -1
    let since = SCAN_EVERY
    let cells = null
    /** Who waits for a check, nearest the camera first (queue from qi on), and whether that list is due again. */
    let queue = []
    let qi = 0
    let due = true
    /**
     * The end of the frame's time for the checks (tick): a check still going then stops at its next step (a run of a
     * path, a spot tried to step out to) and goes on the next frame, after at least one step each frame.
     */
    let deadline = Infinity
    let went = 0
    const late = () => went++ > 0 && performance.now() >= deadline
    /** The colliders come in that may reach someone checked (see arrived), oldest first (from pi on); those near the camera (urgent) at once. */
    let pending = []
    let pi = 0
    let urgent = []
    /** The colliders met so far (Rapier keeps one object per collider for its life), so each new one is noticed once. */
    const met = new WeakSet()
    /** The scatter's colliders (its props, buildings and parked cars), left out of the floor test as the QA leaves them. */
    const owned = new WeakSet()
    /** For each loaded chunk's set of instances, its size when their colliders were last added to `owned`. */
    const marked = new WeakMap()
    /**
     * Everyone checked: rec._fp holds the bounds of their place and path, rec._new the colliders come in since that
     * reach them ({ col, b }: the collider and its bounds on the ground).
     */
    const done = new Set()

    // where everyone stands and walks, in 4 m cells: nobody is moved onto someone else's place or path. Made before
    // the first check (as everyone was planned), a chunk of the plan at a time within the frame's time (fill)
    const cellKey = (x, z) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`
    const mark = (rec, x, z) => {
      if (!cells) return
      const k = cellKey(x, z)
      if (!cells.has(k)) cells.set(k, [])
      cells.get(k).push({ rec, x, z })
    }
    let filling = null
    let filled = false
    /** Add the plan's chunks to the cells until `until` (all of them with none): true once every chunk is in. */
    function fill(until) {
      if (filled) return true
      if (!cells) {
        cells = new Map()
        filling = scatter.plan.chunks.values()
      }
      for (;;) {
        const next = filling.next()
        if (next.done) break
        for (const rec of next.value.records) {
          if (rec.owner !== 'person' || rec.hidden) continue
          mark(rec, rec.x, rec.z)
          if (rec._a && rec._a.pts) for (const pt of rec._a.pts) mark(rec, pt.x, pt.z)
        }
        if (until !== undefined && performance.now() >= until) return false
      }
      filling = null
      filled = true
      return true
    }
    function taken(self, x, z) {
      if (!filled) fill()
      const i = Math.floor(x / 4)
      const j = Math.floor(z / 4)
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          for (const e of cells.get(`${i + di},${j + dj}`) || []) if (e.rec !== self && !e.rec.hidden && Math.hypot(e.x - x, e.z - z) < STAND.clear) return true
        }
      }
      return false
    }

    // The tests. Each asks every fixed collider (a Rapier query), or with `cols` those colliders alone (someone
    // checked before, against the colliders come in since); an empty `cols` has nothing to find.
    // Rapier answers queries from its last step, so the checks run only when that was a whole step and no collider has
    // come or gone since (whole, tick). Folding new colliders in with a step of no length (physics.js raycastDown) is no
    // answer: now and then, just after the teleport to Times Square, such a step left the queries blind to most of the
    // fixed world until the next one, and OfficeGoer01 was left standing inside a tower (2026-12-24).
    const solidAt = (x, y, z, cols) => {
      _at.x = x
      _at.y = y
      _at.z = z
      if (cols) {
        for (const col of cols) if (col.containsPoint(_at)) return true
        return false
      }
      let hit = false
      world.intersectionsWithPoint(_at, () => ((hit = true), false), QF)
      return hit
    }
    /** True when a fixed collider (or one of `cols`) meets `shape` at (x, y, z), turned by yaw about the upright. */
    function touches(shape, x, y, z, yaw, cols) {
      _at.x = x
      _at.y = y
      _at.z = z
      _turn.y = Math.sin(yaw / 2)
      _turn.w = Math.cos(yaw / 2)
      if (cols) {
        for (const col of cols) if (col.intersectsShape(shape, _at, _turn)) return true
        return false
      }
      let hit = false
      world.intersectionsWithShape(_at, _turn, shape, () => ((hit = true), false), QF)
      return hit
    }
    /** No fixed floor (the ground, the sites; not the scatter's pieces) more than STAND.floor over feet at y on ground g. */
    function floorOk(x, y, z, g, cols) {
      ray.origin = { x, y: y + 1.2, z }
      if (cols) {
        for (const col of cols) {
          if (owned.has(col)) continue
          const toi = col.castRay(ray, 4, true)
          if (toi >= 0 && y + 1.2 - toi - g > STAND.floor) return false
        }
        return true
      }
      const hit = world.castRay(ray, 4, true, QF, undefined, undefined, undefined, col => !owned.has(col))
      if (!hit) return true
      return y + 1.2 - (hit.timeOfImpact ?? hit.toi) - g <= STAND.floor
    }
    /** True when a figure whose feet sink `sink` can stand at (x, z): no solid in its body, no floor over its feet. */
    function roomAt(x, z, sink, cols) {
      if (cols && !cols.length) return true
      const g = ctx.terrain.heightAt(x, z)
      const y = g - sink
      if (solidAt(x, y + 1, z, cols) || solidAt(x, y + 1.5, z, cols)) return false
      return floorOk(x, y, z, g, cols)
    }
    /** True when nothing solid stands across the step from a to b at a figure's middle height (see strip), nor a floor at its middle. */
    function stepFree(a, b, sink, cols) {
      if (cols && !cols.length) return true
      const mx = (a.x + b.x) / 2
      const mz = (a.z + b.z) / 2
      if (!strip) return roomAt(mx, mz, sink, cols)
      const ga = ctx.terrain.heightAt(a.x, a.z)
      const gb = ctx.terrain.heightAt(b.x, b.z)
      const gm = ctx.terrain.heightAt(mx, mz)
      if (touches(strip, mx, (ga + gb) / 2 - sink + STRIP.y, mz, Math.atan2(b.x - a.x, b.z - a.z), cols)) return false
      // the strip holds the body's middle along the whole step, unless the ground bends under it
      if (Math.abs(gm - (ga + gb) / 2) > 0.05 && (solidAt(mx, gm - sink + 1, mz, cols) || solidAt(mx, gm - sink + 1.5, mz, cols))) return false
      return floorOk(mx, gm - sink, mz, gm, cols)
    }
    /** As roomAt, with room for the body round it too (a spot someone steps out to). */
    const roomy = (x, z, sink) => roomAt(x, z, sink) && [0, 1, 2, 3].every(k => roomAt(x + Math.sin(k * (Math.PI / 2)) * STAND.body, z + Math.cos(k * (Math.PI / 2)) * STAND.body, sink))

    /**
     * A first look at the steps i0..i1 of a path, in one query: true when nothing fixed (or none of `cols`) stands in
     * the band their bodies and floors take up, an upright box round every point and strip of them from STAND.floor
     * over the lowest ground to the top of the strips over the highest feet. Then every point and step there passes
     * roomAt and stepFree too; when something stands in the band, those decide.
     */
    function bandFree(pts, i0, i1, sink, cols) {
      if (cols && !cols.length) return true
      const a = pts[i0]
      const b = pts[i1]
      const cx = (a.x + b.x) / 2
      const cz = (a.z + b.z) / 2
      const yaw = Math.atan2(b.x - a.x, b.z - a.z)
      const ux = Math.sin(yaw)
      const uz = Math.cos(yaw)
      let along = 0
      let across = 0
      let lo = Infinity
      let hi = -Infinity
      const take = (x, z) => {
        along = Math.max(along, Math.abs((x - cx) * ux + (z - cz) * uz))
        across = Math.max(across, Math.abs((x - cx) * uz - (z - cz) * ux))
      }
      for (let i = i0; i <= i1; i++) {
        const p = pts[i]
        take(p.x, p.z)
        const g = ctx.terrain.heightAt(p.x, p.z)
        lo = Math.min(lo, g)
        hi = Math.max(hi, g)
        if (i === i0) continue
        // the step before this point: its middle's ground, and the strip's four corners
        const q = pts[i - 1]
        const mx = (p.x + q.x) / 2
        const mz = (p.z + q.z) / 2
        const gm = ctx.terrain.heightAt(mx, mz)
        lo = Math.min(lo, gm)
        hi = Math.max(hi, gm)
        const sl = Math.hypot(p.x - q.x, p.z - q.z) || 1
        const sx = (p.x - q.x) / sl
        const sz = (p.z - q.z) / sl
        for (const [l, w] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) take(mx + sx * STRIP.l * l + sz * STRIP.w * w, mz + sz * STRIP.l * l - sx * STRIP.w * w)
      }
      const y0 = lo + STAND.floor - 0.01
      const y1 = hi - sink + STRIP.y + STRIP.h + 0.01
      st.bands++
      return !touches(new R.Cuboid(across + 0.01, (y1 - y0) / 2, along + 0.01), cx, (y0 + y1) / 2, cz, yaw, cols)
    }

    /** The entries of `fresh` ({ col, b }) whose bounds come within STAND.margin of x0..x1, z0..z1 (all, when a bound is unknown). */
    function within(fresh, x0, z0, x1, z1) {
      let out = NONE
      const m = STAND.margin
      for (const e of fresh) {
        const b = e.b
        if (b && (x0 - m > b[2] || x1 + m < b[0] || z0 - m > b[3] || z1 + m < b[1])) continue
        if (out === NONE) out = []
        out.push(e)
      }
      return out
    }
    const colsOf = entries => (entries.length ? entries.map(e => e.col) : NONE)
    const colsAt = (fresh, x, z) => (fresh ? colsOf(within(fresh, x, z, x, z)) : undefined)

    /** Which points of a walker's path have room, the steps either side included (a run of STAND.run steps at a time). */
    function* pathRoom(pts, sink, fresh) {
      const n = pts.length
      const room = new Array(n)
      const ok = new Array(n).fill(true)
      for (let i0 = 0; i0 < Math.max(n - 1, 1); i0 += STAND.run) {
        if (late()) yield
        const i1 = Math.min(i0 + STAND.run, n - 1)
        let near
        let cols
        if (fresh) {
          let x0 = Infinity
          let x1 = -Infinity
          let z0 = Infinity
          let z1 = -Infinity
          for (let i = i0; i <= i1; i++) {
            x0 = Math.min(x0, pts[i].x)
            x1 = Math.max(x1, pts[i].x)
            z0 = Math.min(z0, pts[i].z)
            z1 = Math.max(z1, pts[i].z)
          }
          near = within(fresh, x0, z0, x1, z1)
          if (!near.length) continue
          cols = colsOf(near)
        }
        if (bandFree(pts, i0, i1, sink, cols)) continue
        st.close++
        for (let i = i0; i <= i1; i++) if (room[i] === undefined) room[i] = roomAt(pts[i].x, pts[i].z, sink, near && colsAt(near, pts[i].x, pts[i].z))
        for (let i = i0 + 1; i <= i1; i++) {
          if (room[i - 1] === false && room[i] === false) continue
          const p = pts[i - 1]
          const q = pts[i]
          const stepCols = near && colsOf(within(near, Math.min(p.x, q.x), Math.min(p.z, q.z), Math.max(p.x, q.x), Math.max(p.z, q.z)))
          if (!stepFree(p, q, sink, stepCols)) ok[i - 1] = ok[i] = false
        }
      }
      for (let i = 0; i < n; i++) if (room[i] === false) ok[i] = false
      return ok
    }

    /** The nearest roomy spot within STAND.out of (x, z), tried in rings, the first bearing toward the road (a spot at a time). */
    function* stepOut(rec, x, z, sink) {
      const n = route.nearest(x, z)
      const p = route.poseAt(n.s, 0)
      const t0 = Math.atan2(p.x - x, p.z - z)
      for (let r = STAND.ring; r <= STAND.out + 1e-6; r += STAND.ring) {
        for (let k = 0; k < 16; k++) {
          if (late()) yield
          const t = t0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (TAU / 16)
          const tx = x + Math.sin(t) * r
          const tz = z + Math.cos(t) * r
          if (barred(tx, tz) || wet(tx, tz) || !offRoad(tx, tz, 0.7) || taken(rec, tx, tz)) continue
          if (roomy(tx, tz, sink)) return [tx, tz]
        }
      }
      return null
    }

    /** Rewrite an instance where its record now stands (put away: scaled to nothing, under the ground). */
    function rewrite(inst, rec) {
      if (!inst || !scatter.live.has(inst)) return
      const g = rec.y ?? ctx.terrain.heightAt(rec.x, rec.z)
      _sq.setFromAxisAngle(_up, rec.yaw || 0)
      _sp.set(rec.x, g - (rec.sink ?? 0.05) - (rec.hidden ? 60 : 0), rec.z)
      _ss.set(rec.sx ?? rec.scale ?? 1, rec.sy ?? rec.scale ?? 1, rec.sz ?? rec.scale ?? 1)
      _sm.compose(_sp, _sq, _ss)
      const parts = inst.model.parts
      for (let k = 0; k < parts.length; k++) parts[k].mesh.setMatrixAt(inst.ids[k], _sm)
      inst.x = rec.x
      inst.z = rec.z
    }
    function moveTo(rec, inst, x, z) {
      rec.x = x
      rec.z = z
      mark(rec, x, z)
      const a = rec._a
      if (a) {
        a.x = a.out.x = x
        a.z = a.out.z = z
        a.y0 = null
        a.dirty = true
      }
      rewrite(inst, rec)
    }
    function putAway(rec, inst) {
      rec.hidden = true
      rec.sx = rec.sy = rec.sz = 0.001
      rewrite(inst, rec)
      st.away++
    }
    /** A walker left without room to walk stands where it is told to. */
    function stand(rec, inst, x, z) {
      const a = rec._a
      if (a && a.kind === 'walker') {
        a.kind = 'person'
        a.range = 38
        a.pts = a.cum = null
        a.sx = a.sz = a.wx = a.wz = a.psx = a.psz = 0
        a.aw = null
        a.gait = 0
        a.air = false
        a.yaw = rec.yaw
      }
      moveTo(rec, inst, x, z)
      st.stood++
    }

    function* checkPath(rec, inst, a, sink, fresh) {
      const pts = a.pts
      const n = pts.length
      const ok = yield* pathRoom(pts, sink, fresh)
      if (ok.every(Boolean)) return
      const h = Math.min(Math.max(a.home ?? 0, 0), n - 1)
      const runs = []
      for (let i = 0; i < n; i++) {
        if (!ok[i]) continue
        let j = i
        while (j + 1 < n && ok[j + 1]) j++
        runs.push([i, j])
        i = j
      }
      const length = ([i, j]) => a.cum[j] - a.cum[i]
      const off = ([i, j]) => Math.abs(i + j - 2 * h)
      const run = runs.find(([i, j]) => i <= h && h <= j) || runs.sort((u, v) => length(v) - length(u) || off(u) - off(v))[0]
      if (!run) {
        const spot = yield* stepOut(rec, rec.x, rec.z, sink)
        if (spot) stand(rec, inst, spot[0], spot[1])
        else putAway(rec, inst)
        return
      }
      const [i0, i1] = run
      const home = Math.min(Math.max(h, i0), i1)
      if (length(run) < 4 - 1e-6) {
        stand(rec, inst, pts[home].x, pts[home].z)
        return
      }
      // the path cut back to the run, the clock set so the figure starts at its home (as when it was planned)
      a.pts = pts.slice(i0, i1 + 1)
      a.cum = [0]
      for (let i = 1; i < a.pts.length; i++) a.cum.push(a.cum[i - 1] + Math.hypot(a.pts[i].x - a.pts[i - 1].x, a.pts[i].z - a.pts[i - 1].z))
      a.len = a.cum[a.cum.length - 1]
      a.home = home - i0
      a.tw = a.cum[a.home] / a.v
      a.back = 0
      a.held = 0
      a.lx = a.lz = undefined
      if (home !== h) moveTo(rec, inst, a.pts[a.home].x, a.pts[a.home].z)
      a.x = a.pts[a.home].x
      a.z = a.pts[a.home].z
      a.dirty = true
      st.trimmed++
    }

    /** The bounds of someone's place and path (a path only ever gets shorter, so they hold until the next check). */
    function footprint(rec) {
      let x0 = rec.x
      let x1 = rec.x
      let z0 = rec.z
      let z1 = rec.z
      const a = rec._a
      if (a && a.kind === 'walker' && a.pts) {
        for (const p of a.pts) {
          x0 = Math.min(x0, p.x)
          x1 = Math.max(x1, p.x)
          z0 = Math.min(z0, p.z)
          z1 = Math.max(z1, p.z)
        }
      }
      rec._fp = [x0, z0, x1, z1]
    }

    /**
     * Check someone: against every fixed collider, or with `fresh` against those come in since their last check. A
     * step at a time (a generator, see deadline); all it changes it changes after its last step, at once.
     */
    function* check(rec, inst, fresh) {
      if (fresh) st.rechecked++
      else st.checked++
      const sink = rec.sink ?? 0.05
      const a = rec._a
      if (a && a.kind === 'walker' && a.pts) yield* checkPath(rec, inst, a, sink, fresh)
      else if (!roomAt(rec.x, rec.z, sink, colsAt(fresh, rec.x, rec.z))) {
        const spot = yield* stepOut(rec, rec.x, rec.z, sink)
        if (spot) {
          moveTo(rec, inst, spot[0], spot[1])
          st.moved++
        } else putAway(rec, inst)
      }
      if (rec.hidden) {
        done.delete(rec)
        return
      }
      footprint(rec)
      done.add(rec)
    }
    /**
     * Start someone's check. A first check counts them in `done` at once, their place and path grown by how far they
     * may step out, so a collider that comes in while it goes on (over several frames) is held against them after.
     */
    function begin(rec, inst) {
      if (!rec._fp) {
        footprint(rec)
        const f = rec._fp
        rec._fp = [f[0] - STAND.out, f[1] - STAND.out, f[2] + STAND.out, f[3] + STAND.out]
        rec._new = null
        done.add(rec)
        return { it: check(rec, inst), inst, fresh: null }
      }
      const fresh = rec._new.filter(e => e.col.isValid())
      rec._new = null
      return fresh.length ? { it: check(rec, inst, fresh), inst, fresh } : null
    }
    /** Drop a check that has not finished (it has changed nothing yet): a first one starts again, the colliders of another wait again. */
    function drop(rec) {
      const job = rec._job
      rec._job = null
      if (!job) return
      if (job.fresh) rec._new = rec._new ? job.fresh.concat(rec._new) : job.fresh
      else {
        rec._fp = rec._new = null
        done.delete(rec)
      }
    }

    /** A shape's bounds on the ground, [x0, z0, x1, z1] (null for a kind of shape not listed here: it reaches everyone). */
    function boundsOf(col) {
      const type = col.shapeType()
      let cx = 0
      let cy = 0
      let cz = 0
      let hx
      let hy
      let hz
      if (type === SHAPE.Cuboid || type === SHAPE.RoundCuboid) {
        const h = col.halfExtents()
        if (!h) return null
        hx = h.x
        hy = h.y
        hz = h.z
      } else if (type === SHAPE.Ball) hx = hy = hz = col.radius()
      else if (type === SHAPE.Capsule) {
        hx = hz = col.radius()
        hy = col.halfHeight() + hx
      } else if (type === SHAPE.Cylinder || type === SHAPE.Cone || type === SHAPE.RoundCylinder || type === SHAPE.RoundCone) {
        hx = hz = col.radius()
        hy = col.halfHeight()
      } else if (type === SHAPE.TriMesh || type === SHAPE.ConvexPolyhedron || type === SHAPE.RoundConvexPolyhedron) {
        const v = col.vertices()
        if (!v || v.length < 3) return null
        const lo = [Infinity, Infinity, Infinity]
        const hi = [-Infinity, -Infinity, -Infinity]
        for (let i = 0; i < v.length; i++) {
          const k = i % 3
          if (v[i] < lo[k]) lo[k] = v[i]
          if (v[i] > hi[k]) hi[k] = v[i]
        }
        cx = (lo[0] + hi[0]) / 2
        cy = (lo[1] + hi[1]) / 2
        cz = (lo[2] + hi[2]) / 2
        hx = (hi[0] - lo[0]) / 2
        hy = (hi[1] - lo[1]) / 2
        hz = (hi[2] - lo[2]) / 2
      } else if (type === SHAPE.HeightField) {
        // the corridor's ground, one per chunk (physics.js), upright: its heights do not change its bounds on the ground
        const s = col.heightfieldScale()
        if (!s) return null
        hx = s.x / 2
        hy = 0
        hz = s.z / 2
      } else return null
      if (!Number.isFinite(hx + hy + hz)) return null
      const r = ROUND.has(type) ? col.roundRadius() || 0 : 0
      hx += r
      hy += r
      hz += r
      const t = col.translation()
      const { x, y, z, w } = col.rotation()
      // the box turned with the collider: each axis on the ground takes the turned half sizes
      const m00 = 1 - 2 * (y * y + z * z)
      const m01 = 2 * (x * y - z * w)
      const m02 = 2 * (x * z + y * w)
      const m20 = 2 * (x * z - y * w)
      const m21 = 2 * (y * z + x * w)
      const m22 = 1 - 2 * (x * x + y * y)
      const ex = Math.abs(m00) * hx + Math.abs(m01) * hy + Math.abs(m02) * hz
      const ez = Math.abs(m20) * hx + Math.abs(m21) * hy + Math.abs(m22) * hz
      const px = t.x + m00 * cx + m01 * cy + m02 * cz
      const pz = t.z + m20 * cx + m21 * cy + m22 * cz
      return [px - ex, pz - ez, px + ex, pz + ez]
    }
    /** A collider just come in: whoever was checked and stands or walks within its reach is checked against it (true: someone is). */
    function arrived(col) {
      if (!col.isValid() || col.isSensor()) return false
      const body = col.parent()
      if (body && !body.isFixed()) return false
      let b = null
      try {
        b = boundsOf(col)
      } catch (e) {
        b = null
      }
      const m = STAND.margin
      let any = false
      for (const rec of done) {
        const f = rec._fp
        if (b && (f[0] - m > b[2] || f[2] + m < b[0] || f[1] - m > b[3] || f[3] + m < b[1])) continue
        if (!rec._new) rec._new = []
        rec._new.push({ col, b })
        any = true
      }
      return any
    }

    /** The bounds of a chunk's records (the plan's chunks of CHUNK m; kept while their number holds). */
    const spans = new WeakMap()
    function spanOf(chunk) {
      let b = spans.get(chunk)
      if (!b || b.n !== chunk.records.length) {
        b = { n: chunk.records.length, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
        for (const r of chunk.records) {
          b.x0 = Math.min(b.x0, r.x)
          b.x1 = Math.max(b.x1, r.x)
          b.z0 = Math.min(b.z0, r.z)
          b.z1 = Math.max(b.z1, r.z)
        }
        spans.set(chunk, b)
      }
      return b
    }
    /**
     * Who waits for a check within STAND.reach of the camera (never checked, or checked before a collider came in that
     * reaches them), nearest first. On the way the colliders of every chunk's instances spawned since join `owned`
     * (a loaded chunk's set of instances only grows). Chunks whose records all lie farther than the reach are passed over.
     */
    function rebuild() {
      queue = []
      qi = 0
      const far = STAND.reach + 1
      for (const chunk of scatter.plan.chunks.values()) {
        const live = chunk.live
        if (!live) continue
        if (marked.get(live) !== live.size) {
          marked.set(live, live.size)
          for (const inst of live) for (const h of inst.handles || []) if (h && typeof h === 'object') owned.add(h)
        }
        const b = spanOf(chunk)
        if (seen.x < b.x0 - far || seen.x > b.x1 + far || seen.z < b.z0 - far || seen.z > b.z1 + far) continue
        for (const inst of live) {
          const rec = inst.record
          if (rec.owner !== 'person' || rec.hidden || (rec._fp && !rec._new && !rec._job) || SEATED.test(rec.model)) continue
          const d = Math.hypot(inst.x - seen.x, inst.z - seen.z)
          if (d < STAND.reach) queue.push({ rec, inst, d })
        }
      }
      queue.sort((u, v) => u.d - v.d)
    }
    /**
     * Someone checked who is now far from the camera (out past the reach) is let go: they are checked in full again
     * when they come back within reach, so the colliders that come in meanwhile (all of them, after a jump) need not
     * be held against them.
     */
    function forget() {
      const far = STAND.reach + 40
      for (const rec of done) {
        const f = rec._fp
        if (seen.x > f[0] - far && seen.x < f[2] + far && seen.z > f[1] - far && seen.z < f[3] + far) continue
        rec._fp = rec._new = rec._job = null
        done.delete(rec)
      }
    }

    return {
      /**
       * One frame's checks, in at most `spare` ms (at least one piece of work when there is any): returns true when
       * someone was put away (the caller drops them from its lists).
       */
      tick(dt, spare = STAND.ms) {
        const t0 = performance.now()
        const until = t0 + spare
        since += dt
        const n = world.colliders.len()
        const recount = n !== count
        const spawned = scatter.live.size !== liveN
        liveN = scatter.live.size
        const scan = since >= SCAN_EVERY
        if (recount || spawned || scan) {
          ctx.renderer.camera.getWorldPosition(seen)
          if (done.size) forget()
        }
        // the colliders that came in since the last look: on a change of their number, and every scan (a chunk out
        // and one in)
        let added = false
        if (recount || scan) {
          count = n
          const by = STAND.near + STAND.wide
          world.colliders.forEach(col => {
            if (met.has(col)) return
            met.add(col)
            added = true
            if (!done.size) return
            const t = col.translation()
            if (Math.abs(t.x - seen.x) < by && Math.abs(t.z - seen.z) < by) urgent.push(col)
            else pending.push(col)
          })
        }
        if (added) st.epoch++
        // the queries hold every collider there is (none came or went since the last whole step): else nobody is
        // checked this frame (who the new colliders reach is noted all the same) and the checks go on after the next
        const ready = n === whole
        if (!ready) st.waits++
        if (added || spawned || scan) {
          since = 0
          due = true
        }
        const away = st.away
        let worked = false
        const more = () => !worked || performance.now() < until
        // the colliders come in near the camera at once (once the queries hold them), and whoever they reach near it is
        // checked against them now (a check of theirs still going first): nobody stands inside a building that has
        // just come in beside them
        if (urgent.length && ready) {
          let hit = false
          for (const col of urgent) if (arrived(col)) hit = true
          urgent = []
          worked = true
          if (hit) {
            rebuild()
            due = false
            for (const { rec, inst, d } of queue) {
              if (d >= STAND.near) break
              if (rec._job && rec._job.inst !== inst) drop(rec)
              if (rec.hidden || !scatter.live.has(inst)) continue
              if (rec._job) {
                went = 0
                while (!rec._job.it.next().done);
                rec._job = null
              }
              if (!rec._fp || !rec._new || rec.hidden) continue
              rec._job = begin(rec, inst)
              if (!rec._job) continue
              went = 0
              while (!rec._job.it.next().done);
              rec._job = null
            }
          }
        }
        // first who the new colliders reach, then the list of who waits, then the checks, nearest first
        while (pi < pending.length && more()) {
          if (arrived(pending[pi++])) due = true
          worked = true
        }
        if (pi >= pending.length && pending.length) {
          pending = []
          pi = 0
        }
        if (due && more()) {
          rebuild()
          due = false
          worked = true
        }
        // the cells first (before anyone is checked, so before anyone moves), then the checks
        if (qi < queue.length && !filled && more()) {
          fill(until)
          worked = true
        }
        if (qi < queue.length && filled && ready) {
          st.busy++
          deadline = until
          while (qi < queue.length && more()) {
            const { rec, inst } = queue[qi]
            // someone whose instance went (a chunk out and in again) is checked afresh with the new one
            if (rec._job && rec._job.inst !== inst) drop(rec)
            if (rec.hidden || !scatter.live.has(inst)) {
              qi++
              continue
            }
            if (!rec._job && (!rec._fp || rec._new)) rec._job = begin(rec, inst)
            if (!rec._job) {
              qi++
              continue
            }
            went = 0
            worked = true
            if (!rec._job.it.next().done) break
            rec._job = null
            qi++
          }
          deadline = Infinity
        }
        const ms = performance.now() - t0
        st.ms += ms
        if (ms > st.max) st.max = ms
        return st.away !== away
      },
      /** After each whole step of the world (the motion system's fixedUpdate, after physics.js has stepped it). */
      stepped() {
        whole = world.colliders.len()
      },
      stats: () => ({ ...st, ms: Math.round(st.ms * 10) / 10, max: Math.round(st.max * 1000) / 1000, queued: queue.length - qi, pending: pending.length - pi, done: done.size }),
    }
  }

  if (reduced) {
    return {
      stats: () => ({ ...info, guarded: guard.stats ? guard.stats() : 0, standing: standing.stats() }),
      fixedUpdate() {
        standing.stepped()
      },
      update(dt) {
        guard.update(Math.min(dt, 0.1))
        standing.tick(Math.min(dt, 0.1))
      },
      dispose() {
        guard.dispose()
      },
    }
  }

  // ------------------------------------------------------------------------------------------ driving
  const eye = new THREE.Vector3()
  let pidCount = 0
  // bw, bl: half width and half length of the car's body, bc: its centre ahead of the car's origin
  const car = { x: 1e9, z: 1e9, sp: 0, vx: 0, vz: 0, hx: 0, hz: 1, on: false, bw: ROOM.hullW, bl: 1.33, bc: 0 }
  const _m = new THREE.Matrix4()
  const _q = new THREE.Quaternion()
  const _e = new THREE.Euler(0, 0, 0, 'YXZ')
  const _p = new THREE.Vector3()
  const _s = new THREE.Vector3()
  let active = []
  /** The people near the car this frame (walkers and bystanders), for the room between people. */
  const crowd = []
  let crowdStamp = 0
  /** Someone other than `self` stands within `sep` of (x, z); with (fx, fz): and (x, z) is closer to them than (fx, fz) is. */
  function crowded(self, x, z, fx, fz) {
    for (const b of crowd) {
      if (b === self) continue
      const d = Math.hypot(x - b.out.x, z - b.out.z)
      if (d < CROWD.sep && (fx === undefined || d < Math.hypot(fx - b.out.x, fz - b.out.z) - 1e-4)) return true
    }
    return false
  }
  let scanT = 1
  let clock = 0
  let yTick = 0

  const groundY = (a, x, z) => ctx.terrain.heightAt(x, z) - (a.rec.sink ?? 0.05)

  function writeMatrix(inst, x, y, z, o, park) {
    if (park) {
      _p.set(x, y - 60, z)
      _s.set(0.001, 0.001, 0.001)
      _q.identity()
    } else {
      _p.set(x, y + o.dy, z)
      _e.set(o.pitch, o.yaw, o.roll, 'YXZ')
      _q.setFromEuler(_e)
      _s.set(o.sx, o.sy, o.sz)
    }
    _m.compose(_p, _q, _s)
    const parts = inst.model.parts
    for (let k = 0; k < parts.length; k++) parts[k].mesh.setMatrixAt(inst.ids[k], _m)
    inst.x = x
    inst.z = z
  }

  function apply(a) {
    const o = a.out
    if (a.y0 === null || a.moving) a.yy = groundY(a, o.x, o.z)
    if (a.flying) {
      if (a.twin) writeMatrix(a.twin, o.x, a.yy, o.z, o, false)
      if (a.inst) writeMatrix(a.inst, a.rec.x, a.yy, a.rec.z, o, true)
    } else {
      if (a.inst) writeMatrix(a.inst, o.x, a.yy, o.z, o, false)
      if (a.twin && a.parkTwin !== false) {
        writeMatrix(a.twin, a.rec.x, a.yy, a.rec.z, o, true)
        a.parkTwin = false
      }
    }
    if (a.y0 === null) a.y0 = a.yy
  }

  /** Yaw-rate banking: a figure leans into a turn instead of snapping round. */
  function bank(a, dt, k) {
    const rate = wrap(a.yaw - a.pyaw) / Math.max(dt, 1e-3)
    a.pyaw = a.yaw
    a.rate += (rate - a.rate) * Math.min(1, dt * 8)
    return clamp(-a.rate * k, -0.22, 0.22)
  }

  /** The car matters when it is coming at the thing (or already very close), not when it merely drives past. */
  function reaction(a, dt, R, d) {
    const px = a.x ?? a.rec.x
    const pz = a.z ?? a.rec.z
    const closing = d > 0.1 ? ((px - car.x) * car.vx + (pz - car.z) * car.vz) / d : 0
    const target = car.on && (d < 3.5 || (car.sp > 0.8 && d < R + car.sp * 0.7 && closing > 0.3)) ? 1 : 0
    a.alert += (target - a.alert) * Math.min(1, dt * (target > a.alert ? 6 : 1.1))
  }

  /**
   * A person near the car's line steps clear of it and STAYS clear until the car has gone: the way a person walks
   * (a limited speed that eases in and out, never a snap), measured against the car's heading so a car that has
   * slowed or stopped still counts. They only come back once the car is well away, so nobody is drawn back toward
   * a car that has just braked for them. Returns the offset to add to where they stand.
   */
  function dodge(a, dt, px, pz) {
    if (car.on) {
      const rx = px - car.x
      const rz = pz - car.z
      const dist = Math.hypot(rx, rz)
      // the car's axis: its heading (steady even when stopped); the sign says whether it is going forwards or back
      const ux = car.hx
      const uz = car.hz
      const dir = car.sp > 0.5 ? Math.sign(car.vx * ux + car.vz * uz) || 1 : 1
      const ahead = (rx * ux + rz * uz) * dir
      const side = rx * uz - rz * ux
      const grow = car.bw - ROOM.hullW // a wider car clears a wider lane
      const reach = car.bl + 1.9 + car.sp * DODGE.look
      const inLane = ahead > -(car.bl + 0.9) && ahead < reach && Math.abs(side) < DODGE.lane + grow
      if (inLane) {
        // step away from the road (the way from the centre line to them, found once), never toward the carriageway
        // or across the car's path, as far as is needed to clear it and there is room (a wall, the water); someone
        // with no room stays put and waits (driveWalker), and the car eases off (yieldTo)
        if (a.dside === undefined) {
          const n = route.nearest(px, pz)
          const c = route.poseAt(n.s, 0)
          const l = Math.hypot(px - c.x, pz - c.z) || 1
          a.dside = 1
          a.dox = (px - c.x) / l
          a.doz = (pz - c.z) / l
          // how far out there is room: 1.2 m, else half of it, else none
          a.droom = free(px + a.dox * 1.2, pz + a.doz * 1.2, 0.3, false) ? 1.2 : free(px + a.dox * 0.6, pz + a.doz * 0.6, 0.3, false) ? 0.6 : 0
        }
        let need = Math.min(a.droom, Math.max(0, DODGE.gap + grow - Math.abs(side)))
        // the car may be further out than they are (on the footpath, a plaza, another branch of the road): then
        // "away from the road" is toward the car, so they wait where they are instead
        if (need > 0) {
          const g0 = hullGap(px, pz)[0]
          if (hullGap(px + a.dox * need, pz + a.doz * need)[0] < g0) need = 0
        }
        // nor into someone else: then they wait where they are too
        if (need > 0 && crowded(a, px + a.dox * need, pz + a.doz * need, px, pz)) need = 0
        a.dtx = a.dox * need
        a.dtz = a.doz * need
        a.dnear = true
      } else if (a.dnear && (dist > DODGE.release + car.sp * 0.5 || (ahead < -DODGE.passed && car.sp > 1))) {
        // let go only when the car is well away, or has clearly gone past and is driving off
        a.dnear = false
      }
      if (!a.dnear) {
        a.dtx = 0
        a.dtz = 0
        a.dside = undefined
      }
    } else if (a.dnear) {
      a.dnear = false
      a.dtx = 0
      a.dtz = 0
      a.dside = undefined
    }
    const tx = a.dtx || 0
    const tz = a.dtz || 0
    // walking pace, eased: the speed itself ramps up and down, so there is no jerk at the start or the end
    const ex = tx - (a.dx || 0)
    const ez = tz - (a.dz || 0)
    const gap = Math.hypot(ex, ez)
    const top = a.dnear ? DODGE.pace : DODGE.back
    const want = gap > 1e-3 ? Math.min(top, gap * 2.2) : 0
    const wvx = gap > 1e-3 ? (ex / gap) * want : 0
    const wvz = gap > 1e-3 ? (ez / gap) * want : 0
    const k = Math.min(1, dt * 5)
    a.dvx = (a.dvx || 0) + (wvx - (a.dvx || 0)) * k
    a.dvz = (a.dvz || 0) + (wvz - (a.dvz || 0)) * k
    a.dx = (a.dx || 0) + a.dvx * dt
    a.dz = (a.dz || 0) + a.dvz * dt
    return [a.dx, a.dz, 0]
  }

  /** How far (x, z) is from the car's body, and the way out of it: [gap, nx, nz] (0 and the shortest way out inside it). */
  const _gap = [0, 0, 0]
  function hullGap(x, z) {
    const rx = x - car.x
    const rz = z - car.z
    const side = rx * car.hz - rz * car.hx
    const fwd = rx * car.hx + rz * car.hz - car.bc
    const ds = Math.abs(side) - car.bw
    const df = Math.abs(fwd) - car.bl
    let ns = 0
    let nf = 0
    let gap = 0
    if (ds > 0 || df > 0) {
      const es = Math.max(ds, 0)
      const ef = Math.max(df, 0)
      gap = Math.hypot(es, ef)
      ns = (es / gap) * Math.sign(side)
      nf = (ef / gap) * Math.sign(fwd)
    } else if (ds > df) ns = Math.sign(side) || 1
    else nf = Math.sign(fwd) || 1
    _gap[0] = gap
    // back to the world: the car's right is (hz, -hx) in the sense of `side`, its forward (hx, hz)
    _gap[1] = ns * car.hz + nf * car.hx
    _gap[2] = -ns * car.hx + nf * car.hz
    return _gap
  }

  /**
   * Keep-out: a person the car itself comes closer to than ROOM.keep is eased out of its way, quickly but at a
   * stepping pace (no snap), measured from where they would stand without it, so it never builds up.
   */
  function keepOut(a, dt, x, z) {
    let wx = 0
    let wz = 0
    if (car.on && Math.abs(x - car.x) < 8 && Math.abs(z - car.z) < 8) {
      const [gap, nx, nz] = hullGap(x, z)
      if (gap < ROOM.keep) {
        const need = ROOM.keep - gap
        wx = nx * need
        wz = nz * need
        // never into a wall or another person: if the shortest way out is taken, the next shortest round the
        // car's body that has room (kept while it lasts, so the way does not flip from frame to frame)
        const way = keepWay(a, x, z, wx, wz)
        wx = way[0]
        wz = way[1]
      } else a.kway = undefined
    } else a.kway = undefined
    const k = Math.min(1, dt * 8)
    let kx = (a.kx || 0) + (wx - (a.kx || 0)) * k
    let kz = (a.kz || 0) + (wz - (a.kz || 0)) * k
    const l = Math.hypot(kx - (a.kx || 0), kz - (a.kz || 0))
    const top = ROOM.push * dt
    if (l > top) {
      kx = (a.kx || 0) + ((kx - (a.kx || 0)) / l) * top
      kz = (a.kz || 0) + ((kz - (a.kz || 0)) / l) * top
    }
    a.kx = kx
    a.kz = kz
    return [x + kx, z + kz]
  }

  /**
   * The keep-out's way out for a person at (x, z): [dx, dz]. Way 0 is the shortest one (sx, sz); ways 1-4 leave
   * the body by its right, left, front and back to ROOM.keep beyond it, of which only their own side, the back and
   * (car standing or reversing) the front are tried. The first with room, in order of length (the one already
   * taken first); if none has room, the shortest (better beside a wall than inside the car).
   */
  const _ways = [[0, 0, 0, 0], [1, 0, 0, 0], [2, 0, 0, 0], [3, 0, 0, 0], [4, 0, 0, 0]]
  const _way = [0, 0]
  function keepWay(a, x, z, sx, sz) {
    const rx = x - car.x
    const rz = z - car.z
    const side = rx * car.hz - rz * car.hx
    const fwd = rx * car.hx + rz * car.hz - car.bc
    const rgt = [car.hz, -car.hx]
    const ahd = [car.hx, car.hz]
    const set = (w, len, ux, uz) => {
      w[1] = len
      w[2] = ux * len
      w[3] = uz * len
    }
    set(_ways[0], Math.hypot(sx, sz), 1, 0)
    _ways[0][2] = sx
    _ways[0][3] = sz
    set(_ways[1], car.bw + ROOM.keep - side, rgt[0], rgt[1])
    set(_ways[2], car.bw + ROOM.keep + side, -rgt[0], -rgt[1])
    set(_ways[3], car.bl + ROOM.keep - fwd, ahd[0], ahd[1])
    set(_ways[4], car.bl + ROOM.keep + fwd, -ahd[0], -ahd[1])
    // only out by their own side or behind the car: never across its body to the far side, and never ahead of it
    // along its side while it drives forward (the front only while it stands or reverses)
    const own = side >= 0 ? 1 : 2
    const ahead = car.vx * car.hx + car.vz * car.hz > 0.3
    const order = _ways.filter(w => w[0] === 0 || (w[1] > 0 && (w[0] === own || w[0] === 4 || (w[0] === 3 && !ahead)))).sort((p, q) => (q[0] === a.kway) - (p[0] === a.kway) || p[1] - q[1])
    let pick = _ways[0]
    // a wall only counts if they are clear of it now (people stand close to walls), a person if they come closer
    const clear = standable(x, z)
    for (const w of order) {
      const tx = x + w[2]
      const tz = z + w[3]
      if ((!clear || standable(tx, tz)) && !crowded(a, tx, tz, x, z)) {
        pick = w
        break
      }
    }
    a.kway = pick[0]
    _way[0] = pick[2]
    _way[1] = pick[3]
    return _way
  }

  // ---- people on a path, and bystanders
  function pathAt(a, q) {
    const cum = a.cum
    let i = 1
    while (i < cum.length - 1 && cum[i] < q) i++
    const t = clamp((q - cum[i - 1]) / Math.max(cum[i] - cum[i - 1], 1e-6), 0, 1)
    const p0 = a.pts[i - 1]
    const p1 = a.pts[i]
    return [lerp(p0.x, p1.x, t), lerp(p0.z, p1.z, t), Math.atan2(p1.x - p0.x, p1.z - p0.z)]
  }

  function driveWalker(a, dt) {
    const d = Math.hypot(car.x - a.x, car.z - a.z)
    reaction(a, dt, 10, d)
    const o = a.out
    const L = a.len
    const leg = L / a.v
    const cycle = 2 * (leg + a.pause)
    // eased legs: the figure starts and ends each leg slowly (blend of linear and smoothstep), no constant-speed drift
    const ease = u => lerp(u, u * u * (3 - 2 * u), 0.7)
    // a walker keeps walking, but never into the car: where the next step would take them closer to its body than
    // ROOM.wait they stop and wait; if it is still in the way after ROOM.turn seconds they turn and walk back
    const qAt = tw => {
      const cc = ((tw % cycle) + cycle) % cycle
      return cc < leg ? ease(cc / leg) * L : cc < leg + a.pause ? L : cc < 2 * leg + a.pause ? L - ease((cc - leg - a.pause) / leg) * L : 0
    }
    let held = false
    let byPeople = false
    const nearCar = car.on && d < 14 + car.sp
    if (nearCar || a.crowd === crowdStamp) {
      const [x0, z0] = pathAt(a, qAt(a.tw))
      const [x1, z1] = pathAt(a, qAt(a.tw + dt))
      if (nearCar) {
        const g0 = hullGap(x0, z0)[0]
        const g1 = hullGap(x1, z1)[0]
        held = g1 < ROOM.wait + car.sp * 0.15 && g1 < g0 - 1e-4
      }
      // nor into another person near the car (someone waiting for it, or stepping aside): wait, and soon turn back
      if (!held && a.crowd === crowdStamp) {
        const sx = a.out.x
        const sz = a.out.z
        byPeople = held = crowded(a, sx + x1 - x0, sz + z1 - z0, sx, sz)
      }
    }
    if (held) {
      a.held = (a.held || 0) + dt
      if (a.held > (byPeople ? CROWD.turn : ROOM.turn)) {
        // walk back the way they came: the mirror of this moment in the cycle has the same spot, the other way
        const c0 = ((a.tw % cycle) + cycle) % cycle
        if (c0 < leg || (c0 > leg + a.pause && c0 < 2 * leg + a.pause)) a.tw += 2 * leg + a.pause - 2 * c0
        a.held = 0
      }
    } else {
      a.held = Math.max(0, (a.held || 0) - dt)
      a.tw += dt
    }
    const c = ((a.tw % cycle) + cycle) % cycle
    let q
    let dir
    let walking = true
    if (c < leg) {
      q = ease(c / leg) * L
      dir = 1
    } else if (c < leg + a.pause) {
      q = L
      dir = 1
      walking = false
    } else if (c < 2 * leg + a.pause) {
      q = L - ease((c - leg - a.pause) / leg) * L
      dir = -1
    } else {
      q = 0
      dir = -1
      walking = false
    }
    const [px, pz, h] = pathAt(a, q)
    const heading = dir > 0 ? h : h + Math.PI
    // the turn at each end: while paused the figure faces back the way it will go
    const face = walking ? heading : heading + Math.PI
    let target = face
    a.yaw = easeYaw(a.yaw, target, 2.4, dt)
    // a step back along the path, away from the car
    const sgn = (car.x - px) * Math.sin(h) + (car.z - pz) * Math.cos(h) > 0 ? -1 : 1
    a.back += (0 - a.back) * Math.min(1, dt * 2.5)
    const q2 = clamp(q + a.back, 0, L)
    const [px0, pz0] = pathAt(a, q2)
    const [ddx, ddz, hop] = dodge(a, dt, px0, pz0)
    const [bx, bz] = keepOut(a, dt, px0 + ddx, pz0 + ddz)
    a.x = bx
    a.z = bz
    // the stride phase follows the ground covered (one step per 0.62 m, 1.1 m when jogging), so the rock never slides
    const covered = Math.hypot(bx - (a.lx ?? bx), bz - (a.lz ?? bz))
    a.lx = bx
    a.lz = bz
    a.step = (a.step || 0) + (covered * Math.PI) / (a.jog ? 1.1 : 0.62)
    const gait = clamp(covered / Math.max(dt, 1e-3) / a.v, 0, 1) // 0 when standing, easing in and out with the legs
    const still = a.tempo
    // for the jointed stand-in (puppets.js): the gait eased, and whether the figure is mid-hop
    a.gait = (a.gait || 0) + (gait - (a.gait || 0)) * Math.min(1, dt * 8)
    a.air = hop > 0.08
    o.x = bx
    o.z = bz
    o.yaw = a.yaw
    o.dy = Math.abs(Math.sin(a.step)) * (a.jog ? 0.05 : 0.024) * gait + (1 - gait) * Math.sin(a.t * a.tempo + a.ph) * 0.004 + hop
    o.roll = Math.sin(a.step) * (a.jog ? 0.06 : 0.04) * gait + bank(a, dt, 0.05) + (1 - gait) * Math.sin(a.t * 0.6 * still + a.ph) * 0.012
    o.pitch = (a.jog ? 0.1 : 0.04) * gait + Math.sin(a.step * 2) * 0.012 * gait - a.alert * 0.05
    a.t += dt
    a.moving = true
  }

  function driveBystander(a, dt) {
    const d = Math.hypot(car.x - a.rec.x, car.z - a.rec.z)
    reaction(a, dt, 11, d)
    const o = a.out
    a.t += dt
    const to = Math.atan2(car.x - a.rec.x, car.z - a.rec.z)
    const off = clamp(wrap(to - a.rec.yaw), -0.95, 0.95)
    // idle: a slow individual glance and weight shift (only for those near the camera, see scan())
    const glance = Math.sin(a.t * 0.37 * a.tempo + a.ph) * Math.sin(a.t * 0.11 + a.ph * 2) * 0.32
    a.yaw = easeYaw(a.yaw, a.rec.yaw + glance * (1 - a.alert) + off * a.alert * 0.45, 2.4 + a.alert, dt)
    // the direction of the step is fixed when they first notice the car, so a car that drives by does not swing them round
    if (!a.aw || a.alert < 0.04) a.aw = d > 0.1 ? [(a.rec.x - car.x) / d, (a.rec.z - car.z) / d] : [0, 0]
    const away = a.aw
    // a step back from the car, and out of its way when it gets close (never more than 0.8 m: they stand near walls)
    const step = clamp(0.35 * a.alert + Math.max(0, 2.4 - d) * 0.45, 0, 0.8)
    a.sx = (a.sx || 0) + (away[0] * step - (a.sx || 0)) * Math.min(1, dt * 2.6)
    a.sz = (a.sz || 0) + (away[1] * step - (a.sz || 0)) * Math.min(1, dt * 2.6)
    const [ddx, ddz, hop] = dodge(a, dt, a.rec.x + a.sx, a.rec.z + a.sz)
    // the step back and the step aside together, at a posed figure's pace (CROWD.pose): no glide, nor into someone
    a.wx = a.wx || 0
    a.wz = a.wz || 0
    const ex = a.sx + ddx - a.wx
    const ez = a.sz + ddz - a.wz
    const el = Math.hypot(ex, ez)
    const top = CROWD.pose * dt
    const f = el > top ? top / el : 1
    if (!crowded(a, a.rec.x + a.wx + ex * f, a.rec.z + a.wz + ez * f, a.rec.x + a.wx, a.rec.z + a.wz)) {
      a.wx += ex * f
      a.wz += ez * f
    }
    const moved = Math.hypot(a.wx - (a.psx || 0), a.wz - (a.psz || 0))
    a.psx = a.wx
    a.psz = a.wz
    a.step = (a.step || 0) + (moved * Math.PI) / 0.5
    const gait = clamp(moved / Math.max(dt, 1e-3) / 0.8, 0, 1)
    const [kx, kz] = keepOut(a, dt, a.rec.x + a.wx, a.rec.z + a.wz)
    o.x = kx
    o.z = kz
    o.yaw = a.yaw
    o.dy = Math.abs(Math.sin(a.step)) * 0.015 * gait + hop
    o.roll = Math.sin(a.t * 0.55 * a.tempo + a.ph) * 0.012 * (1 - gait) + bank(a, dt, 0.04)
    o.pitch = -0.05 * a.alert
    o.sy = 1 + Math.sin(a.t * 1.3 * a.tempo + a.ph) * 0.003
    a.moving = true
    return true
  }

  // ---- animals on the ground
  function driveRoamer(a, dt) {
    const spec = a.spec
    const o = a.out
    const d = Math.hypot(car.x - a.x, car.z - a.z)
    reaction(a, dt, spec.R, d)
    const dHome = Math.hypot(car.x - a.rec.x, car.z - a.rec.z)
    a.t += dt
    let speed = 0
    let stepped = 0
    let moving = false
    const frightened = a.flee !== undefined && (spec.fleeR ? d < spec.fleeR + car.sp * 0.5 : a.alert > 0.55) && car.on && (car.sp > 0.8 || d < 4)
    if (frightened && a.state !== 'flee' && a.state !== 'hold') {
      a.state = 'flee'
      a.queue = a.cur === 0 ? [a.flee] : [0, a.flee]
      a.fleeing = true
    }
    if (a.state === 'hold') {
      a.holdT -= dt
      if ((dHome > 30 && a.holdT < 0) || a.holdT < -14) {
        a.state = 'move'
        a.queue = [0]
        a.fleeing = false
      }
    } else if (a.state === 'idle') {
      a.wait -= dt
      if (a.wait <= 0 && a.spots.length > 1 && a.alert < 0.3) {
        a.queue = a.cur === 0 ? [1 + Math.floor((a.t * 7.31 + a.ph * 3) % Math.max(1, (a.flee ?? a.spots.length) - 1))] : [0]
        if (a.queue[0] === a.flee || a.queue[0] >= a.spots.length) a.queue = [1 < a.spots.length && a.flee !== 1 ? 1 : 0]
        a.state = 'move'
      } else if (a.wait <= 0) a.wait = lerp(spec.pause[0], spec.pause[1], (Math.sin(a.t * 12.9898) + 1) / 2)
    }
    if ((a.state === 'move' || a.state === 'flee') && a.queue.length) {
      const target = a.spots[a.queue[0]]
      const dx = target.x - a.x
      const dz = target.z - a.z
      const dist = Math.hypot(dx, dz)
      // eased: it accelerates into the walk (faster into a flight) and brakes on the last metre
      const vmax = a.state === 'flee' ? spec.flee : spec.walk
      const want = Math.min(vmax, dist * 2.8 + 0.12)
      a.spd += (want - a.spd) * Math.min(1, dt * (a.state === 'flee' ? 7 : 3))
      speed = a.spd
      const stepLen = Math.min(dist, a.spd * dt)
      stepped = stepLen
      if (dist > 1e-4) {
        a.x += (dx / dist) * stepLen
        a.z += (dz / dist) * stepLen
        a.yaw = easeYaw(a.yaw, Math.atan2(dx, dz), 9, dt)
      }
      moving = true
      if (dist <= stepLen + 0.03) {
        a.cur = a.queue.shift()
        if (!a.queue.length) {
          if (a.state === 'flee') {
            a.state = 'hold'
            a.holdT = spec.hold
          } else {
            a.state = 'idle'
            a.wait = lerp(spec.pause[0], spec.pause[1], (Math.sin(a.t * 4.1 + a.ph) + 1) / 2)
          }
        }
      }
    }
    if (!moving) a.spd += (0 - a.spd) * Math.min(1, dt * 6)
    o.x = a.x
    o.z = a.z
    // pose: the gait follows the ground covered (one stride per a.stride metres), so feet do not slide; at rest a
    // slow breath and weight shift whose tempo is the animal's own
    a.gait = (a.gait || 0) + (stepped * Math.PI) / a.stride
    const g = a.gait
    const run = clamp(speed / Math.max(spec.walk, 0.3), 0, 1.6)
    o.dy = spec.hop ? Math.abs(Math.sin(g)) * spec.hop * Math.min(1, run) : Math.abs(Math.sin(g)) * (spec.bob || 0) * Math.min(1, run)
    o.roll = Math.sin(g) * 0.05 * Math.min(1, run) + bank(a, dt, 0.06) + (1 - Math.min(1, run)) * Math.sin(a.t * 0.5 * a.tempo + a.ph) * 0.012
    o.pitch = spec.hop ? -Math.sin(g) * 0.25 * Math.min(1, run) : 0.03 * Math.min(1, run)
    o.sy = 1 + Math.sin(a.t * 1.2 * a.tempo + a.ph) * 0.004
    if (!moving) {
      if (spec.nod && a.state === 'idle') o.pitch = Math.max(0, Math.sin(a.t * 0.55 + a.ph)) * spec.nod * (1 - a.alert)
      if (a.kind === 'deer') o.pitch -= 0.18 * a.alert // the head comes up
      if (spec.hop && a.kind === 'squirrel') o.pitch += Math.max(0, Math.sin(a.t * 3.1 + a.ph) - 0.8) * 0.9 // a twitch
      const to = Math.atan2(car.x - a.x, car.z - a.z)
      const hold = a.state === 'hold' ? 0.4 : 1
      a.yaw = easeYaw(a.yaw, a.alert > 0.15 ? to : a.rec.yaw + (a.cur === 0 ? 0 : 0), 3, dt * hold)
    }
    o.yaw = a.yaw
    a.moving = true
  }

  /** Cattle ignore the car; they only breathe, each at its own tempo. */
  function driveBreather(a, dt) {
    const o = a.out
    a.t += dt
    o.x = a.rec.x
    o.z = a.rec.z
    o.yaw = a.rec.yaw
    const b = Math.sin(a.t * 1.1 * a.tempo + a.ph)
    o.sy = 1 + b * 0.007
    o.sx = 1 + b * 0.003
    o.sz = 1
    a.moving = false
  }

  function driveHorse(a, dt) {
    const d = Math.hypot(car.x - a.rec.x, car.z - a.rec.z)
    reaction(a, dt, a.spec.R, d)
    a.t += dt
    const o = a.out
    const to = Math.atan2(car.x - a.rec.x, car.z - a.rec.z)
    a.yaw = easeYaw(a.yaw, a.alert > 0.15 ? to : a.rec.yaw, 2.5, dt)
    const ax = d > 0.1 ? (a.rec.x - car.x) / d : 0
    const az = d > 0.1 ? (a.rec.z - car.z) / d : 0
    o.x = a.rec.x + ax * a.spec.step * a.alert
    o.z = a.rec.z + az * a.spec.step * a.alert
    o.yaw = a.yaw
    o.pitch = Math.max(0, Math.sin(a.t * 0.4 + a.ph)) * a.spec.nod * (1 - a.alert) - 0.22 * a.alert
    a.moving = true
  }

  // ---- birds
  function driveBird(a, dt) {
    const spec = a.spec
    const o = a.out
    const H = a.rec
    const d = Math.hypot(car.x - H.x, car.z - H.z)
    a.t += dt
    if (a.state === 'perch') {
      reaction(a, dt, spec.R, d)
      a.cool -= dt
      const scare = a.cool <= 0 && car.on && ((car.sp > 0.8 && d < spec.R + car.sp * 1.4) || d < 3)
      a.trigger = scare ? a.trigger + dt : 0
      if (a.trigger > a.delay) {
        const l = d > 0.1 ? d : 1
        const ax = (H.x - car.x) / l
        const az = (H.z - car.z) / l
        a.f = { phase: 'climb', t: 0, ax, az, D: spec.d * (0.8 + (a.ph % 1) * 0.5), flapPh: 0, T: 6 + (a.ph % 3), circleT: 0 }
        const nx = -az * a.sigma
        const nz = ax * a.sigma
        a.f.cx = H.x + ax * a.f.D + nx * spec.rad
        a.f.cz = H.z + az * a.f.D + nz * spec.rad
        a.f.th0 = Math.atan2(H.z + az * a.f.D - a.f.cz, H.x + ax * a.f.D - a.f.cx)
        a.f.k = a.sigma
        a.state = 'fly'
        a.flying = true
        info.flying++
        return driveBird(a, 0)
      }
      // standing: a peck now and then, a look at the car
      const peck = Math.max(0, Math.sin(a.t * (1.3 + (a.ph % 1)) + a.ph) - 0.55) * 1.6
      a.yaw = easeYaw(a.yaw, a.alert > 0.15 ? Math.atan2(car.x - H.x, car.z - H.z) : H.yaw, 4, dt)
      o.x = H.x
      o.z = H.z
      o.dy = 0
      o.yaw = a.yaw
      o.pitch = peck * (1 - a.alert) * 0.5 - a.alert * 0.12
      o.roll = Math.sin(a.t * 0.9 * a.tempo + a.ph) * 0.02
      o.sx = 1
      a.moving = false
      return
    }
    const f = a.f
    f.t += dt
    f.flapPh += dt * spec.flap * TAU
    const flap = Math.abs(Math.sin(f.flapPh))
    o.sx = 0.62 + 0.38 * flap
    o.sy = 1
    o.sz = 1
    o.roll = 0
    let alt
    if (f.phase === 'climb') {
      const T = f.D / spec.speed
      const u = clamp(f.t / T, 0, 1)
      const run = u * (0.35 + 0.65 * u) // the take-off accelerates
      o.x = H.x + f.ax * f.D * run
      o.z = H.z + f.az * f.D * run
      alt = a.alt * (1 - (1 - u) * (1 - u))
      o.yaw = Math.atan2(f.ax, f.az)
      o.roll = bank(a, dt, 0.3)
      o.pitch = -0.35 * (1 - u)
      if (u >= 1) {
        f.phase = 'circle'
        f.t = 0
      }
    } else if (f.phase === 'circle') {
      const th = f.th0 + f.k * (spec.speed / spec.rad) * f.t
      o.x = f.cx + Math.cos(th) * spec.rad
      o.z = f.cz + Math.sin(th) * spec.rad
      alt = a.alt + Math.sin(f.t * 0.8 + a.ph) * 0.8
      o.yaw = Math.atan2(-Math.sin(th) * f.k, Math.cos(th) * f.k)
      o.roll = bank(a, dt, 0.45)
      o.pitch = 0
      const far = !car.on || Math.hypot(car.x - H.x, car.z - H.z) > 38
      if (f.t > f.T && (far || f.t > 40)) {
        f.phase = 'land'
        f.t = 0
        f.px = o.x
        f.pz = o.z
        f.alt1 = alt
        f.tl = Math.max(2.8, Math.hypot(H.x - o.x, H.z - o.z) / 4.5)
      }
    } else {
      const u = clamp(f.t / f.tl, 0, 1)
      const e = u * u * (3 - 2 * u)
      o.x = lerp(f.px, H.x, e)
      o.z = lerp(f.pz, H.z, e)
      alt = f.alt1 * Math.pow(1 - u, 1.6)
      o.yaw = Math.atan2(H.x - f.px, H.z - f.pz)
      o.pitch = u < 0.75 ? 0.12 : -0.5
      o.sx = 0.62 + 0.38 * Math.abs(Math.sin(f.flapPh * (1 + u)))
      o.roll = bank(a, dt, 0.3)
      if (u >= 1) {
        a.state = 'perch'
        a.flying = false
        a.cool = 4
        a.trigger = 0
        a.yaw = o.yaw
        a.parkTwin = true
        info.flying--
        o.sx = 1
        o.roll = 0
        o.pitch = 0
        o.x = H.x
        o.z = H.z
        alt = 0
      }
    }
    o.dy = alt
    a.yaw = o.yaw
    a.moving = true
  }

  function drive(a, dt) {
    switch (a.kind) {
      case 'walker':
        return driveWalker(a, dt)
      case 'horse':
        return driveHorse(a, dt)
      case 'person':
        return driveBystander(a, dt)
      case 'breather':
        return driveBreather(a, dt)
      case 'crow':
      case 'pigeon':
      case 'gull':
      case 'goose':
        return driveBird(a, dt)
      default:
        return driveRoamer(a, dt)
    }
  }

  // ---- finding the instances of the actors
  function scan() {
    const live = scatter.live
    active = []
    let total = 0
    for (const chunk of scatter.plan.chunks.values()) {
      if (!chunk.live) continue
      for (const inst of chunk.live) {
        const rec = inst.record
        if (rec.hidden) continue
        let a = rec._a
        if (!a) {
          if (rec.owner !== 'person' || rec._c) continue
          rec._c = true
          if (STILL_MODELS.test(rec.model) && !/^ChaiSeller/.test(rec.model)) continue
          if (/^(ChaiSeller)/.test(rec.model)) continue
          a = rec._a = baseActor(rec, 'person')
          a.range = 38
        }
        total++
        if (rec.twinOf) {
          if (a.twin !== inst) {
            a.twin = inst
            a.parkTwin = true
          }
        } else if (a.inst !== inst) {
          a.inst = inst
          a.dirty = true
        }
        if (Math.hypot(inst.x - eye.x, inst.z - eye.z) > a.range && !a.flying) continue
        if (inst.lod < 0 && !a.flying) continue
        if (!active.includes(a)) active.push(a)
      }
    }
    // an actor whose instance was released with its chunk
    for (const a of active) {
      if (a.inst && !live.has(a.inst)) a.inst = null
      if (a.twin && !live.has(a.twin)) a.twin = null
    }
    info.actors = total
    info.active = active.length
  }

  // the nearest walkers get legs that move (fewer of them on the low tier); nothing moves under reduced motion
  const puppets = reduced ? null : createPuppets(ctx)
  // a chunk may have unloaded since the last scan: an instance is only written while the scatter still holds it
  const write = (a, parked) => scatter.live.has(a.inst) && writeMatrix(a.inst, a.out.x, a.yy, a.out.z, a.out, parked)
  const park = a => write(a, true)
  const restore = a => write(a, false)

  /**
   * The car eases off for a person in its way, so nobody has to be driven through or bounced off: the closer
   * and the faster, the harder it brakes, and it lets go as soon as they have stepped aside.
   */
  let yieldAmount = 0
  /** The milliseconds the last frame's motion took besides the standing room. */
  let rest = 0
  function yieldTo(dt) {
    const v = ctx.vehicle
    let want = 0
    if (v && !v.parked && car.on) {
      const fx = Math.sin(v.heading)
      const fz = Math.cos(v.heading)
      const reach = car.bl + 1.9 + Math.max(0, v.speed) * 0.9
      for (const a of active) {
        if ((a.kind !== 'walker' && a.kind !== 'person') || !a.inst) continue
        const rx = a.out.x - car.x
        const rz = a.out.z - car.z
        const ahead = rx * fx + rz * fz
        const side = rx * fz - rz * fx
        if (ahead > 0.4 && ahead < reach && Math.abs(side) < car.bw + 0.4) want = Math.max(want, clamp(1.15 - ahead / reach, 0, 1))
      }
    }
    yieldAmount += (want - yieldAmount) * Math.min(1, dt * 12)
    if (v) v.ease = yieldAmount < 0.02 ? 0 : yieldAmount
  }

  function update(dt) {
    const t0 = performance.now()
    clock += dt
    dt = Math.min(dt, 0.1)
    ctx.renderer.camera.getWorldPosition(eye)
    const v = ctx.vehicle
    if (v && v.position) {
      car.x = v.position.x
      car.z = v.position.z
      car.vx = v.velocity ? v.velocity.x : 0
      car.vz = v.velocity ? v.velocity.z : 0
      car.sp = Math.hypot(car.vx, car.vz)
      car.hx = Math.sin(v.heading || 0)
      car.hz = Math.cos(v.heading || 0)
      car.on = true
      const hull = v.rig && v.rig.dims && v.rig.dims.body
      if (hull) {
        car.bw = hull.half.x
        car.bl = hull.half.z
        car.bc = hull.centre.z
      }
    }
    scanT += dt
    if (scanT > SCAN_EVERY) {
      scanT = 0
      scan()
    }
    // nobody inside a wall (createStanding), in what the last frame left of STAND.frame; someone it puts away
    // leaves every list at once
    const ts = performance.now()
    if (standing.tick(dt, clamp(STAND.frame - rest, STAND.least, STAND.ms))) active = active.filter(a => !a.rec.hidden)
    const stood = performance.now() - ts
    crowd.length = 0
    crowdStamp++
    if (car.on) {
      for (const a of active) {
        if ((a.kind === 'walker' || a.kind === 'person') && a.inst && Math.abs(a.out.x - car.x) < CROWD.reach && Math.abs(a.out.z - car.z) < CROWD.reach) {
          crowd.push(a)
          a.crowd = crowdStamp
        }
      }
    }
    for (const a of active) {
      // a teleport unloads chunks between scans; writing a released instance throws and would stop all motion
      if (a.inst && !scatter.live.has(a.inst)) a.inst = null
      if (a.twin && !scatter.live.has(a.twin)) a.twin = null
      if (!a.inst && !a.twin) continue
      if (a.dirty) {
        a.out.x = a.x
        a.out.z = a.z
      }
      drive(a, dt)
      a.dirty = false
      apply(a)
    }
    yieldTo(dt)
    if (puppets) puppets.update(active, eye, park, restore, scatter.live)
    guard.update(dt)
    const ms = performance.now() - t0
    rest = ms - stood
    info.ms = info.ms * 0.95 + ms * 0.05
  }

  return {
    stats: () => ({ ...info, ms: Math.round(info.ms * 1000) / 1000, guarded: guard.stats ? guard.stats() : 0, jointed: puppets ? puppets.count() : 0, standing: standing.stats() }),
    /** After physics.js steps the world (systems step in their order): the standing room's checks wait for one. */
    fixedUpdate() {
      standing.stepped()
    },
    update,
    /** Test hook: where the people near the car stand now (walkers and bystanders). */
    probe: () => active.filter(a => a.kind === 'walker' || a.kind === 'person').map(a => ({ id: a.pid ?? (a.pid = ++pidCount), x: a.out.x, z: a.out.z, k: a.kind })),
    dispose() {
      guard.dispose()
      if (puppets) puppets.dispose()
    },
  }
}
