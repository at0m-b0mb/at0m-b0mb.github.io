/**
 * Vegetation: the trees, shrubs, grass, crops-in-flower, reeds and rocks
 * along the road, scattered by rule from the seed (plan 3.3).
 *
 * Species weights follow the blend: every candidate spot asks
 * route.vegBands(sEff) (sEff bends the boundary with noise, so the change
 * from India to the USA is a gradient, never a wall) and draws a band
 * (india, coast, usa), then a species of that band for the district.
 * Habitat masks: no trees on the carriageway or its footpaths, on a site or a
 * building (the exclusion grid of scatter.js), in water or on its bank, on a
 * crop field, on the view corridors kept open for the monuments.
 *
 * Models are the nature pack's (BroadleafTree01-06, PineTree01-04, Bush,
 * FloweringShrub, GrassTuft, MeadowPatch, Wildflowers, Reeds, Boulder,
 * RockOutcrop) and the india / usa packs' own trees (AshokaTree, BanyanTree,
 * StreetOak) and the nature-2 pack's species (Neem, Peepal, Gulmohar,
 * StreetMaple, CoconutPalm, Casuarina, and the broadleaf trees). Species that
 * have no model yet are stood in for and recorded in STAND_INS below.
 *
 * Api: exclude(x, z, radius) (before the first chunk loads), rebuild(), stats().
 */
import { getScatter, reserveSites } from './scatter.js'
import { createRng, hashSeed } from '../config.js'

const TAU = Math.PI * 2

/** species -> { models, scale: [min, max], r: crown radius at scale 1, tint: base colour multiplier, jitter } */
export const SPECIES = {
  // art pass 2026-12-19: the Indian species have models of their own (pack nature-2); crown radii measured from the models
  neem: { models: ['Neem'], scale: [0.95, 1.3], r: 3.2, tint: [1, 1, 1], jitter: 0.08 },
  peepal: { models: ['Peepal'], scale: [0.95, 1.25], r: 5, tint: [1, 1, 1], jitter: 0.06 },
  gulmohar: { models: ['Gulmohar'], scale: [0.85, 1.1], r: 5.3, tint: [1, 1, 1], jitter: 0.05 },
  ashoka: { models: ['AshokaTree'], scale: [0.9, 1.35], r: 1.4, tint: [1, 1, 1], jitter: 0.08 },
  banyan: { models: ['BanyanTree'], scale: [0.95, 1.2], r: 7, tint: [1, 1, 1], jitter: 0.05 },
  casuarina: { models: ['Casuarina'], scale: [0.85, 1.15], r: 2.3, tint: [1, 1, 1], jitter: 0.06 },
  coconutPalm: { models: ['CoconutPalm'], scale: [0.85, 1.2], r: 3, tint: [1, 1, 1], jitter: 0.06 },
  oak: { models: ['StreetOak'], scale: [0.95, 1.3], r: 4, tint: [1, 1, 1], jitter: 0.1 },
  maple: { models: ['StreetMaple', 'StreetMaple', 'BroadleafTree04', 'BroadleafTree06'], scale: [0.9, 1.2], r: 3.8, tint: [1, 1, 1], jitter: 0.1 },
  elm: { models: ['BroadleafTree05', 'BroadleafTree02', 'BroadleafTree05'], scale: [1.1, 1.4], r: 3.4, tint: [1.12, 1.02, 0.7], jitter: 0.06 },
  pine: { models: ['PineTree01', 'PineTree04', 'PineTree02', 'PineTree03'], scale: [0.9, 1.3], r: 3, tint: [1, 1, 1], jitter: 0.08 },
}

/** Where a real model is still missing (for the art directors). */
export const STAND_INS = {
  cypress: 'AshokaTree; a cypress for the Taj garden (Cypress01 exists only in the unloaded anchors reference pack)',
  cherryTree: 'none: elm (tinted broadleaf) on the Mall', boxwood: 'Bush01-03',
}

