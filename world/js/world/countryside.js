/**
 * What fills the land between and behind the towns: farms and crop fields, a few
 * village corners, roadside stops, power lines, parked cars and a skyline behind
 * the front rows. Everything goes through the scatter engine, so it adds no draw
 * calls of its own; it runs after the street buildings (10, 20, 22) and before
 * the trees (30), which then keep out of the fields and yards.
 *
 * Every spot is given as (s, side, dist): s metres along the road, side -1 left
 * or 1 right of travel, dist from the centre line to the model's near face. A
 * spot that would touch water, the road, a site, another building or uneven
 * ground is simply left out.
 */
import { getScatter, reserveSites } from './scatter.js'
import { createRng, hashSeed } from '../config.js'

const HALF_PI = Math.PI / 2
const HARD = new Set(['tree', 'tree-crown', 'plant'])
const WAREHOUSES = ['A', 'B', 'C', 'D', 'E', 'F'].map(k => 'BrickWarehouse' + k)
const TOWERS = ['A', 'B', 'C', 'D', 'E', 'F'].map(k => 'MidriseBlock' + k)
const CARS = ['Hatchback01', 'Hatchback02', 'Hatchback03', 'Hatchback04']

/** Clusters: [model, along (m), dist (m), turn (rad)] around one s on one side. */
const VILLAGE = [
  ['VillageHut', -9, 9, 0.12], ['VillageHut', 2, 15, -0.3], ['VillageHut', 12, 10, 0.25], ['Haystack', -3, 21, 0],
  ['Haystack', 7, 24, 0], ['VillageWell', -2, 8.5, 0], ['Shrine', -17, 9, 0],
  ['Charpai', -6, 7.2, 1.4], ['Tubewell', 19, 17, 0],
]
const FARM = [
  ['Farmhouse', 0, 13, 0], ['Barn', 17, 19, -0.15], ['Silo', 25, 17, 0], ['FarmWindmill', 7, 26, 0],
  ['Tractor', 9, 10, 1.1], ['HayBale', 13, 32, 0.2], ['HayBale', 17, 34, 1.3], ['HayBale', 21, 31, 0.7],
  ['RailFence', -6, 7.2, 0], ['RailFence', 0.2, 7.2, 0], ['RailFence', 6.4, 7.2, 0], ['WaterTower', -26, 28, 0],
]

