/**
 * The landmarks: the nine monuments (and India Gate) and the models of the
 * page sites, placed at their layout.sites records once their packs arrive.
 *
 * Every piece of layout.sites that names an asset becomes a placement; a few
 * placements are added or moved here (PLACE below) where a model's true size
 * or shape needs it, each with its reason. A placement:
 *   - stands at its x, z, facing (radians, the direction its front looks: the
 *     packs build the front toward +Z), on the ground under its footprint (the
 *     lowest of nine samples, so it never floats) or at a fixed y;
 *   - gets static colliders from its col_* nodes (box, cyl, sphere, hull, tri),
 *     except small ones standing on the road, which would block the drive;
 *   - carries its plaque at anchor_label (the monument's name and city);
 *   - hides the blockout piece it replaces, once every placement of that
 *     piece stands.
 * Models are placed one per frame, so a pack's arrival never stalls a frame.
 * Packs come through ctx.systems.packs (nearest first, see packs.js).
 *
 * Api (ctx.systems.landmarks):
 *   siteView(siteId)       -> { position, target, fov } from the site model's anchor_camera and
 *                             anchor_focus (or the site's own view rule below), null until placed
 *   anchor(idOrSiteId, name) -> { position: Vector3, heading } in world space, or null
 *   part(id, partName)     -> a named node of a placed model (moving parts, screens), or null
 *   lights                 [{ position: Vector3, radius }] the anchor_light_* of placed models
 *   placed(id?)            -> ids of the placed models, or whether one is placed
 *   report()               -> [{ id, site, asset, x, y, z, facingDeg, spread, placed }] for checks
 *   ready                  Promise resolved when every placement whose pack exists stands
 * Events: 'landmarks:placed' { id, site }.
 */
import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'
import { groundHeight } from '../core/views.js'

const DEG = Math.PI / 180
/** Models sit this far below the lowest ground sample, so no edge shows a gap. */
const SINK = 0.06
/** Colliders of at most this size standing on the carriageway are left out (the TimesSquare taxis). */
const ROAD_PROP = 5
/** Models further than this from the camera are not drawn (the haze has hidden them long before). */
const DRAW_RANGE = 1100
/** Ground that varies more than this under a model gets a level terrace (pad) under it. */
const PAD_SPREAD = 0.6
/**
 * Below PAD_SPREAD a model stands up to this share of the spread above the lowest sample (it sat on the
 * lowest, 0.4 m into the land on its uphill side), as far as the part of it built under its base (its
 * skirt) still reaches the land on the downhill side.
 */
const SEAT_RAISE = 0.75
/**
 * Pads whose sides are a 1:2 grass bank in the land's own colours (not a steep bank in the pad's colour).
 * Not the Pentagon's: its 1:2 fill would reach 9 m out over the lake's sand and over trees and reeds the
 * scatter has already seated on the natural land, so it keeps the short bank until the scatter keeps off it.
 */
const PAD_BATTER = new Set(['capitol'])
/** Pad colours by site (gouache paving, lawn or sandstone). */
const PAD_COLOURS = { taj: '#d2b08a', gateway: '#b8a78e', redfort: '#c9a07a', qutub: '#d2b08a', indiagate: '#c9a07a', pentagon: '#93ab62', capitol: '#93ab62', campus: '#93ab62', monument: '#93ab62', liberty: '#93ab62', wallstreet: '#c9bfa8', empire: '#c9bfa8', lincoln: '#93ab62' }
/**
 * Pads cut to a model's own platform (model-local metres) and sides with no bank. The Gateway's quay-stone
 * platform is 28 m across and stands at the carriageway's edge: its pad stops at the platform on the road
 * side and drops sheer there (the bank used to run 0.7 m into the lane); front and back keep the bank
 * under the steps.
 */
const PAD_FIT = { gateway: { x1: 13.95, sheer: '+x' } }

/**
 * Placement changes against layout.sites, by piece id (or new ids), with the
 * reason. Coordinates are world metres; `at` is a road pose { s, offset }.
 */
