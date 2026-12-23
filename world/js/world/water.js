/**
 * The water (plan 7.2): the river at the Taj, the strait and New York
 * harbour, the harbour basin, the Potomac and tidal basin, and the village
 * pond, each a flat surface at its level from layout.water.
 *
 * The look is painted, not photographic: a vertex-coloured grid (deep in the
 * middle, pale toward the shore, so the edge reads as shallows), slow
 * lighter ripple strokes, a soft sky tint at grazing angles, a pale foam line
 * where the water meets the land, and a few small glints in the sun's path
 * (the only gold the water carries). No reflections, no refraction. Lambert,
 * so it takes the sun, the shadows and the fog like everything else.
 *
 * Surfaces cover each polygon on a grid (8 m, 16 m on the open sea); cells
 * reach a few metres past the outline and slide under the shore, which is
 * always above the level. The outer polygons run on past the world's edge
 * (ground.js stretches them), so the strait never ends in a hard line.
 *
 * Api: level (sea level), bodies [{ id, kind, level, mesh }],
 *   heightAt(x, z, t) the surface height at a point (the sea level outside water),
 *   isOver(x, z) true over water deeper than the ground, bodyAt(x, z) -> layout.water record | null.
 */
import * as THREE from 'three'
import { signedDistance } from './ground.js'

const SHORE_REACH = 6
/** The village pond's edge: its last POND_EDGE metres ease into the bank's own colour (see buildSurface). */
const POND_EDGE = 1.6
const POND_CELL = 1
const COLOURS = {
  sea: { deep: '#5f9ea6', shallow: '#a3ccc2' },
  river: { deep: '#6aa497', shallow: '#a8ceb5' },
  pond: { deep: '#76ab98', shallow: '#b0d3b8' },
}

const WATER_PARS = /* glsl */ `
varying vec3 vWaterPos;
`
const WATER_VERTEX = /* glsl */ `
vWaterPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
`
const WATER_FRAGMENT_PARS = /* glsl */ `
varying vec3 vWaterPos;
float wHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float wNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y);
}
`
const WATER_COLOR = /* glsl */ `
{
  vec2 p = vWaterPos.xz;
  float t = uTime;
  // edge: 1 on open water; the pond fades its strokes, tint and glints out where it meets the bank
  float edge = WATER_EDGE;
  // long painted ripple strokes drifting slowly
  float a = wNoise(vec2(p.x * 0.045 + t * 0.05, p.y * 0.16 - t * 0.03));
  float b = wNoise(vec2(p.x * 0.11 - t * 0.04, p.y * 0.035 + t * 0.06) + 13.7);
  float stroke = smoothstep(0.66, 0.74, a) * 0.55 + smoothstep(0.7, 0.78, b) * 0.35;
  outgoingLight = mix(outgoingLight, outgoingLight * 1.18 + uSkyColor * 0.05, stroke * 0.5 * edge);
  // a soft sky tint at grazing angles
  vec3 viewDir = normalize(cameraPosition - vWaterPos);
  float graze = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 3.0);
  outgoingLight = mix(outgoingLight, uFogColor, graze * 0.35 * edge);
  // the foam line at the shore (vColor.a carries the shore distance, 0 at the edge)
  float wobble = wNoise(p * 0.35 + t * 0.2) * 0.12;
  WATER_FOAM
  // small glints in the sun's path
  vec3 h = normalize(uSunDir + viewDir);
  float spec = pow(max(h.y, 0.0), 420.0);
  float sparkle = step(0.82, wNoise(p * 1.7 + t * 0.6));
  outgoingLight += uSunColor * spec * sparkle * 1.6 * edge;
}
`
/** The sea's and the river's foam: a pale line a few metres wide along the shore. */
const SHORE_FOAM = /* glsl */ `float foam = 1.0 - smoothstep(0.03 + wobble, 0.1 + wobble, vColor.a);
  outgoingLight = mix(outgoingLight, vec3(0.96, 0.94, 0.88) * (0.75 + 0.25 * uSunColor), foam * 0.75);`
/**
 * The pond's rim: a thin band in its own shallow green, a little paler, about a metre inside the edge.
 * Its shore distance runs 0..1 over 5 m (not 30 m), so this band is under a metre wide.
 */
const pondFoam = shallow => /* glsl */ `float foam = smoothstep(0.2, 0.27, vColor.a) * (1.0 - smoothstep(0.31 + wobble * 0.4, 0.4 + wobble * 0.4, vColor.a));
  outgoingLight = mix(outgoingLight, vec3(${shallow.map(v => v.toFixed(4)).join(', ')}) * (0.8 + 0.2 * uSunColor), foam * 0.45);`