/** Per district: trees per 100 m of road (both sides), the offset window beyond the footpath, and the species mixes. */
const ZONES = [
  { id: 'delhi', from: 22, to: 310, d: 9, near: 12, far: 55, india: { ashoka: 0.45, neem: 0.4, peepal: 0.15 } },
  { id: 'market', from: 310, to: 631, d: 7, near: 8, far: 60, india: { neem: 0.4, peepal: 0.2, ashoka: 0.4 }, skipLeft: [395, 605] },
  { id: 'countryside', from: 631, to: 1076, d: 14, near: 4.5, far: 62, india: { neem: 0.34, peepal: 0.2, gulmohar: 0.12, ashoka: 0.3, banyan: 0.04 }, clump: 0.5 },
  { id: 'river', from: 1076, to: 1352, d: 16, near: 4.5, far: 55, india: { neem: 0.6, ashoka: 0.25, peepal: 0.15 }, clump: 0.4 },
  { id: 'coast', from: 1352, to: 1530, d: 12, near: 5, far: 50, india: { neem: 0.3, peepal: 0.1 } },
  { id: 'newyork', from: 1790, to: 2013, d: 4, near: 12, far: 40, usa: { maple: 0.6, oak: 0.4 } },
  { id: 'timessquare', from: 2013, to: 2207, d: 2, near: 24, far: 50, usa: { maple: 0.7, oak: 0.3 } },
  { id: 'harbour', from: 2248, to: 2450, d: 4, near: 14, far: 50, usa: { maple: 0.5, oak: 0.5 } },
  { id: 'rowhouses', from: 2450, to: 2680, d: 6, near: 17, far: 60, usa: { oak: 0.55, maple: 0.45 } },
  { id: 'campus', from: 2680, to: 2834, d: 18, near: 7, far: 60, usa: { oak: 0.6, maple: 0.4 } },
  { id: 'parkway', from: 2834, to: 3038, d: 16, near: 5, far: 60, usa: { oak: 0.35, maple: 0.3, pine: 0.35 }, clump: 0.5 },
  { id: 'mall', from: 3038, to: 3456, d: 8, near: 22, far: 75, usa: { elm: 0.5, maple: 0.3, oak: 0.2 } },
]
const COAST_MIX = { coconutPalm: 0.45, casuarina: 0.35, neem: 0.2 }

/** View corridors kept free of trees: [from s, to s, side], the Taj across the river and the Capitol down the Mall. */
const VIEW_GAPS = [[1095, 1300, 1]]