const PLACE = {
  // The pack's arch is 4.2 m wide: the 7 m road cannot pass through it, so the
  // gateway stands beside the road on the sea side (plan 2.4a's fallback; the
  // godown row hides the land side from the first view at s 1352), its arch axis along
  // the road and its passage open to anyone who leaves the road to drive through.
  'gateway-arch': { at: { s: 1470, offset: 17.5 }, along: true },
  // The pack's island is 82 x 144 m with its pier at the far (-Z) end: turned so
  // the pier points at the seawall lookout and moved 30 m north so that the pier
  // stops short of the shore; the statue stands on the island's paved disc.
  'liberty-island': { x: 665, z: -285, facingDeg: 180, y: 0 },
  'liberty-statue': { x: 665, z: -285, facingDeg: 292, y: 0, onto: 'liberty-island' },
  // The pack's garden is symmetric along its axis: laid behind the tomb, its
  // long axis north-south, flush with the tomb's back terrace. The site's land is one level (ground.js
  // SITE_LEVELS): the tomb and the mosques stand on it and the garden 0.2 m up, so its lawn top (0.1 m over
  // its base) meets the tomb's apron top (0.3 m over the tomb's); its 0.2 m skirt reaches the land.
  'taj-garden': { x: -5, z: 42, facingDeg: 0, base: 0.2 },
  // The cluster is built round a bow-tie plaza with a street down each side and
  // One Times Square on the axis. The road bends inside the cluster, so the pose
  // was searched (s 2050-2200 against One Times Square, the steps and the tower
  // faces): turned round (One Times Square at the south end, where the road is
  // straight) and set 7.3 m right of s 2130, the road keeps 0.55 m clear of all of them.
  // Its floor plate's street (6 cm over its base) is the road from s 2096 to 2166: route.js holds the road
  // level there and the model stands 3 cm under that level, so the plate's street is the road surface.
  'timessquare-cluster': { site: 'timessquare', asset: { name: 'TimesSquare', pack: 'landmarks-usa-2' }, x: 783.56, z: -242.38, facingDeg: 351.6, y: 'road', sink: 0.03, hides: ['timessquare-west', 'timessquare-east'] },
  // The monument model carries its own round plaza (44 m): it stands on the
  // ground, and the blockout knoll (a 10 m top) goes with the blockout shaft.
  'monument-shaft': { base: 0, hides: ['monument-knoll'] },
  // The Red Fort wall: modules along the chord of the run; the gate stands in
  // the gap of module 5 (layout's gate record was moved onto that module's chord). The gate's towers reach
  // 11.75 m either side of its axis, the modules beside the gap ended 13 m out: they reach `tuck` m further
  // toward the gate, so their ends stand 0.5 m inside the towers (there was a see-through slit each side).
  'redfort-wall': { skipNear: { x: -692.8, z: -107.9, r: 6, tuck: 1.8 }, hides: ['redfort-bastion-w', 'redfort-bastion-e'] },
  // Home: the HomeCourtyard model is not built yet, so the court is made of
  // what exists: the Delhi gate (3.6 m passage, the car is 1.6 m wide) on the
  // lane side and Delhi houses round the other three sides, facing in, with a
  // charpai and a hand pump in the court. `local` is [x, z, facingDeg] in the
  // site's frame (front +Z toward the lane); they replace the blockout court.
  ...homeCourt(),
  // Art pass 2026-12-13: three page sites stood as bare paper blocks although
  // models exist that carry them until their own are built. The reading room is
  // the civic pack's library; the workshop the long brick station hall, its front
  // to the basin; the rooftop studio a terrace of three Delhi houses, the middle one
  // a little taller with its pink barsati on the roof.
  'library-model': { site: 'library', asset: { name: 'PublicLibrary02', pack: 'civic-2' }, x: 1225, z: -392, facingDeg: 345, scale: 1.12, hides: ['library-hall'] },
  // Art pass 2026-12-19: the workshop is the station's hall variant (brick plinth and forecourt, no tracks).
  'workshop-model': { site: 'workshop', asset: { name: 'TrainStationUSHall', pack: 'civic-2' }, x: 1075, z: -215, facingDeg: 270, hides: ['workshop-hall'] },
  // (art pass 2026-12-19: the two side houses are the homes pack's turquoise and lime-washed fronts, not copies of the middle one)
  'studio-house-l': { site: 'studio', asset: { name: 'DelhiHouseB', pack: 'homes' }, local: [-4.9, 0, 0], hides: ['studio-block'] },
  'studio-house-c': { site: 'studio', asset: { name: 'DelhiHouse', pack: 'india' }, local: [0, 0.4, 0], scale: 1.12, hides: ['studio-block'] },
  'studio-house-r': { site: 'studio', asset: { name: 'DelhiHouseE', pack: 'homes' }, local: [4.9, 0, 0], hides: ['studio-block'] },
  // Art pass 2026-12-19: the campus quad's two Georgian halls (pack usa) in place of the blockout halls;
  // their pavilion and steps (the model's +Z front) face the quad.
  'campus-hall-west-model': { site: 'campus', asset: { name: 'CampusHall', pack: 'usa' }, x: 1210, z: -445, facingDeg: 90, hides: ['campus-hall-west'] },
  'campus-hall-east-model': { site: 'campus', asset: { name: 'CampusHall', pack: 'usa' }, x: 1290, z: -445, facingDeg: 270, hides: ['campus-hall-east'] },
}

function homeCourt() {
  const site = 'home'
  const india = name => ({ name, pack: 'india' })
  const out = {
    'home-gate': { site, asset: india('DelhiGate'), local: [0, 8.6, 0], hides: ['home-house'] },
    'home-charpai': { site, asset: india('Charpai'), local: [-3.2, -2.6, 70], hides: ['home-house'] },
    'home-pump': { site, asset: india('HandPump'), local: [3.4, -3.4, 200], hides: ['home-house'] },
  }
  const houses = [
    [-9.4, -2.6, 90], [-9.4, 2.3, 90], [9.4, -2.6, 270], [9.4, 2.3, 270],
    [-7.2, -9.6, 0], [-2.4, -9.6, 0], [2.4, -9.6, 0], [7.2, -9.6, 0],
  ]
  houses.forEach((local, i) => (out[`home-house-${i + 1}`] = { site, asset: india('DelhiHouse'), local, hides: ['home-house'] }))
  return out
}

/** Text drawn at anchor_label for the page sites (attractions use their plaque). */
const SITE_LABELS = { chai: ['CHAI'] }