const waterColour = (edge, foam) => WATER_COLOR.split('WATER_EDGE').join(edge).split('WATER_FOAM').join(foam)

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { scene } = ctx.renderer
  const level = ctx.config.world.seaLevel
  const ground = ctx.terrain && ctx.terrain.ground
  const pools = ground ? ground.pools : ctx.layout.water.map(record => ({ record, polygon: record.polygon, level: record.level }))

  const material = ctx.materials.patch(new THREE.MeshLambertMaterial({ name: 'Water', vertexColors: true, transparent: false }), {
    chunks: { vertexPars: WATER_PARS, vertexPosition: WATER_VERTEX, fragmentPars: WATER_FRAGMENT_PARS, fragmentColor: waterColour('1.0', SHORE_FOAM) },
  })
  // The shore distance travels in the colour's alpha (a four-component colour turns on USE_COLOR_ALPHA).
  // The pond is small and seen close: its own material keeps a thin rim in its own colour.
  const pondShallow = new THREE.Color(COLOURS.pond.shallow).lerp(new THREE.Color(0.96, 0.94, 0.88), 0.3)
  let pondMaterial = null
  const materialFor = kind => {
    if (kind !== 'pond') return material
    if (!pondMaterial) {
      pondMaterial = ctx.materials.patch(new THREE.MeshLambertMaterial({ name: 'WaterPond', vertexColors: true, transparent: false }), {
        chunks: {
          vertexPars: WATER_PARS,
          vertexPosition: WATER_VERTEX,
          fragmentPars: WATER_FRAGMENT_PARS,
          fragmentColor: waterColour('smoothstep(0.1, 0.45, vColor.a)', pondFoam([pondShallow.r, pondShallow.g, pondShallow.b])),
        },
      })
    }
    return pondMaterial
  }

  const group = new THREE.Group()
  group.name = 'water'
  scene.add(group)

  const col2 = new THREE.Color()
  const bodies = pools.map(pool => {
    const mesh = buildSurface(pool)
    group.add(mesh)
    return { id: pool.record.id, kind: pool.record.kind, level: pool.level, record: pool.record, polygon: pool.polygon, mesh }
  })

  function buildSurface(pool) {
    const { polygon, record } = pool
    const y = pool.level
    // pool.mouth / levelAt come from ground.js when the corridor terrain is loaded
    const pond = record.kind === 'pond'
    const cell = record.kind === 'sea' && record.id === 'sea' ? 16 : pond ? POND_CELL : 8
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const [x, z] of polygon) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z)
    }
    x0 = Math.floor((x0 - SHORE_REACH) / cell) * cell
    z0 = Math.floor((z0 - SHORE_REACH) / cell) * cell
    const nx = Math.ceil((x1 + SHORE_REACH - x0) / cell)
    const nz = Math.ceil((z1 + SHORE_REACH - z0) / cell)
    const row = nx + 1
    const sd = new Float32Array(row * (nz + 1))
    for (let iz = 0; iz <= nz; iz++) {
      for (let ix = 0; ix <= nx; ix++) sd[iz * row + ix] = signedDistance(polygon, x0 + ix * cell, z0 + iz * cell)
    }
    const colours = COLOURS[record.kind] || COLOURS.sea
    const deep = new THREE.Color(colours.deep)
    const shallow = new THREE.Color(colours.shallow)
    const reach = pond ? 8 : 26
    const positions = []
    const colors = []
    const map = new Int32Array(row * (nz + 1)).fill(-1)
    const c = new THREE.Color()
    const bank = { r: 0, g: 0, b: 0 }
    const bankNear = {}
    const vertex = i => {
      if (map[i] >= 0) return map[i]
      const ix = i % row
      const iz = (i - ix) / row
      const d = Math.max(0, -sd[i])
      const k = Math.min(1, d / reach)
      c.copy(shallow).lerp(deep, k * k * (3 - 2 * k))
      // Outside the outline the surface dives under the shore, so it never lies over low land.
      const px = x0 + ix * cell
      const pz = z0 + iz * cell
      const surface = (ground ? ground.levelAt(pool, px, pz) : y) - (sd[i] > 0 ? Math.min(2, sd[i] * 0.4) : 0)
      // The pond's waterline is where the land's own triangles cross the surface, a zigzag on the land's
      // grid. Its last metre and a half takes the bank's colour, so that line runs between matching colours
      // and the pond reads as a smooth soft edge on a fine grid of its own.
      if (pond && ground && ground.colour) {
        ground.sample(px, pz, bankNear)
        ground.colour(px, pz, surface, 0, bankNear, bank)
        const t = Math.min(1, Math.max(0, (sd[i] + POND_EDGE) / POND_EDGE))
        c.lerp(col2.setRGB(bank.r, bank.g, bank.b), t * t * (3 - 2 * t))
      }
      positions.push(px, surface, pz)
      colors.push(c.r, c.g, c.b, sd[i] > 0 ? 0 : Math.min(1, d / (pond ? 5 : 30)))
      map[i] = positions.length / 3 - 1
      return map[i]
    }
    const index = []
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * row + ix
        // a cell is kept when any corner lies inside or within the shore reach
        if (Math.min(sd[a], sd[a + 1], sd[a + row], sd[a + row + 1]) > SHORE_REACH) continue
        const va = vertex(a), vb = vertex(a + 1), vc = vertex(a + row), vd = vertex(a + row + 1)
        index.push(va, vc, vb, vb, vc, vd)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(positions.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
    geometry.setIndex(index)
    geometry.computeBoundingSphere()
    const mesh = new THREE.Mesh(geometry, materialFor(record.kind))
    mesh.name = `water-${record.id}`
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    return mesh
  }

  function bodyAt(x, z) {
    if (ground) {
      const wet = ground.waterAt(x, z)
      return wet.record && wet.sd < 0 ? wet.record : null
    }
    return ctx.route ? ctx.route.water(x, z) : null
  }

  function dispose() {
    scene.remove(group)
    for (const body of bodies) body.mesh.geometry.dispose()
    material.dispose()
    if (pondMaterial) pondMaterial.dispose()
  }

  return {
    level,
    bodies,
    material,
    bodyAt,
    /** Height of the surface at a point (flat water: its level; the sea level elsewhere). */
    heightAt(x, z) {
      const body = bodyAt(x, z)
      return body ? body.level : level
    },
    /** True where the ground lies below the surface. */
    isOver(x, z) {
      return ctx.terrain ? ctx.terrain.isWater(x, z) : Boolean(bodyAt(x, z))
    },
    dispose,
  }
}
