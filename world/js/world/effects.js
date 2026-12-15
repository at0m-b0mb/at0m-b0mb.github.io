/**
 * Small moving touches. For now: soft puffs of dust from the rear wheels on
 * the dusty Indian side of the drive (faded out by the ground's blend weight,
 * so the American streets stay clean), and a light spray when the car meets
 * water ('vehicle:water'). One Points cloud, a fixed pool, no allocation per
 * frame; the tier's `particles` setting scales the emission.
 *
 * Api: puffs (the pool size), update, setQuality, dispose.
 */
import * as THREE from 'three'

const POOL = 96
const LIFE = 1.3
const DUST = new THREE.Color('#e3cfa8')
const SPRAY = new THREE.Color('#f4f6f2')

const VERTEX = /* glsl */ `
attribute float aAge;
attribute float aSize;
attribute vec3 aColor;
varying float vAge;
varying vec3 vColor;
#include <fog_pars_vertex>
void main() {
  vAge = aAge;
  vColor = aColor;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = aSize * (1.0 + aAge * 2.2) * (300.0 / -mvPosition.z);
  #include <fog_vertex>
}`

const FRAGMENT = /* glsl */ `
varying float vAge;
varying vec3 vColor;
#include <fog_pars_fragment>
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float d = length(p);
  if (d > 0.5 || vAge >= 1.0) discard;
  float alpha = (1.0 - smoothstep(0.15, 0.5, d)) * (1.0 - vAge) * 0.32;
  gl_FragColor = vec4(vColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { scene } = ctx.renderer
  const positions = new Float32Array(POOL * 3)
  const velocities = new Float32Array(POOL * 3)
  const ages = new Float32Array(POOL).fill(1)
  const sizes = new Float32Array(POOL)
  const colors = new Float32Array(POOL * 3)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('aAge', new THREE.BufferAttribute(ages, 1))
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  const material = new THREE.ShaderMaterial({
    name: 'Puffs',
    uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: true,
  })
  const points = new THREE.Points(geometry, material)
  points.name = 'effects-puffs'
  points.frustumCulled = false
  scene.add(points)

  let rate = ctx.quality ? ctx.quality.settings.particles : 1
  let next = 0
  let carry = 0
  const _right = new THREE.Vector3()
  const _forward = new THREE.Vector3()

  function emit(x, y, z, vx, vy, vz, size, color) {
    const i = next
    next = (next + 1) % POOL
    positions[i * 3] = x
    positions[i * 3 + 1] = y
    positions[i * 3 + 2] = z
    velocities[i * 3] = vx
    velocities[i * 3 + 1] = vy
    velocities[i * 3 + 2] = vz
    ages[i] = 0
    sizes[i] = size
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }

  function update(dt) {
    const vehicle = ctx.vehicle
    const terrain = ctx.terrain
    if (vehicle && vehicle.object && terrain && terrain.biomeAt && rate > 0) {
      const speed = Math.abs(vehicle.speed || 0)
      const p = vehicle.position
      const india = 1 - (ctx.region && ctx.region.w ? ctx.region.w.road || 0 : 0)
      const wanted = speed > 3 ? india * rate * Math.min(1, (speed - 3) / 8) * 14 : 0
      // Capped at the pool: a speed that ever read as huge or infinite must not spin the loop below for ever.
      carry = Number.isFinite(wanted) ? Math.min(carry + wanted * dt, POOL) : 0
      if (carry >= 1) {
        _right.set(1, 0, 0).applyQuaternion(vehicle.object.quaternion)
        _forward.set(0, 0, 1).applyQuaternion(vehicle.object.quaternion)
        while (carry >= 1) {
          carry -= 1
          const side = Math.random() < 0.5 ? -0.75 : 0.75
          const back = -1.4
          const x = p.x + _right.x * side + _forward.x * back
          const z = p.z + _right.z * side + _forward.z * back
          emit(x, terrain.heightAt(x, z) + 0.25, z, (Math.random() - 0.5) * 0.6, 0.35 + Math.random() * 0.3, (Math.random() - 0.5) * 0.6, 0.9 + Math.random() * 0.6, DUST)
        }
      }
    }
    for (let i = 0; i < POOL; i++) {
      if (ages[i] >= 1) continue
      ages[i] = Math.min(1, ages[i] + dt / LIFE)
      positions[i * 3] += velocities[i * 3] * dt
      positions[i * 3 + 1] += velocities[i * 3 + 1] * dt
      positions[i * 3 + 2] += velocities[i * 3 + 2] * dt
      velocities[i * 3 + 1] *= 0.97
    }
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.aAge.needsUpdate = true
    geometry.attributes.aSize.needsUpdate = true
    geometry.attributes.aColor.needsUpdate = true
  }

  const offWater = ctx.events.on('vehicle:water', detail => {
    const p = (detail && detail.position) || (ctx.vehicle && ctx.vehicle.position)
    if (!p) return
    for (let k = 0; k < 12 * rate; k++) {
      const a = (k / 12) * Math.PI * 2
      emit(p.x, p.y, p.z, Math.cos(a) * 1.6, 1.5 + Math.random(), Math.sin(a) * 1.6, 1.4, SPRAY)
    }
  })

  function setQuality(quality) {
    rate = quality.settings.particles ?? 1
  }

  function dispose() {
    offWater()
    scene.remove(points)
    geometry.dispose()
    material.dispose()
  }

  return { puffs: POOL, update, setQuality, dispose }
}