/** Scratch box for bounding-box unions. */
const unitBox = new THREE.Box3()

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const scene = ctx.renderer.scene
  const road = ctx.route
  const layout = ctx.layout
  const root = new THREE.Group()
  root.name = 'landmarks'
  scene.add(root)

  const placements = buildPlacements(layout, road)
  const byId = new Map(placements.map(p => [p.id, p]))
  const queue = []
  const lights = []
  const views = new Map()
  let pendingHides = []
  let resolveReady
  const ready = new Promise(resolve => (resolveReady = resolve))

  const packs = ctx.systems.packs
  for (const p of placements) {
    if (packs) packs.want(p.asset.pack, p.x, p.z)
    const loaded = packs ? packs.ready(p.asset.pack) : ctx.assets.load(`../assets/models/world/${p.asset.pack}.glb`)
    loaded.then(() => queue.push(p))
  }

  // ---------------------------------------------------------------- placing

  function place(p) {
    if (!ctx.assets.has(p.asset.name)) {
      p.failed = `no asset ${p.asset.name}`
      return
    }
    const model = ctx.assets.kit(p.asset.name)
    model.name = `landmark-${p.id}`
    if (p.scale) model.scale.set(p.scale, p.scale, p.scale)
    if (p.stretch) model.scale.x *= p.stretch
    // Footprint of the visible parts in the model's own frame (for the ground samples and the pad).
    model.updateMatrixWorld(true)
    const local = new THREE.Box3()
    model.traverse(node => {
      if (!node.isMesh || /^col_/.test(node.name)) return
      node.geometry.boundingBox || node.geometry.computeBoundingBox()
      local.union(unitBox.copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld))
    })
    p.local = local
    model.rotation.set(0, p.facing, 0)
    model.updateMatrixWorld(true)
    p.box = local.clone().applyMatrix4(new THREE.Matrix4().makeRotationY(p.facing))
    let y = p.y
    if (p.onto) {
      const below = byId.get(p.onto)
      y = below && below.placedY !== undefined ? below.placedY : p.y ?? 0
    }
    if (y === 'road') {
      y = road.heightAt(road.sAt(p.x, p.z)) - (p.sink ?? SINK)
    } else if (y === null || y === undefined) {
      // A 5 x 5 grid over the footprint, turned with the model.
      let low = Infinity
      let high = -Infinity
      const c = Math.cos(p.facing)
      const sn = Math.sin(p.facing)
      for (let i = 0; i <= 4; i++) {
        for (let j = 0; j <= 4; j++) {
          const u = local.min.x + (local.max.x - local.min.x) * (0.04 + (0.92 * i) / 4)
          const v = local.min.z + (local.max.z - local.min.z) * (0.04 + (0.92 * j) / 4)
          const h = groundHeight(ctx, p.x + u * c + v * sn, p.z - u * sn + v * c)
          low = Math.min(low, h)
          high = Math.max(high, h)
        }
      }
      p.spread = Math.round((high - low) * 100) / 100
      if (p.spread > PAD_SPREAD && p.pad !== false) {
        // Uneven ground: the model stands level on a terrace raised to the highest sample.
        y = high + (p.base || 0) - (p.sink ?? SINK)
        addPad(p, low - 1.5, y + (p.sink ?? SINK) - 0.02)
      } else {
        const sink = p.sink ?? SINK
        const raise = Math.max(0, Math.min(SEAT_RAISE * (high - low), -local.min.y + sink - 0.05))
        y = low + raise + (p.base || 0) - sink
      }
    }
    p.placedY = y
    model.position.set(p.x, y, p.z)
    root.add(model)
    model.updateMatrixWorld(true)
    p.model = model
    p.colliders = colliders(model)
    collectAnchors(p)
    if (p.label) addLabel(p)
    if (p.asset.name === 'TimesSquare') feedScreens(model)
    if (p.asset.name === 'TajGarden') paintPools(model)
    p.placed = true
    pendingHides.push(...p.hides)
    ctx.events.emit('landmarks:placed', { id: p.id, site: p.site })
    if (placements.every(q => q.placed || q.failed || (packs && !packs.exists(q.asset.pack)))) resolveReady()
  }

  /** A level terrace under a model on uneven ground: its top the model's footprint, its sides a steep bank. */
  function addPad(p, bottom, top) {
    const lb = p.local
    const fit = PAD_FIT[p.site] || {}
    // the top's edges, model-local: half a metre round the model, or a side cut to the model's own edge
    const x0 = fit.x0 ?? lb.min.x - 0.5
    const x1 = fit.x1 ?? lb.max.x + 0.5
    const z0 = fit.z0 ?? lb.min.z - 0.5
    const z1 = fit.z1 ?? lb.max.z + 0.5
    // The bank is at most 3 m wide, so a terrace never reaches across a road beside it.
    const h = Math.max(0.5, top - bottom)
    const geometry = new THREE.BoxGeometry(x1 - x0, h, z1 - z0, 1, 1, 1)
    const position = geometry.attributes.position
    const bank = Math.min(3, h)
    const sheer = fit.sheer || ''
    const c = Math.cos(p.facing)
    const sn = Math.sin(p.facing)
    const world = (u, v) => [p.x + u * c + v * sn, p.z - u * sn + v * c]
    const ground = ctx.terrain && ctx.terrain.ground
    const batter = PAD_BATTER.has(p.site) && ground
    // A batter pad's bank runs 1:2 from its top down to its bottom (the bottom 1.5 m under the lowest
    // sample), but stops 0.5 m short of a road, a side road or its flat on that side.
    const banks = { '+x': bank, '-x': bank, '+z': bank, '-z': bank }
    if (batter) {
      const want = 2 * h
      const clear = (side, sx, sz) => {
        const ends = side[1] === 'x' ? [[sx > 0 ? x1 : x0, z0], [sx > 0 ? x1 : x0, (z0 + z1) / 2], [sx > 0 ? x1 : x0, z1]] : [[x0, sz > 0 ? z1 : z0], [(x0 + x1) / 2, sz > 0 ? z1 : z0], [x1, sz > 0 ? z1 : z0]]
        let room = want
        for (const [u, v] of ends) {
          for (let e = 0.5; e <= room; e += 0.5) {
            const [wx, wz] = world(u + sx * e, v + sz * e)
            const info = ground.sample(wx, wz, {})
            if (info.road > 0.5 || info.spur || info.water) {
              room = Math.max(0, e - 0.5)
              break
            }
          }
        }
        return room
      }
      banks['+x'] = Math.min(want, Math.max(bank, clear('+x', 1, 0)))
      banks['-x'] = Math.min(want, Math.max(bank, clear('-x', -1, 0)))
      banks['+z'] = Math.min(want, Math.max(bank, clear('+z', 0, 1)))
      banks['-z'] = Math.min(want, Math.max(bank, clear('-z', 0, -1)))
    }
    for (let i = 0; i < position.count; i++) {
      if (position.getY(i) < 0) {
        const sx = Math.sign(position.getX(i))
        const sz = Math.sign(position.getZ(i))
        if (!sheer.includes(sx > 0 ? '+x' : '-x')) position.setX(i, position.getX(i) + sx * banks[sx > 0 ? '+x' : '-x'])
        if (!sheer.includes(sz > 0 ? '+z' : '-z')) position.setZ(i, position.getZ(i) + sz * banks[sz > 0 ? '+z' : '-z'])
      }
    }
    geometry.translate((x0 + x1) / 2, top - h / 2, (z0 + z1) / 2)
    geometry.computeVertexNormals()
    ctx.materials.tint(geometry, PAD_COLOURS[p.site] || '#d8c3a0')
    if (batter) {
      // the banks take the colour of the land just outside the top's edge (so a bank reads as that land
      // carried down, not as the shore or the road its foot reaches toward); the top keeps the pad's
      const normal = geometry.attributes.normal
      const colour = geometry.attributes.color
      const info = {}
      const rgb = {}
      for (let i = 0; i < position.count; i++) {
        if (normal.getY(i) > 0.99) continue
        const u = Math.min(x1 + 1, Math.max(x0 - 1, position.getX(i)))
        const v = Math.min(z1 + 1, Math.max(z0 - 1, position.getZ(i)))
        const [wx, wz] = world(u, v)
        ground.sample(wx, wz, info)
        ground.colour(wx, wz, info.y, 0, info, rgb)
        colour.setXYZ(i, rgb.r, rgb.g, rgb.b)
      }
    }
    const mesh = new THREE.Mesh(geometry, ctx.materials.get('Matte'))
    mesh.name = `pad-${p.id}`
    mesh.position.set(p.x, 0, p.z)
    mesh.rotation.y = p.facing
    mesh.receiveShadow = true
    mesh.castShadow = false
    root.add(mesh)
    mesh.updateMatrixWorld(true)
    const hull = ctx.RAPIER.ColliderDesc.convexHull(worldVertices(mesh))
    if (hull) (p.padColliders = [ctx.physics.addStatic(hull.setCollisionGroups(GROUPS.world))])
    p.padMesh = mesh
  }

  /** Hide each blockout piece once every placement that replaces it stands. */
  function flushHides() {
    const blockout = ctx.systems.blockout
    if (!blockout || !pendingHides.length) return
    const left = []
    for (const id of pendingHides) {
      const all = placements.filter(q => q.hides.includes(id))
      if (all.every(q => q.placed || q.failed)) blockout.hide(id)
      else left.push(id)
    }
    pendingHides = [...new Set(left)]
  }

  // ------------------------------------------------------------- colliders

  const _p = new THREE.Vector3()
  const _q = new THREE.Quaternion()
  const _s = new THREE.Vector3()
  const _c = new THREE.Vector3()
  const info = {}

  function colliders(model) {
    const RAPIER = ctx.RAPIER
    const out = []
    model.traverse(node => {
      const match = /^col_(box|cyl|sphere|hull|tri)/.exec(node.name)
      if (!match || !node.isMesh) return
      const kind = match[1]
      const geometry = node.geometry
      geometry.boundingBox || geometry.computeBoundingBox()
      node.matrixWorld.decompose(_p, _q, _s)
      const size = geometry.boundingBox.getSize(new THREE.Vector3()).multiply(_s)
      geometry.boundingBox.getCenter(_c).applyMatrix4(node.matrixWorld)
      if (Math.max(size.x, size.y, size.z) <= ROAD_PROP && onRoad(_c.x, _c.z)) return
      let desc = null
      if (kind === 'box') desc = RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
      else if (kind === 'cyl') desc = RAPIER.ColliderDesc.cylinder(size.y / 2, Math.max(size.x, size.z) / 2)
      else if (kind === 'sphere') desc = RAPIER.ColliderDesc.ball(Math.max(size.x, size.y, size.z) / 2)
      if (desc) {
        desc.setTranslation(_c.x, _c.y, _c.z).setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
      } else {
        const vertices = worldVertices(node)
        if (kind === 'hull') desc = RAPIER.ColliderDesc.convexHull(vertices)
        else desc = RAPIER.ColliderDesc.trimesh(vertices, indexOf(geometry))
      }
      if (!desc) return
      out.push(ctx.physics.addStatic(desc.setCollisionGroups(GROUPS.world)))
    })
    return out
  }

  function onRoad(x, z) {
    const terrain = ctx.terrain
    if (!terrain || typeof terrain.roadInfo !== 'function') return false
    const r = terrain.roadInfo(x, z)
    return r.distance <= (r.width || road.widthAt(r.s)) / 2 + 0.5
  }

  function worldVertices(node) {
    const position = node.geometry.attributes.position
    const array = new Float32Array(position.count * 3)
    for (let i = 0; i < position.count; i++) {
      _p.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld)
      array[i * 3] = _p.x
      array[i * 3 + 1] = _p.y
      array[i * 3 + 2] = _p.z
    }
    return array
  }

  function indexOf(geometry) {
    if (geometry.index) return new Uint32Array(geometry.index.array)
    return Uint32Array.from({ length: geometry.attributes.position.count }, (_, i) => i)
  }

  // --------------------------------------------------------------- anchors

  function collectAnchors(p) {
    p.anchors = new Map()
    p.model.traverse(node => {
      if (!/^anchor_/.test(node.name)) return
      const name = (node.userData.name || node.name).replace(/^anchor_/, '')
      p.anchors.set(name, node)
      if (/^light_/.test(name)) lights.push({ position: node.getWorldPosition(new THREE.Vector3()), radius: node.userData.radius || 4, id: p.id })
    })
  }

  function anchorOf(p, name) {
    const node = p && p.anchors ? p.anchors.get(name) : null
    if (!node) return null
    const position = node.getWorldPosition(new THREE.Vector3())
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion()))
    return { position, heading: Math.atan2(forward.x, forward.z), node }
  }

  // ---------------------------------------------------------------- plaques

  const labelMaterials = []

  function textTexture(lines, width, height) {
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = Math.max(64, Math.round((512 * height) / width))
    const g = canvas.getContext('2d')
    g.fillStyle = '#e9dcc4'
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.strokeStyle = 'rgba(60, 48, 36, 0.55)'
    g.lineWidth = 6
    g.strokeRect(10, 10, canvas.width - 20, canvas.height - 20)
    g.fillStyle = '#2a241d'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    const rows = lines.length
    lines.forEach((text, i) => {
      const size = i === 0 ? canvas.height * (rows > 1 ? 0.34 : 0.5) : canvas.height * 0.2
      g.font = `600 ${Math.round(size)}px Inter, "Helvetica Neue", Arial, sans-serif`
      let scale = 1
      const measured = g.measureText(text).width
      if (measured > canvas.width * 0.86) scale = (canvas.width * 0.86) / measured
      g.save()
      g.translate(canvas.width / 2, rows > 1 ? canvas.height * (i === 0 ? 0.42 : 0.74) : canvas.height / 2)
      g.scale(scale, 1)
      g.fillText(text, 0, 0)
      g.restore()
    })
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    return texture
  }

  function addLabel(p) {
    const anchor = p.anchors.get('label')
    if (!anchor) return
    const width = anchor.userData.width || 2.4
    const height = anchor.userData.height || 0.7
    const holder = new THREE.Group()
    holder.name = `plaque-${p.id}`
    anchor.getWorldPosition(holder.position)
    holder.quaternion.copy(anchor.getWorldQuaternion(new THREE.Quaternion()))
    const material = new THREE.MeshLambertMaterial({ map: textTexture(p.label, width, height) })
    labelMaterials.push(material)
    const stone = ctx.materials.get('Matte')
    if (holder.position.y - p.placedY < 0.4) {
      // No plate in the model (the anchor lies on the ground): a stone plate on a post.
      const heading = Math.atan2(new THREE.Vector3(0, 0, 1).applyQuaternion(holder.quaternion).x, new THREE.Vector3(0, 0, 1).applyQuaternion(holder.quaternion).z)
      holder.quaternion.setFromEuler(new THREE.Euler(-20 * DEG, heading, 0, 'YXZ'))
      holder.position.y = groundHeight(ctx, holder.position.x, holder.position.z) + 1.05
      const post = new THREE.Mesh(postGeometry(), stone)
      post.position.set(holder.position.x, holder.position.y - 1.25, holder.position.z)
      post.castShadow = true
      root.add(post)
      const plate = new THREE.Mesh(plateGeometry(width, height), stone)
      plate.position.z = -0.05
      plate.castShadow = true
      holder.add(plate)
    }
    const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material)
    face.position.z = 0.012
    holder.add(face)
    root.add(holder)
    p.plaque = holder
  }

  let post = null
  function postGeometry() {
    if (!post) {
      post = new THREE.BoxGeometry(0.22, 1.5, 0.22).translate(0, 0.75, 0)
      ctx.materials.tint(post, '#b9a58a')
    }
    return post
  }
  const plates = new Map()
  function plateGeometry(w, h) {
    const key = `${w}x${h}`
    if (!plates.has(key)) {
      const geometry = new THREE.BoxGeometry(w + 0.16, h + 0.16, 0.1)
      ctx.materials.tint(geometry, '#c9b79b')
      plates.set(key, geometry)
    }
    return plates.get(key)
  }

  // ------------------------------------------------- Times Square's boards

  /** The plan's fictional board language (3.5): plain words on palette colour fields, no names. */
  const BOARD_WORDS = ['THEATRE', 'TICKETS', 'HOTEL', 'CAFE', 'OPEN', 'BIG SALE', 'TONIGHT', 'SHOW', 'NEWS', 'PIZZA', 'MUSIC', 'TODAY', 'SALE', 'DANCE', 'LATE SHOW', 'WELCOME']
  const BOARD_COLOURS = [['#f0a030', '#2a1d10'], ['#4fa9a6', '#fdf6e8'], ['#e8b4a8', '#3a1e1a'], ['#a9d3b8', '#1f3328'], ['#b23a2e', '#fdf2e0'], ['#2a2826', '#f0a030'], ['#e07b1f', '#fff4e0'], ['#f3eedf', '#b23a2e']]
  let boardAtlas = null

  function feedScreens(model) {
    const cells = 8
    if (!boardAtlas) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1024
      const g = canvas.getContext('2d')
      const size = 1024 / cells
      for (let i = 0; i < cells * cells; i++) {
        const [bg, ink] = BOARD_COLOURS[(i * 3 + Math.floor(i / cells)) % BOARD_COLOURS.length]
        const x = (i % cells) * size
        const y = Math.floor(i / cells) * size
        g.fillStyle = bg
        g.fillRect(x, y, size, size)
        g.fillStyle = ink
        if (i % 7 === 3) {
          // a few boards are pattern only: stripes and a dot
          for (let k = 0; k < 5; k++) g.fillRect(x, y + (k * size) / 5, size, size / 10)
          g.beginPath()
          g.arc(x + size * 0.72, y + size * 0.3, size * 0.12, 0, Math.PI * 2)
          g.fill()
          continue
        }
        const word = BOARD_WORDS[i % BOARD_WORDS.length]
        g.font = `800 ${Math.round(size * 0.24)}px Inter, "Helvetica Neue", Arial, sans-serif`
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        const scale = Math.min(1, (size * 0.88) / g.measureText(word).width)
        g.save()
        g.translate(x + size / 2, y + size / 2)
        g.scale(scale, 1.6)
        g.fillText(word, 0, 0)
        g.restore()
      }
      boardAtlas = new THREE.CanvasTexture(canvas)
      boardAtlas.colorSpace = THREE.SRGBColorSpace
    }
    let i = 0
    model.traverse(node => {
      if (!node.isMesh || !/_screen_/.test(node.name)) return
      const map = boardAtlas.clone()
      // The screens' UVs are not all laid out the same way round: read each one's
      // u and v directions against its face, so that every word reads the right way.
      const { flipU, flipV } = uvSense(node)
      const col = i % cells
      const row = Math.floor(i / cells)
      map.repeat.set((flipU ? -1 : 1) / cells, (flipV ? -1 : 1) / cells)
      map.offset.set((col + (flipU ? 1 : 0)) / cells, 1 - (row + (flipV ? 0 : 1)) / cells)
      map.needsUpdate = true
      const material = new THREE.MeshBasicMaterial({ map, toneMapped: true })
      material.color.setScalar(1.15)
      node.material = material
      labelMaterials.push(material)
      i++
    })
  }

  /**
   * The garden's channels and tank are Glass, which the engine draws as a
   * near-black mirror: they read as a dark slab. Painted water instead, in the
   * pale sky-turquoise of the world's shallows.
   */
  let poolMaterial = null
  function paintPools(model) {
    const glass = ctx.materials.get('Glass')
    model.traverse(node => {
      if (!node.isMesh || node.material !== glass) return
      if (!poolMaterial) {
        poolMaterial = new THREE.MeshLambertMaterial({ color: '#8cc2bd', emissive: '#16302e' })
        labelMaterials.push(poolMaterial)
      }
      node.material = poolMaterial
    })
  }

  /** Whether a flat mesh's u runs right to left, or its v downward, seen from its front. */
  function uvSense(mesh) {
    const g = mesh.geometry
    const pos = g.attributes.position
    const uv = g.attributes.uv
    if (!uv) return { flipU: false, flipV: false }
    const idx = g.index ? [g.index.getX(0), g.index.getX(1), g.index.getX(2)] : [0, 1, 2]
    const p = idx.map(k => new THREE.Vector3().fromBufferAttribute(pos, k).applyMatrix4(mesh.matrixWorld))
    const t = idx.map(k => new THREE.Vector2().fromBufferAttribute(uv, k))
    const e1 = p[1].clone().sub(p[0])
    const e2 = p[2].clone().sub(p[0])
    const d1 = t[1].clone().sub(t[0])
    const d2 = t[2].clone().sub(t[0])
    const r = d1.x * d2.y - d2.x * d1.y || 1e-9
    const tangent = e1.clone().multiplyScalar(d2.y).sub(e2.clone().multiplyScalar(d1.y)).divideScalar(r)
    const bitangent = e2.clone().multiplyScalar(d1.x).sub(e1.clone().multiplyScalar(d2.x)).divideScalar(r)
    const normal = e1.clone().cross(e2).normalize()
    const up = new THREE.Vector3(0, 1, 0)
    const right = normal.clone().negate().cross(up)
    return { flipU: tangent.dot(right) < 0, flipV: bitangent.dot(up) < 0 }
  }

  // ------------------------------------------------------------------ views

  /** Site views that need more than the model's own camera anchor. */
  const VIEW_RULES = {
    // 3.7 m tall at 1:8: the plan reads by its five-sided plan, so the camera rises.
    pentagon: { lift: 26 },
    // The pack's camera stands on the red steps looking at One Times Square: the classic view; pulled back it would stand inside the towers.
    timessquare: { fit: false },
  }

  function primaryOf(siteId) {
    const site = layout.sites.find(s => s.id === siteId)
    if (!site) return null
    const main = site.asset ? placements.find(p => p.site === siteId && p.asset.name === site.asset.name && p.placed) : null
    return main || placements.find(p => p.site === siteId && p.placed && p.anchors && p.anchors.has('camera')) || null
  }

  function siteView(siteId) {
    const p = primaryOf(siteId)
    if (!p) return null
    const camera = anchorOf(p, 'camera')
    const focus = anchorOf(p, 'focus')
    if (!camera || !focus) return null
    const rule = VIEW_RULES[siteId] || {}
    // The anchors give the best side; the distance is opened up until the whole model fits a 50 degree lens.
    const size = p.box.getSize(new THREE.Vector3())
    const height = size.y
    const reach = Math.hypot(size.x, size.z) / 2
    const target = focus.position.clone()
    if (rule.fit !== false) target.y = Math.max(target.y, p.placedY + height * 0.38)
    const offset = camera.position.clone().sub(target)
    const flat = Math.hypot(offset.x, offset.z) || 1
    const elevation = rule.fit === false ? Math.atan2(offset.y, flat) : Math.max(8 * DEG, Math.min(35 * DEG, Math.atan2(offset.y, flat)))
    const fit = (Math.max(height * 0.62, reach * 0.8) / Math.tan(25 * DEG)) * 1.05
    const distance = (rule.fit === false ? offset.length() : Math.max(offset.length(), fit)) * (rule.distance || 1)
    const position = new THREE.Vector3(offset.x / flat, 0, offset.z / flat).multiplyScalar(Math.cos(elevation) * distance)
    position.y = Math.sin(elevation) * distance
    position.add(target)
    if (rule.lift) position.y += rule.lift
    // Never under the ground (a model's anchor was set on flat paper, the world rolls).
    position.y = Math.max(position.y, groundHeight(ctx, position.x, position.z) + 2)
    return { position: position.toArray(), target: target.toArray(), fov: rule.fov ?? 50 }
  }

  // ------------------------------------------------------------------ frame

  const eye = new THREE.Vector3()
  let sinceCull = 0
  // the road's stand-ins under model floors (roadmesh.js road-floor-<asset>): drawn while the model is not
  const standIns = new Map()
  let standInLooks = 0
  function syncStandIns() {
    for (const p of placements) {
      const standIn = standIns.get(p.asset.name)
      if (standIn) standIn.visible = !(p.model && p.model.visible)
    }
  }

  function update(dt) {
    if (queue.length) {
      queue.sort((a, b) => (a.onto ? 1 : 0) - (b.onto ? 1 : 0))
      place(queue.shift())
    }
    flushHides()
    syncStandIns()
    sinceCull += dt
    if (sinceCull < 0.5) return
    sinceCull = 0
    if (!standIns.size && standInLooks++ < 20) scene.traverse(o => o.userData.floorOf && standIns.set(o.userData.floorOf, o))
    ctx.renderer.camera.getWorldPosition(eye)
    const range = DRAW_RANGE * (ctx.quality && ctx.quality.tier === 'low' ? 0.8 : 1)
    const near = new Set()
    for (const p of placements) {
      if (!p.model) continue
      const r = p.box ? Math.max(p.box.max.x - p.box.min.x, p.box.max.z - p.box.min.z) / 2 : 0
      const visible = Math.hypot(p.x - eye.x, p.z - eye.z) - r < range
      p.model.visible = visible
      if (p.plaque) p.plaque.visible = visible
      if (p.padMesh) p.padMesh.visible = visible
      if (visible) near.add(p.asset.pack)
    }
    syncStandIns()
    if (packs) {
      for (const pack of new Set(placements.map(p => p.asset.pack))) {
        if (near.has(pack)) packs.retain(pack)
        else if (packs.isLoaded(pack)) packs.release(pack)
      }
    }
  }

  function dispose() {
    for (const p of placements) for (const c of [...(p.colliders || []), ...(p.padColliders || [])]) ctx.physics.remove(c)
    for (const material of labelMaterials) {
      if (material.map) material.map.dispose()
      material.dispose()
    }
    scene.remove(root)
  }

  return {
    object: root,
    lights,
    ready,
    siteView,
    anchor(idOrSiteId, name) {
      const p = byId.get(idOrSiteId) || primaryOf(idOrSiteId)
      const a = anchorOf(p, name)
      return a ? { position: a.position, heading: a.heading } : null
    },
    part(id, partName) {
      const p = byId.get(id) || primaryOf(id)
      return p && p.model ? p.model.getObjectByName(partName) || null : null
    },
    placed: id => (id ? Boolean(byId.get(id) && byId.get(id).placed) : placements.filter(p => p.placed).map(p => p.id)),
    report: () =>
      placements.map(p => ({
        id: p.id, site: p.site, asset: p.asset.name, x: round(p.x), y: p.placedY === undefined ? null : round(p.placedY), z: round(p.z),
        facingDeg: Math.round((((p.facing / DEG) % 360) + 360) % 360), spread: p.spread ?? null, placed: Boolean(p.placed), failed: p.failed || null,
        colliders: p.colliders ? p.colliders.length : 0,
      })),
    update,
    dispose,
  }
}