export async function create(ctx) {
  const scatter = getScatter(ctx)
  await scatter.build()
  const { route, terrain } = ctx
  const excl = scatter.excl
  const placed = {}
  const near = {}
  let floor = 0 // the lowest ground under the last footprint that fitted

  /** True when a footprint stays dry, level, off the road and clear of what is already there. */
  function fits(x, z, yaw, hw, hd, gap, level) {
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    let low = Infinity
    let high = -Infinity
    const nu = Math.max(2, Math.ceil((hw * 2) / 3))
    const nv = Math.max(2, Math.ceil((hd * 2) / 3))
    for (let i = 0; i <= nu; i++) {
      for (let j = 0; j <= nv; j++) {
        const u = -hw + (2 * hw * i) / nu
        const v = -hd + (2 * hd * j) / nv
        const px = x + cos * u + sin * v
        const pz = z - sin * u + cos * v
        if (route.water(px, pz) || terrain.isWater(px, pz)) return false
        if (excl.hit(px, pz, 0.5, HARD)) return false
        route.nearest(px, pz, near)
        if (near.distance < route.widthAt(near.s ?? 0) / 2 + gap) return false
        const y = terrain.heightAt(px, pz)
        low = Math.min(low, y)
        high = Math.max(high, y)
      }
    }
    floor = low
    return high - low <= level
  }

  function put(model, s, side, dist, { turn = 0, rank = 0, gap = 1.6, level = 0.7, tint = null, solid = true, sink = 0.08 } = {}) {
    const m = scatter.model(model)
    if (!m || s < 0 || s > route.length) return null
    const hw = (m.box.max.x - m.box.min.x) / 2
    const hd = (m.box.max.z - m.box.min.z) / 2
    const pose = route.poseAt(s, side * (dist + hd))
    const yaw = pose.heading + (side < 0 ? -HALF_PI : HALF_PI) + turn
    if (!fits(pose.x, pose.z, yaw, hw, hd, gap, level)) return null
    // On a slope, sit on the lowest corner and let the hill take the rest: nothing may float.
    const y = floor
    const record = scatter.plan.add({ model, x: pose.x, y, z: pose.z, yaw, tint, rank, owner: 'country', sink })
    excl.obb(pose.x, pose.z, yaw, hw, hd, solid ? 'building' : 'field')
    placed[model] = (placed[model] || 0) + 1
    return record
  }

  /** Something strung over the road: centred on it, its 10 m stretched to clear both kerbs. */
  function over(model, s) {
    if (!scatter.model(model)) return
    const pose = route.poseAt(s, 0)
    const width = route.widthAt(s) + 2.6
    scatter.plan.add({ model, x: pose.x, y: terrain.heightAt(pose.x, pose.z), z: pose.z, yaw: pose.heading, sx: width / 10, rank: 0, owner: 'country', sink: 0.05 })
    placed[model] = (placed[model] || 0) + 1
  }

  /** High in the sky, well off the road. */
  function aloft(model, s, side, dist, height) {
    if (!scatter.model(model)) return
    const pose = route.poseAt(s, side * dist)
    scatter.plan.add({ model, x: pose.x, y: terrain.heightAt(pose.x, pose.z) + height, z: pose.z, yaw: s % 6, rank: 0, owner: 'sky', sink: 0 })
    placed[model] = (placed[model] || 0) + 1
  }

  /** A flower clump or an animal. Their files may not have arrived yet, so the footprint is given here. */
  function small(model, s, side, dist, half, { turn = 0, rank = 0, gap = 0.5, level = 0.6, scale = 1 } = {}) {
    if (s < 0 || s > route.length) return
    const pose = route.poseAt(s, side * (dist + half))
    const yaw = pose.heading + (side < 0 ? -HALF_PI : HALF_PI) + turn
    if (!fits(pose.x, pose.z, yaw, half, half, gap, level)) return
    scatter.plan.add({ model, x: pose.x, y: floor, z: pose.z, yaw, scale, rank, owner: 'country', sink: 0.04 })
    placed[model] = (placed[model] || 0) + 1
  }

  /** Flower clumps and grass along the verge, only where nothing else stands. */
  function verge(rng, from, to) {
    const kinds = ['Wildflowers01', 'Wildflowers02', 'Wildflowers03', 'Wildflowers04', 'Wildflowers05', 'Wildflowers06', 'GrassTuft02', 'GrassTuft04']
    for (let s = from; s < to; s += 2.4) {
      for (const side of [-1, 1]) {
        if (rng() < 0.3) continue
        // the same draws in the same order as before; the wild flowers are built at world size (art pass 2026-12-19)
        const kind = kinds[Math.floor(rng() * kinds.length)]
        const at = s + rng() * 1.6
        const dist = 4.2 + rng() * 3.4
        const turn = rng() * 6.28
        const rank = rng() * 0.9
        const k = rng()
        small(kind, at, side, dist, 0.45, { turn, rank, gap: 0.9, scale: /^Wildflowers/.test(kind) ? 0.9 + k * 0.4 : 1.6 + k * 1.2 })
      }
    }
  }

  function cluster(list, s, side, options) {
    for (const [model, along, dist, turn] of list) put(model, s + along, side, dist, { turn, ...options })
  }

  /** The first of these spots where the ground will hold `model`. */
  function firstFit(model, spots, side, dist, level) {
    const m = scatter.model(model)
    if (!m) return null
    const hw = (m.box.max.x - m.box.min.x) / 2
    const hd = (m.box.max.z - m.box.min.z) / 2
    return spots.find(s => {
      const pose = route.poseAt(s, side * (dist + hd))
      return fits(pose.x, pose.z, pose.heading + (side < 0 ? -HALF_PI : HALF_PI), hw, hd, 1.6, level)
    }) ?? null
  }

  /** Crop fields in bands going away from the road; neighbours tend to grow the same crop. */
  function fields(rng, from, to, crops, bands, fill) {
    for (const side of [-1, 1]) {
      bands.forEach((dist, band) => {
        let crop = crops[Math.floor(rng() * crops.length)]
        for (let s = from + 7 + band * 3; s < to - 6; s += 13.2) {
          if (rng() < 0.22) crop = crops[Math.floor(rng() * crops.length)]
          if (rng() > fill) continue
          put(crop, s, side, dist + rng() * 0.8, { solid: false, level: 0.45, sink: 0.04, rank: band * 0.12 })
        }
      })
    }
  }

  /** A second row behind the front buildings, so a town has a depth and a skyline. */
  function skyline(rng, from, to, side, models, dist, step) {
    for (let s = from; s < to; s += step) {
      put(models[Math.floor(rng() * models.length)], s, side, dist + rng() * 5, { level: 1.6, sink: 0.2, rank: 0.1 })
    }
  }

  function line(model, from, to, side, dist, step, options) {
    for (let s = from; s < to; s += step) put(model, s, side, dist, options)
  }

  /** Cars left at the kerb: along the road, a little out of square. */
  function parked(rng, from, to, step) {
    for (let s = from + rng() * 12; s < to; s += step * (0.7 + rng() * 0.6)) {
      const side = rng() < 0.5 ? -1 : 1
      const pose = route.poseAt(s, side * (route.widthAt(s) / 2 + 1.75))
      const yaw = pose.heading + (side < 0 ? Math.PI : 0) + (rng() - 0.5) * 0.08
      const model = CARS[Math.floor(rng() * CARS.length)]
      if (!scatter.model(model) || !fits(pose.x, pose.z, yaw, 0.95, 1.9, 0.6, 0.3)) continue
      scatter.plan.add({ model, x: pose.x, z: pose.z, yaw, rank: 0.1, owner: 'country', sink: 0.03 })
      excl.obb(pose.x, pose.z, yaw, 0.95, 1.9, 'building')
      placed[model] = (placed[model] || 0) + 1
    }
  }

  function generate() {
    reserveSites(ctx, scatter)
    const rng = createRng(hashSeed(ctx.config.seed, 'countryside'))
    const inCrops = ['FieldWheat', 'FieldWheat', 'FieldMustard', 'FieldGreens']
    const usCrops = ['CornField', 'CornField', 'PumpkinPatch']

    // ---- India: village corners and roadside life first, the fields take what is left
    // ---- festivals and the sky: bunting over the lanes, gateways, balloons drifting along the whole drive
    for (let s = 64; s < 300; s += 34) over('Bunting', s)
    for (let s = 338; s < 620; s += 29) over('Bunting', s)
    for (const s of [52, 318, 634, 1078, 1392]) over('MarigoldArch', s)
    const balloons = ['BalloonRed', 'BalloonBlue', 'BalloonTeal']
    for (let i = 0, s = 140; s < route.length; i++, s += 165) aloft(balloons[i % 3], s, i % 2 ? 1 : -1, 26 + (i % 4) * 9, 9 + (i % 5) * 2)

    // ---- animals about the villages, the farm and the parkway
    for (const [s, side] of [[690, 1], [862, -1], [1038, 1], [1130, -1], [1402, 1]]) {
      small('HumpedCow', s - 8, side, 4.6, 1.2, { turn: 1.6, level: 0.8 })
      small('HumpedCowLying', s + 15, side, 5.0, 1.2, { turn: 0.6, level: 0.8 })
      small('Goat', s - 3, side, 4.4, 0.6, { turn: -0.8, level: 0.8 })
      small('Goat', s + 4, side, 5.6, 0.6, { turn: 2.4, level: 0.8 })
      small('WaterBuffalo', s + 24, side, 5.4, 1.4, { turn: 1.1, level: 0.8 })
    }
    for (const [s, side, dist] of [[2903, -1, 6], [2958, -1, 8], [2996, -1, 5]]) small('Horse', s, side, dist, 1.2, { turn: 1.3, level: 1 })
    for (let s = 2860; s < 3030; s += 34) small('WhiteTailedDeer', s + 9, 1, 6 + (s % 3) * 2.5, 0.9, { turn: (s % 7) - 3, level: 1 })

    // ox carts stand along the road, so their long side follows it
    let carts = 0
    for (const [at, side] of [[668, 1], [700, -1], [792, 1], [884, -1], [965, 1], [1012, -1], [1062, 1], [1165, 1], [1420, -1]]) {
      if (carts < 3 && put('BullockCart', at, side, 4.6, { turn: HALF_PI, level: 1.0 })) carts++
    }
    cluster(VILLAGE, 690, 1)
    cluster(VILLAGE, 862, -1)
    cluster(VILLAGE, 1038, 1)
    cluster(VILLAGE, 1130, -1)
    cluster(VILLAGE, 1402, 1)
    for (const [s, side] of [[778, 1], [1000, -1], [1262, -1], [1470, 1]]) put('Dhaba', s, side, 7.5)
    for (const [s, side] of [[650, -1], [842, 1], [1090, 1], [1380, -1]]) put('BillboardIN', s, side, 8.5, { turn: side * 0.45 })
    put('BrickKiln', 820, 1, 46)
    put('BrickKiln', 1180, -1, 44)
    for (const [s, side, dist] of [[935, -1, 30], [1105, 1, 26], [150, 1, 30], [260, -1, 34], [470, 1, 26], [560, 1, 30]]) put('VillageTank', s, side, dist, { level: 1.2 })
    for (const [s, side, dist] of [[735, -1, 24], [1070, -1, 14], [1210, -1, 20]]) put('Shrine', s, side, dist)
    line('PowerPole', 636, 1525, 1, 6.4, 34, { gap: 1.4, level: 1.5, sink: 0.15 })
    for (let s = 668; s < 1500; s += 46 + rng() * 30) put('Haystack', s, rng() < 0.5 ? -1 : 1, 8 + rng() * 6)
    for (let s = 700; s < 1500; s += 90 + rng() * 40) put('Tubewell', s, rng() < 0.5 ? -1 : 1, 16 + rng() * 14)
    fields(rng, 632, 1100, inCrops, [9, 19.5, 30, 40.5], 0.82)
    fields(rng, 1100, 1345, inCrops, [9, 19.5, 30], 0.7)
    fields(rng, 1360, 1520, inCrops, [22, 33], 0.55)

    // ---- America: a skyline behind the front rows
    skyline(rng, 1850, 2005, 1, TOWERS, 30, 22)
    skyline(rng, 2020, 2200, -1, TOWERS, 24, 19)
    skyline(rng, 2020, 2200, 1, TOWERS, 24, 19)
    skyline(rng, 2270, 2450, 1, WAREHOUSES, 16, 23)
    skyline(rng, 2270, 2450, -1, WAREHOUSES, 30, 26)
    skyline(rng, 2480, 2670, -1, WAREHOUSES, 30, 30)
    skyline(rng, 2480, 2670, 1, WAREHOUSES, 30, 30)
    for (const [s, side] of [[1900, 1], [2320, -1], [2500, 1], [2620, -1], [2760, 1]]) put('WaterTower', s, side, 22, { level: 1.5 })

    // ---- America: stops, parked cars, then the farm on the hill past the campus quad
    for (const [s, side] of [[1835, 1], [2290, 1], [2580, -1], [2720, -1], [2960, 1], [3200, -1]]) put('BusStop', s, side, 6.2)
    // on the harbour lawn past Wall Street, on the outside of the bend, so the approach sees its front and sign
    put('Diner', 1923, 1, 11)
    for (const [s, side] of [[1945, 1], [2850, -1], [3005, 1]]) put('BillboardUS', s, side, 9, { turn: side * 0.45, level: 1.2 })
    parked(rng, 2262, 2450, 34)
    parked(rng, 2462, 2675, 22)
    parked(rng, 2690, 2830, 38)
    parked(rng, 2850, 3030, 55)
    // the open hilltop on the outside of the bend past the campus quad: the suburb lots hold the parkway's left side
    const farm = firstFit('Barn', [2792, 2794], -1, 19, 1.4)
    if (farm !== null) {
      cluster(FARM, farm - 17, -1, { level: 1.5 })
      // keep the yard between the farmhouse, the tractor and the barn clear of trees
      const yard = route.poseAt(farm - 8, -20)
      excl.circle(yard.x, yard.z, 8, 'field')
    }
    line('PowerPole', 2845, 3030, -1, 6.4, 34, { gap: 1.4, level: 1.5, sink: 0.15 })
    // ---- the parkway and the Mall: monuments and park life, placed before the crops take the ground
    for (const [s, side] of [[2862, 1], [3010, -1], [3105, 1], [3290, -1]]) put('Bandstand', s, side, 13, { level: 1.4, sink: 0.15 })
    for (const [s, side] of [[2940, 1], [3075, -1], [3180, 1], [3240, -1], [3375, 1]]) put('Fountain', s, side, 9, { level: 1.0 })
    for (const [s, side] of [[2990, -1], [3060, 1], [3140, -1], [3215, 1], [3330, -1], [3410, 1]]) put('Statue', s, side, 8, { level: 1.0 })
    for (const [s, side, red] of [[2318, 1, true], [3095, -1, false], [3114, -1, true], [3262, 1, false], [3280, 1, true], [3352, -1, false]]) put(red ? 'FoodTruckRed' : 'FoodTruckTeal', s, side, 6.6, { level: 1.0 })
    for (const [s, side] of [[3160, 1], [3300, 1], [3385, -1]]) put('TourBus', s, side, 6.4, { level: 1.0 })
    for (const s of [1880, 2400, 2760, 3050, 3190, 3320]) put('HotDogCart', s, s % 3 ? 1 : -1, 5.6, { level: 0.6 })
    for (let s = 3048; s < 3440; s += 24) for (const side of [-1, 1]) put('FlagPole', s, side, 6.4, { level: 1.2, gap: 1.4 })
    for (let s = 3062; s < 3420; s += 30) for (const side of [-1, 1]) put('FlowerBed', s, side, 6, { level: 0.4, gap: 1.4 })
    for (let s = 2852; s < 3430; s += 34 + rng() * 26) put('PicnicTable', s, rng() < 0.5 ? -1 : 1, 10 + rng() * 9, { turn: rng() * 3.14, level: 0.5 })
    fields(rng, 2845, 3036, usCrops, [9, 19.5, 30], 0.75)
    // last of all, so nothing is pushed out of place by a flower
    verge(rng, 634, 1096)
    verge(rng, 1100, 1346)
    verge(rng, 1362, 1510)
    verge(rng, 2846, 3040)
  }
  scatter.plan.generator(24, generate)

  return {
    stats: () => ({ placed: { ...placed }, total: Object.values(placed).reduce((a, b) => a + b, 0) }),
    dispose() {},
  }
}