export async function create(ctx) {
  const scatter = getScatter(ctx)
  await scatter.build()
  const { route, terrain, layout } = ctx
  const seed = ctx.config.seed
  const excl = scatter.excl
  const info = { trees: {}, cover: {}, species: {} }
  const extraExclusions = []

  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  const choose = (rng, mix) => {
    let total = 0
    for (const k in mix) total += mix[k]
    let r = rng() * total
    for (const k in mix) if ((r -= mix[k]) <= 0) return k
    return Object.keys(mix)[0]
  }
  const pick = (rng, list) => list[Math.floor(rng() * list.length)]
  const half = s => route.widthAt(s) / 2 + 2.5

  /** Pours a tree into the plan; returns false when the spot is taken. */
  function tree(rng, species, x, z, { rank = rng() * 0.6, scale = null, space = 1, collide = true, force = false } = {}) {
    const sp = SPECIES[species]
    const sc = scale ?? sp.scale[0] + rng() * (sp.scale[1] - sp.scale[0])
    const r = sp.r * sc
    if (!force && (excl.hit(x, z, r * 0.45 * space, new Set(['tree-crown'])) || excl.hit(x, z, 1.2, new Set(['tree', 'tree-crown'])))) return false
    const wet = terrain.ground && terrain.ground.waterAt(x, z)
    if (wet && wet.record && wet.sd < 3.5) return false
    const v = 1 + (rng() - 0.5) * 2 * sp.jitter
    const tint = [sp.tint[0] * v * (1 + (rng() - 0.5) * 0.06), sp.tint[1] * v, sp.tint[2] * v * (1 + (rng() - 0.5) * 0.06)]
    const hasTint = sp.tint[0] !== 1 || sp.tint[1] !== 1 || sp.tint[2] !== 1 || sp.jitter > 0
    scatter.plan.add({ model: pick(rng, sp.models), x, z, yaw: rng() * TAU, scale: sc, tint: hasTint ? tint : null, rank, owner: 'tree', collide, sink: 0.1 })
    excl.circle(x, z, Math.min(r * 0.25, 1.2), 'tree')
    excl.circle(x, z, r * 0.5, 'tree-crown')
    info.species[species] = (info.species[species] || 0) + 1
    return true
  }

  /** Random trees along the road by district. */
  function scatterTrees({ salt = '', k = 1, bonus = false } = {}) {
    for (const zone of ZONES) {
      const rng = createRng(hashSeed(seed, 'trees:' + salt + zone.id))
      let count = 0
      for (let s = zone.from; s < zone.to; s += 2) {
        for (const side of [-1, 1]) {
          if (VIEW_GAPS.some(([a, b, sd]) => sd === side && s > a && s < b)) continue
          if (zone.skipLeft && side < 0 && s > zone.skipLeft[0] && s < zone.skipLeft[1]) continue
          // trees per 2 m of road on this side
          let chance = (zone.d / 100 / 2) * 2 * k
          if (zone.clump && rng() < 0.012) chance *= 6 // a grove starts here
          if (rng() > chance) continue
          const off = Math.max(zone.near, half(s) + 2) + rng() * (zone.far - zone.near)
          const pose = route.poseAt(s + (rng() - 0.5) * 2, side * off)
          if (market2(zone, side, off)) continue
          const sEff = route.sEff(pose.x, pose.z)
          const bands = route.vegBands(sEff)
          const sum = bands.india + bands.coast + bands.usa || 1
          let r = rng() * sum
          let mix
          if ((r -= bands.india) <= 0) mix = zone.india || { neem: 0.5, ashoka: 0.5 }
          else if ((r -= bands.coast) <= 0) mix = COAST_MIX
          else mix = zone.usa || { oak: 0.5, maple: 0.5 }
          const species = choose(rng, mix)
          // crop fields are kept clear except at their edges
          if (terrain.biomeAt(pose.x, pose.z).kind === 'field' && rng() < 0.85) continue
          if (tree(rng, species, pose.x, pose.z, bonus ? { rank: 1.05 + rng() * 0.65 } : {})) count++
        }
      }
      info.trees[salt + zone.id] = count
    }
  }
  const market2 = (zone, side, off) => zone.id === 'market' && side > 0 && off < 14 // the shop-houses own that strip

  /** Rows of street trees: [from, to, side, offset, spacing, species mix, scale]. */
  const AVENUES = [
    { id: 'rows-left', from: 2462, to: 2672, sides: [-1, 1], off: 4.85, step: 15.5, mix: { oak: 0.6, maple: 0.4 }, scale: [0.55, 0.7], rank: 0 },
    { id: 'newyork-planters', from: 1850, to: 2000, sides: [1], off: 5.4, step: 20, mix: { maple: 1 }, scale: [0.5, 0.62], rank: 0 },
    { id: 'harbour-street', from: 2300, to: 2445, sides: [1], off: 5.5, step: 24, mix: { maple: 0.6, oak: 0.4 }, scale: [0.6, 0.75], rank: 0 },
    { id: 'campus-drive', from: 2690, to: 2828, sides: [-1, 1], off: 7.5, step: 13, mix: { oak: 0.7, maple: 0.3 }, scale: [1, 1.3], rank: 0 },
    { id: 'mall-inner', from: 3045, to: 3410, sides: [-1, 1], off: 9.5, step: 14, mix: { elm: 1 }, scale: [1.05, 1.35], rank: 0 },
    { id: 'mall-outer', from: 3045, to: 3410, sides: [-1, 1], off: 17, step: 14, mix: { elm: 0.8, maple: 0.2 }, scale: [1.05, 1.35], rank: 0.25, phase: 7 },
    { id: 'parkway-rows', from: 2845, to: 3030, sides: [-1, 1], off: 8, step: 17, mix: { oak: 0.4, maple: 0.4, pine: 0.2 }, scale: [1, 1.25], rank: 0.1 },
    { id: 'delhi-ashoka', from: 640, to: 700, sides: [-1, 1], off: 6.2, step: 14, mix: { ashoka: 1 }, scale: [1, 1.3], rank: 0.1 },
    { id: 'highway-ashoka', from: 700, to: 1075, sides: [-1, 1], off: 5.6, step: 21, mix: { ashoka: 0.55, neem: 0.3, peepal: 0.15 }, scale: [1, 1.3], rank: 0.15, jitter: 5 },
    { id: 'river-neem', from: 1076, to: 1350, sides: [-1], off: 6.6, step: 17, mix: { neem: 0.8, ashoka: 0.2 }, scale: [1, 1.3], rank: 0.1, jitter: 3 },
  ]

  function avenues() {
    for (const row of AVENUES) {
      const rng = createRng(hashSeed(seed, 'avenue:' + row.id))
      let n = 0
      for (const side of row.sides) {
        for (let s = row.from + (row.phase || 0) * (side < 0 ? 0 : 1); s < row.to; s += row.step) {
          const j = row.jitter || 0
          const pose = route.poseAt(s + (rng() - 0.5) * j, side * (row.off + (rng() - 0.5) * (j ? 1.5 : 0.4)))
          if (VIEW_GAPS.some(([a, b, sd]) => sd === side && s > a && s < b)) continue
          if (excl.hit(pose.x, pose.z, 0.9, new Set(['tree', 'tree-crown', 'plant']))) continue
          const species = choose(rng, row.mix)
          const sp = SPECIES[species]
          const scale = row.scale[0] + rng() * (row.scale[1] - row.scale[0])
          if (tree(rng, species, pose.x, pose.z, { rank: row.rank, scale, force: true })) n++
        }
      }
      info.trees[row.id] = n
    }
  }

  /** Hand-placed trees: the banyan at the village pond, the peepal and the banyan of the chai corner. */
  function landmarkTrees() {
    const rng = createRng(hashSeed(seed, 'trees:marks'))
    const pond = layout.water.find(w => w.id === 'pond')
    if (pond) {
      const xs = pond.polygon.map(p => p[0])
      const zs = pond.polygon.map(p => p[1])
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2
      const cz = (Math.min(...zs) + Math.max(...zs)) / 2
      tree(rng, 'banyan', cx - 4, cz - 19, { rank: 0, scale: 1.1, force: true })
      tree(rng, 'neem', cx + 18, cz - 12, { rank: 0, force: true })
      tree(rng, 'peepal', cx - 22, cz + 6, { rank: 0, force: true })
    }
    // The Qutub Minar's court (plan 2.4a): three neems on the court's rim and a loose garden ring beyond it.
    const qutub = layout.sites.find(site => site.id === 'qutub')
    if (qutub) {
      for (let i = 0; i < 3; i++) {
        const a = 0.6 + (i * TAU) / 3
        tree(rng, 'neem', qutub.x + Math.cos(a) * 21, qutub.z + Math.sin(a) * 21, { rank: 0, scale: 1.2, force: true })
      }
      for (let i = 0; i < 14; i++) {
        const a = (i * TAU) / 14 + rng() * 0.3
        const r = 32 + rng() * 14
        tree(rng, i % 3 ? 'neem' : 'ashoka', qutub.x + Math.cos(a) * r, qutub.z + Math.sin(a) * r, { rank: 0.2 })
      }
    }
    const chai = layout.sites.find(site => site.id === 'chai')
    if (chai) {
      tree(rng, 'banyan', chai.x - 14, chai.z - 16, { rank: 0, scale: 1.0, force: true })
      tree(rng, 'peepal', chai.x + 12, chai.z - 15, { rank: 0, force: true })
    }
  }

  /**
   * The middle ground (art pass 2026-12-13, owner's note 5: "nothing beyond the
   * first row"): loose groves of three to six trees from just past each
   * district's tree window out to about 150 m, so the land between the road
   * and the haze has shape. Groves per 100 m of road per side, by district.
   */
  const GROVES = { delhi: 1.2, market: 1.2, countryside: 2.4, river: 1.6, coast: 1.2, newyork: 0.6, harbour: 0.6, rowhouses: 1.2, campus: 1.6, parkway: 2.4, mall: 1.6 }
  function farGroves({ salt = '', k = 1, bonus = false } = {}) {
    for (const zone of ZONES) {
      const rate = GROVES[zone.id] * k
      if (!rate) continue
      const rng = createRng(hashSeed(seed, 'groves:' + salt + zone.id))
      let count = 0
      for (let s = zone.from; s < zone.to; s += 10) {
        for (const side of [-1, 1]) {
          if (rng() > rate / 10) continue
          if (VIEW_GAPS.some(([a, b, sd]) => sd === side && s > a && s < b)) continue
          const off = zone.far + 8 + rng() * 85
          const centre = route.poseAt(s, side * off)
          const bands = route.vegBands(route.sEff(centre.x, centre.z))
          const mix = bands.india >= bands.usa && bands.india >= bands.coast ? zone.india || { neem: 1 } : bands.coast > bands.usa ? COAST_MIX : zone.usa || { oak: 0.5, maple: 0.5 }
          const n = 3 + Math.floor(rng() * 4)
          for (let i = 0; i < n; i++) {
            const a = rng() * TAU
            const r = 3 + rng() * 10
            const x = centre.x + Math.cos(a) * r
            const z = centre.z + Math.sin(a) * r
            if (terrain.isWater(x, z) || terrain.biomeAt(x, z).kind === 'field') continue
            if (excl.hit(x, z, 4, new Set(['tree', 'tree-crown']))) continue
            if (tree(rng, choose(rng, mix), x, z, { rank: bonus ? 1.05 + rng() * 0.65 : 0.55 + rng() * 0.4 })) count++
          }
        }
      }
      info.trees['groves-' + salt + zone.id] = count
    }
  }

  /**
   * The monuments' grounds (owner's note, 2026-12-13: the Qutub, the Taj and the
   * Capitol stood on bare earth). Lawn cover, flowers and shrubs round each one;
   * low cover only on the Taj's near bank, where the view from the road is taken;
   * flower beds round the Capitol's plaza; trees round the Taj and the Capitol
   * (the Qutub has its garden ring above), never between the monument and the
   * road. The monuments' own pieces, the roads and the water stay clear.
   */
  const GROUNDS = [
    { id: 'qutub', inner: 27, outer: 64, per: 14 },
    { id: 'taj', inner: 40, outer: 90, per: 16, trees: 16, mix: { ashoka: 0.7, neem: 0.3 } },
    { id: 'capitol', inner: 50, outer: 112, per: 18, trees: 20, mix: { elm: 0.6, oak: 0.4 }, usa: true, keepClear: [1400, 290, 27] },
  ]
  const TAJ_BANK = { from: 1140, to: 1295, side: 1, across: 5 }
  const PLAZA_BEDS = { x: 1400, z: 290, r0: 26.5, r1: 31, per: 3 }
  function monumentGrounds(part) {
    const ignore = new Set(['tree', 'tree-crown', 'plant']) // benches, lamps and the like keep their spot
    // the ground's own paved kinds (the gravel forecourt and walks of the Capitol's plaza) grow nothing (F068)
    const paved = (x, z) => NO_COVER.has(terrain.biomeAt(x, z).kind)
    const offRoad = (x, z, pad) => {
      const near = route.nearest(x, z, {})
      if (near.distance < half(near.s) + pad) return false
      const spur = terrain.ground && terrain.ground.spurAt ? terrain.ground.spurAt(x, z) : null
      if (spur && spur.line && spur.d < spur.half + pad + 0.5) return false
      const wet = terrain.ground && terrain.ground.waterAt(x, z)
      return !(wet && wet.record && wet.sd < 2)
    }
    const apart = (a, b) => {
      const d = Math.abs(a - b) % TAU
      return d > Math.PI ? TAU - d : d
    }
    const cover = (rng, x, z, usa, near, low = false) => {
      const roll = rng()
      const v = 0.92 + rng() * 0.16
      let model, scale, rank
      if (roll < 0.45) [model, scale, rank] = [pick(rng, usa ? ['MeadowPatch03', 'MeadowPatch04'] : ['MeadowPatch01', 'MeadowPatch02', 'MeadowPatch04']), 0.9 + rng() * 0.4, rng() * 0.85]
      else if (roll < 0.75) [model, scale, rank] = [pick(rng, GREEN_TUFTS), 2.4 + rng() * 1.8, rng() * 0.9]
      else if (roll < 0.9 || low) [model, scale, rank] = [pick(rng, usa ? ['Wildflowers05', 'Wildflowers06'] : ['Wildflowers01', 'Wildflowers02', 'Wildflowers03', 'Wildflowers04']), 0.9 + rng() * 0.4, 0.15 + rng() * 0.7]
      else if (roll < 0.98 || usa) [model, scale, rank] = [pick(rng, usa ? ['Bush01', 'Bush03', 'Bush04', 'FloweringShrub04'] : ['FloweringShrub01', 'FloweringShrub02', 'FloweringShrub03', 'Bush02']), (near ? 0.9 : 0.8) + rng() * 0.6, 0.1 + rng() * 0.6]
      else [model, scale, rank] = [pick(rng, ['Boulder01', 'Boulder02', 'Boulder03', 'Pebbles01', 'Pebbles02']), 0.7 + rng() * 0.8, 0.2 + rng() * 0.6]
      scatter.plan.add({ model, x, z, yaw: rng() * TAU, scale, rank, tint: [v, v * (0.97 + rng() * 0.06), v], owner: 'cover', collide: false, sink: 0.03 })
    }
    const counts = info.grounds || (info.grounds = {})
    for (const g of GROUNDS) {
      const site = layout.sites.find(entry => entry.id === g.id)
      if (!site) continue
      const rng = createRng(hashSeed(seed, `grounds:${part}:${g.id}`))
      const road = route.nearest(site.x, site.z, {})
      const toRoad = Math.atan2(road.z - site.z, road.x - site.x)
      const sample = () => {
        const r = Math.sqrt(g.inner * g.inner + rng() * (g.outer * g.outer - g.inner * g.inner))
        const a = rng() * TAU
        return { r, a, x: site.x + Math.cos(a) * r, z: site.z + Math.sin(a) * r }
      }
      const kept = p => !g.keepClear || Math.hypot(p.x - g.keepClear[0], p.z - g.keepClear[1]) > g.keepClear[2]
      let placed = 0
      if (part === 'trees') {
        for (let k = 0; k < (g.trees || 0) * 5 && placed < g.trees; k++) {
          const p = sample()
          if (p.r < g.inner + 6 || apart(p.a, toRoad) < 0.8 || !kept(p)) continue // the view from the road stays open
          if (!offRoad(p.x, p.z, 4)) continue
          if (tree(rng, choose(rng, g.mix), p.x, p.z, { rank: 0.1 + rng() * 0.5 })) placed++
        }
        counts[`${g.id}-trees`] = placed
        continue
      }
      const n = Math.round((Math.PI * (g.outer * g.outer - g.inner * g.inner)) / g.per)
      for (let i = 0; i < n; i++) {
        const p = sample()
        if (!kept(p) || !offRoad(p.x, p.z, 0.5) || excl.hit(p.x, p.z, 0.8, ignore) || paved(p.x, p.z)) continue
        cover(rng, p.x, p.z, g.usa, p.r < g.inner + 8)
        placed++
      }
      counts[`${g.id}-cover`] = placed
    }
    if (part !== 'cover') return
    // the Taj's near bank: low cover only, so the river face stays in view
    {
      const rng = createRng(hashSeed(seed, 'grounds:taj-bank'))
      const b = TAJ_BANK
      let placed = 0
      for (let s = b.from; s < b.to; s += 1.6) {
        for (let k = 0; k < b.across; k++) {
          const off = half(s) + 1 + Math.pow(rng(), 1.4) * 40
          const pose = route.poseAt(s + (rng() - 0.5) * 1.6, b.side * off)
          if (!offRoad(pose.x, pose.z, 0.8) || excl.hit(pose.x, pose.z, 0.8, ignore) || paved(pose.x, pose.z)) continue
          cover(rng, pose.x, pose.z, false, false, true)
          placed++
        }
      }
      counts['taj-bank'] = placed
    }
    // flower beds and box hedging round the Capitol's plaza
    {
      const rng = createRng(hashSeed(seed, 'grounds:plaza'))
      const pb = PLAZA_BEDS
      const n = Math.round((Math.PI * (pb.r1 * pb.r1 - pb.r0 * pb.r0)) / pb.per)
      let placed = 0
      for (let i = 0; i < n; i++) {
        const r = Math.sqrt(pb.r0 * pb.r0 + rng() * (pb.r1 * pb.r1 - pb.r0 * pb.r0))
        const a = rng() * TAU
        const x = pb.x + Math.cos(a) * r
        const z = pb.z + Math.sin(a) * r
        // the beds keep to the lawn: where the ring crosses the forecourt's gravel, that stretch stays clear (F068)
        if (!offRoad(x, z, 0.6) || excl.hit(x, z, 0.6, ignore) || paved(x, z)) continue
        const roll = rng()
        const model = roll < 0.55 ? pick(rng, ['Wildflowers05', 'Wildflowers06']) : roll < 0.8 ? 'FloweringShrub04' : pick(rng, ['Bush01', 'Bush03'])
        scatter.plan.add({ model, x, z, yaw: rng() * TAU, scale: 1 + rng() * 0.5, rank: rng() * 0.6, tint: null, owner: 'cover', collide: false, sink: 0.03 })
        placed++
      }
      counts['capitol-beds'] = placed
    }
  }

  function trees() {
    reserveSites(ctx, scatter)
    for (const [x, z, r] of extraExclusions) excl.circle(x, z, r, 'api')
    avenues()
    landmarkTrees()
    monumentGrounds('trees')
    scatterTrees()
    farGroves()
  }
  scatter.plan.generator(30, trees)

  const DRY_TUFTS = ['GrassTuft04', 'GrassTuft05', 'GrassTuft06']
  const GREEN_TUFTS = ['GrassTuft01', 'GrassTuft02', 'GrassTuft03']
  const NO_COVER = new Set(['water', 'sidewalk', 'brick', 'cobble', 'gravel', 'paving', 'court', 'sand'])
  /** Cover keeps this far outside a prop's exclusion circle (a hand pump's is 1 m: 1.2 m from its axis). */
  const PROP_CLEAR = 0.2

  /** Rocks, reeds, tufts, meadow patches and wild flowers, by ground kind and district. */
  function groundCover() {
    const rng = createRng(hashSeed(seed, 'cover'))
    const add = (model, x, z, scale, rank, tint = null, yaw = rng() * TAU) => {
      scatter.plan.add({ model, x, z, yaw, scale, rank, tint, owner: 'cover', collide: false, sink: 0.03 })
    }
    const v = () => {
      const k = 0.9 + rng() * 0.2
      return [k, k * (0.97 + rng() * 0.06), k]
    }
    const counts = { tuft: 0, meadow: 0, flowers: 0, reeds: 0, rocks: 0, shrubs: 0 }
    const free = (x, z, r) => !excl.hit(x, z, r, new Set(['tree-crown', 'plant']))
    for (let s = 6; s < route.length - 4; s += 3.2) {
      const zone = ZONES.find(zn => s >= zn.from && s < zn.to)
      const seg = layout.segments[route.segmentIndexAt(s)].id
      for (const side of [-1, 1]) {
        const base = half(s) + 0.5
        const reach = seg === 'countryside' || seg === 'river' || seg === 'parkway' || seg === 'mall' || seg === 'campus' ? 70 : seg === 'delhi' || seg === 'market' || seg === 'rowhouses' ? 14 : 30
        if (seg === 'crossing' || seg === 'cut' || seg === 'timessquare') continue
        const n = reach > 30 ? 3 : 2
        for (let k = 0; k < n; k++) {
          // squared falloff: dense near the verge, thin far away
          const off = base + Math.pow(rng(), 2.2) * (reach - base)
          const pose = route.poseAt(s + (rng() - 0.5) * 3, side * off)
          const sEff = route.sEff(pose.x, pose.z)
          const w = terrain.biomeAt(pose.x, pose.z)
          const kind = w.kind
          if (NO_COVER.has(kind)) continue
          if (excl.hit(pose.x, pose.z, 0.8, new Set(['tree', 'tree-crown', 'plant', 'prop']))) continue
          // and 1.2 m clear of a prop (a hand pump's slab grew a tuft, F068): its 1 m circle plus 0.2 m
          if (excl.hit(pose.x, pose.z, PROP_CLEAR, new Set(['tree', 'tree-crown', 'plant']))) continue
          const bands = route.vegBands(sEff)
          const usa = bands.usa > rng() * (bands.usa + bands.india + bands.coast + 1e-6)
          const roll = rng()
          if (kind === 'field') {
            if (roll < 0.34) { add(pick(rng, ['MeadowPatch01', 'MeadowPatch02']), pose.x, pose.z, 0.9 + rng() * 0.4, 0.2 + rng() * 0.6, v()); counts.meadow++ }
            else if (roll < 0.52) { add(pick(rng, ['Wildflowers01', 'Wildflowers02', 'Wildflowers03', 'Wildflowers04']), pose.x, pose.z, 0.9 + rng() * 0.4, 0.3 + rng() * 0.6, v()); counts.flowers++ }
            else if (roll < 0.62) { add(pick(rng, DRY_TUFTS), pose.x, pose.z, 2.4 + rng() * 1.6, 0.4 + rng() * 0.6, v()); counts.tuft++ }
          } else if (roll < 0.62) {
            const model = usa ? pick(rng, GREEN_TUFTS) : pick(rng, DRY_TUFTS)
            add(model, pose.x, pose.z, 2.4 + rng() * 2, rng() * 0.9, v())
            counts.tuft++
          } else if (roll < 0.7 && (kind === 'lawn' || kind === 'bank' || kind === 'dust')) {
            add(pick(rng, usa ? ['MeadowPatch03', 'MeadowPatch04', 'Wildflowers05', 'Wildflowers06'] : ['MeadowPatch01', 'Wildflowers01', 'MeadowPatch02']), pose.x, pose.z, 0.9 + rng() * 0.4, 0.2 + rng() * 0.7, v())
            counts.meadow++
          } else if (roll < 0.74 && off > base + 3) {
            add(pick(rng, ['Boulder01', 'Boulder02', 'Boulder03', 'Boulder04', 'Boulder05', 'Pebbles01', 'Pebbles02']), pose.x, pose.z, 0.8 + rng() * 1.1, 0.2 + rng() * 0.7, v())
            counts.rocks++
          } else if (roll < 0.8 && off > base + 2 && seg !== 'delhi' && seg !== 'market') {
            const shrubs = usa ? ['Bush01', 'Bush03', 'Bush04', 'FloweringShrub04'] : ['FloweringShrub01', 'FloweringShrub02', 'FloweringShrub03', 'Bush02']
            add(pick(rng, shrubs), pose.x, pose.z, 0.9 + rng() * 0.8, 0.1 + rng() * 0.7, v())
            counts.shrubs++
          }
        }
      }
    }
    // crop fields in flower: a grid over the field ground of the countryside
    for (let s = 640; s < 1078; s += 4.2) {
      for (const side of [-1, 1]) {
        for (let off = half(s) + 9; off < 80; off += 5.5) {
          const pose = route.poseAt(s + rng() * 4, side * (off + rng() * 4))
          if (terrain.biomeAt(pose.x, pose.z).kind !== 'field') continue
          if (excl.hit(pose.x, pose.z, 1, new Set(['tree-crown', 'plant']))) continue
          const roll = rng()
          if (roll < 0.5) { add(pick(rng, ['MeadowPatch01', 'MeadowPatch02', 'MeadowPatch04']), pose.x, pose.z, 0.9 + rng() * 0.4, 0.25 + rng() * 0.75, v()); counts.meadow++ }
          else if (roll < 0.8) { add(pick(rng, ['Wildflowers01', 'Wildflowers02', 'Wildflowers03', 'Wildflowers04']), pose.x, pose.z, 0.9 + rng() * 0.4, 0.25 + rng() * 0.75, v()); counts.flowers++ }
        }
      }
    }
    monumentGrounds('cover')
    // reeds along every bank: sample the water polygons' edges
    for (const pool of terrain.ground.pools) {
      const record = pool.record
      if (record.kind === 'sea' && record.id === 'sea') continue
      const poly = record.polygon
      for (let i = 0; i < poly.length; i++) {
        const [ax, az] = poly[i]
        const [bx, bz] = poly[(i + 1) % poly.length]
        const len = Math.hypot(bx - ax, bz - az)
        const steps = Math.floor(len / (record.kind === 'pond' ? 2.4 : 4.5))
        for (let k = 0; k < steps; k++) {
          const f = (k + rng()) / steps
          const x = ax + (bx - ax) * f + (rng() - 0.5) * 3
          const z = az + (bz - az) * f + (rng() - 0.5) * 3
          if (route.nearest(x, z, {}).distance > 120) continue
          const wet = terrain.ground.waterAt(x, z)
          if (!wet.record || wet.sd < -1.5 || wet.sd > 3) continue
          if (rng() < 0.35) continue
          // never on a pier, a site, the road or its footpath (they once grew through the harbour pier)
          const nearRoad = route.nearest(x, z, {})
          if (nearRoad.distance < half(nearRoad.s) || excl.hit(x, z, 0.9, new Set(['tree', 'tree-crown', 'plant']))) continue
          add(pick(rng, ['Reeds01', 'Reeds02', 'Reeds03']), x, z, 0.9 + rng() * 0.7, rng() * 0.8)
          counts.reeds++
        }
      }
    }
    // the coast: rock outcrops and hauled-up boats on the sand
    const coastRng = createRng(hashSeed(seed, 'coast'))
    for (let s = 1352; s < 1530; s += 9) {
      for (const side of [-1, 1]) {
        if (coastRng() < 0.45) continue
        const pose = route.poseAt(s + coastRng() * 8, side * (half(s) + 3 + coastRng() * 22))
        if (terrain.ground.waterAt(pose.x, pose.z).sd < 1.5) continue
        if (excl.hit(pose.x, pose.z, 3, new Set(['tree-crown']))) continue
        add(pick(coastRng, ['RockOutcrop01', 'RockOutcrop02', 'RockOutcrop03', 'Boulder05', 'Boulder06']), pose.x, pose.z, 0.9 + coastRng() * 1.2, coastRng() * 0.5)
        counts.rocks++
      }
    }
    info.cover = counts
  }
  scatter.plan.generator(40, groundCover)

  /**
   * Fullness (owner's note, 2026-12-15: "fill the environment"): more trees, groves, shrubs, flowers and tufts
   * on top of everything above. Every record here has a rank above 1, so only the highest tier (scatterDensity
   * 1.7, config.js) draws them: the medium and phone tiers see exactly the world they saw before.
   */
  function fullness() {
    scatterTrees({ salt: 'more:', k: 0.9, bonus: true })
    farGroves({ salt: 'more:', k: 1.2, bonus: true })
    const rng = createRng(hashSeed(seed, 'fullness'))
    const free = (x, z, r) => !excl.hit(x, z, r, new Set(['tree', 'tree-crown', 'plant', 'prop'])) && !excl.hit(x, z, PROP_CLEAR, new Set(['tree', 'tree-crown', 'plant']))
    let n = 0
    for (let s = 6; s < route.length - 4; s += 2.6) {
      const seg = layout.segments[route.segmentIndexAt(s)].id
      if (seg === 'crossing' || seg === 'cut' || seg === 'timessquare') continue
      const open = seg === 'countryside' || seg === 'river' || seg === 'parkway' || seg === 'mall' || seg === 'campus'
      const reach = open ? 80 : seg === 'delhi' || seg === 'market' || seg === 'rowhouses' ? 14 : 34
      for (const side of [-1, 1]) {
        const base = half(s) + 0.6
        for (let j = 0; j < (open ? 3 : 2); j++) {
          const off = base + Math.pow(rng(), 1.8) * (reach - base)
          const pose = route.poseAt(s + (rng() - 0.5) * 2.6, side * off)
          const kind = terrain.biomeAt(pose.x, pose.z).kind
          if (NO_COVER.has(kind) || !free(pose.x, pose.z, 0.8)) continue
          const wet = terrain.ground && terrain.ground.waterAt(pose.x, pose.z)
          if (wet && wet.record && wet.sd < 1.5) continue
          const usa = route.vegBands(route.sEff(pose.x, pose.z)).usa > 0.5
          const roll = rng()
          const k = 0.9 + rng() * 0.2
          const tint = [k, k * (0.97 + rng() * 0.06), k]
          let model
          let scale
          if (roll < 0.5) [model, scale] = [pick(rng, usa ? GREEN_TUFTS : DRY_TUFTS), 2.4 + rng() * 2]
          else if (roll < 0.78) [model, scale] = [pick(rng, usa ? ['Wildflowers05', 'Wildflowers06', 'MeadowPatch03'] : ['Wildflowers01', 'Wildflowers02', 'Wildflowers03', 'Wildflowers04', 'MeadowPatch01']), 0.9 + rng() * 0.4]
          else if (roll < 0.93 && seg !== 'delhi' && seg !== 'market') [model, scale] = [pick(rng, usa ? ['Bush01', 'Bush03', 'Bush04', 'FloweringShrub04'] : ['FloweringShrub01', 'FloweringShrub02', 'FloweringShrub03', 'Bush02']), 0.9 + rng() * 0.8]
          else if (off > base + 3) [model, scale] = [pick(rng, ['Boulder01', 'Boulder02', 'Boulder03', 'Boulder04', 'Pebbles01', 'Pebbles02']), 0.8 + rng() * 1.0]
          else continue
          scatter.plan.add({ model, x: pose.x, z: pose.z, yaw: rng() * TAU, scale, rank: 1.05 + rng() * 0.65, tint, owner: 'cover', collide: false, sink: 0.03 })
          n++
        }
      }
    }
    info.cover.fullness = n
  }
  scatter.plan.generator(45, fullness)

  return {
    exclude(x, z, radius) {
      extraExclusions.push([x, z, radius])
    },
    rebuild() {},
    stats: () => ({ ...info, standIns: STAND_INS }),
    update(dt) {
      scatter.tick(dt)
    },
    dispose() {},
  }
}