const round = v => Math.round(v * 100) / 100

// -------------------------------------------------------------- placements

/**
 * Every model to place: the pieces of layout.sites that name an asset, with
 * PLACE applied, plus PLACE's own additions.
 */
function buildPlacements(layout, road) {
  const out = []
  const sites = new Map(layout.sites.map(site => [site.id, site]))

  function pose(spec, site) {
    if (spec.local) {
      const [lx, lz, lf] = spec.local
      const c = Math.cos(site.facing)
      const s = Math.sin(site.facing)
      // local +Z is the site's facing direction (sin f, cos f); local +X is (cos f, -sin f)
      return { x: site.x + lx * c + lz * s, z: site.z - lx * s + lz * c, facing: site.facing + lf * DEG }
    }
    if (spec.at) {
      const p = road.poseAt(spec.at.s, spec.at.offset)
      const facing = spec.along ? p.heading : spec.facingDeg !== undefined ? spec.facingDeg * DEG : p.heading + (spec.at.offset < 0 ? -Math.PI / 2 : Math.PI / 2)
      return { x: p.x, z: p.z, facing }
    }
    return { x: spec.x, z: spec.z, facing: (spec.facingDeg ?? 0) * DEG }
  }

  function add(id, spec, site, extra = {}) {
    const where = pose(spec, site)
    const kind = site.kind
    const isMain = site.asset && spec.asset.name === site.asset.name
    let label = null
    if (isMain && kind === 'attraction' && site.plaque) label = site.plaque
    else if (isMain && SITE_LABELS[site.id]) label = SITE_LABELS[site.id]
    out.push({
      id, site: site.id, asset: spec.asset, ...where, y: spec.y ?? null, base: spec.base ?? 0, sink: spec.sink, scale: spec.scale, onto: spec.onto,
      hides: spec.keepBlockout ? [] : spec.hides ? [...new Set([spec.hidesSelf === false ? null : id, ...spec.hides].filter(Boolean))] : [id],
      label, placed: false, ...extra,
    })
  }

  for (const site of layout.sites) {
    for (const piece of site.pieces) {
      if (!piece.asset) continue
      const over = PLACE[piece.id] || {}
      const spec = { ...piece, facingDeg: piece.facingDeg, ...over, asset: over.asset || piece.asset }
      if (over.at) {
        delete spec.x
        delete spec.z
      }
      if (piece.run && !over.at) {
        runModules(piece, spec, site)
        continue
      }
      add(piece.id, spec, site)
    }
  }
  // PLACE entries that are not pieces of the layout.
  for (const [id, spec] of Object.entries(PLACE)) {
    if (!spec.site || out.some(p => p.id === id)) continue
    add(id, { ...spec, hidesSelf: false }, sites.get(spec.site))
  }

  /** A row of modules along the road: each on the chord between its two ends, stretched to close the gap. */
  function runModules(piece, spec, site) {
    const { from, to, offset, module } = piece.run
    const n = Math.max(1, Math.round((to - from) / module))
    const step = (to - from) / n
    const width = piece.size[0]
    /** Whether module k is left out (it stands within skipNear.r of the gate). */
    const skipped = k => {
      if (!spec.skipNear || k < 0 || k >= n) return false
      const a = road.poseAt(from + k * step, offset)
      const b = road.poseAt(from + (k + 1) * step, offset)
      return Math.hypot((a.x + b.x) / 2 - spec.skipNear.x, (a.z + b.z) / 2 - spec.skipNear.z) < spec.skipNear.r
    }
    for (let k = 0; k < n; k++) {
      const a = road.poseAt(from + k * step, offset)
      const b = road.poseAt(from + (k + 1) * step, offset)
      const x = (a.x + b.x) / 2
      const z = (a.z + b.z) / 2
      if (skipped(k)) continue
      const along = Math.atan2(b.x - a.x, b.z - a.z)
      const facing = along + (offset < 0 ? -Math.PI / 2 : Math.PI / 2)
      const chord = Math.hypot(b.x - a.x, b.z - a.z)
      // beside a skipped module (the gate's gap) the module reaches `tuck` m into the gap at that end
      const tuck = (spec.skipNear && spec.skipNear.tuck) || 0
      const tuckA = tuck && skipped(k - 1) ? tuck : 0
      const tuckB = tuck && skipped(k + 1) ? tuck : 0
      const shift = (tuckB - tuckA) / 2
      const ux = (b.x - a.x) / chord
      const uz = (b.z - a.z) / chord
      out.push({
        id: `${piece.id}-${k + 1}`, site: site.id, asset: spec.asset, x: x + ux * shift, z: z + uz * shift, facing, y: null, base: 0, sink: spec.sink, onto: null,
        stretch: Math.max(1, (chord + 0.4 + tuckA + tuckB) / width), hides: [piece.id, ...(spec.hides || [])], label: null, placed: false,
      })
    }
  }
  return out
}
