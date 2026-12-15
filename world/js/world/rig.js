/**
 * One drivable vehicle, loaded as a rig that vehicle.js drives. No physics lives here.
 *
 * This is the Runabout's loader, generalised: any pack whose asset follows
 * dev/contracts/GARAGE-NODES.md loads through it, so the garage can swap cars and
 * drivers at runtime. runabout.js is a thin wrapper that asks for the hero pack.
 *
 * The node contract (dev/contracts/GARAGE-NODES.md):
 *   <CarName>      root, origin on the ground under the middle of the car; extras carry ride_height,
 *                  seat_x_right / seat_x_left, swap_seconds, swap_hop and the handling numbers
 *     Wheel_FL..RR groups centred on the axle, axle along X, free to spin and (front) to steer.
 *                  A three-wheeler names its single front wheel Wheel_FL and leaves Wheel_FR out.
 *     Knuckle_FL/FR the steering knuckles behind the front wheels: they follow the wheel
 *     Column       steering column on its rail; slides with the driver at the Swap
 *       SteeringWheel  child of the column, tilted with it: turns about its disc normal
 *     col_box_01/02 collider proxies
 *     anchor_seat_r / _l, anchor_camera_chase, anchor_light_01 / _02, anchor_deck_01..05
 *   Driver<Id>     one welded figure plus the parts Head, Arm_R, Arm_L, Backpack; origin where it
 *                  meets the seat anchor. It may live in another pack (the cast).
 *
 * The model's origin is on the ground, the physics body's origin is rideHeight above it, so the whole
 * model hangs rideHeight lower than the body origin. Wheels and knuckles are handed back to vehicle.js,
 * which moves them with the suspension.
 *
 * Wind: canopies, valances and pennants are Cloth with a per-vertex _wind weight, so the shared Cloth
 * material already ripples them. The lamps are the one thing a car owns: its Glow meshes get a material
 * of their own so the headlamps can brighten towards dusk without lighting every window in the world.
 */
import * as THREE from 'three'

const WHEELS = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR']
const REAR_WHEELS = ['Wheel_RL', 'Wheel_RR']
const KNUCKLES = ['Knuckle_FL', 'Knuckle_FR']
const FALLBACK = { seatXRight: -0.3, seatXLeft: 0.3, swapSeconds: 0.8, swapHop: 0.08, steerRatio: 1.7, steerMax: 1.0 }

const _box = new THREE.Box3()
const _size = new THREE.Vector3()
const _centre = new THREE.Vector3()

function smoothstep01(t) {
  return t * t * (3 - 2 * t)
}

/** The axis of a mesh's smallest extent, in the mesh's own space: the normal of a disc. */
function thinAxis(mesh) {
  mesh.geometry.computeBoundingBox()
  mesh.geometry.boundingBox.getSize(_size)
  if (_size.x <= _size.y && _size.x <= _size.z) return new THREE.Vector3(1, 0, 0)
  return _size.y <= _size.z ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)
}

/** A soft pool of light for the road ahead of the lamps: a radial falloff drawn once on a small canvas. */
function poolTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const g = canvas.getContext('2d')
  g.translate(64, 40)
  g.scale(1, 1.9)
  const gradient = g.createRadialGradient(0, 0, 4, 0, 0, 62)
  gradient.addColorStop(0, 'rgb(255,255,255)')
  gradient.addColorStop(0.35, 'rgb(150,150,150)')
  gradient.addColorStop(0.7, 'rgb(40,40,40)')
  gradient.addColorStop(1, 'rgb(0,0,0)')
  g.fillStyle = gradient
  g.fillRect(-64, -40, 128, 256)
  // no hard edge where the patch starts under the bonnet
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalCompositeOperation = 'multiply'
  const lead = g.createLinearGradient(0, 0, 0, 48)
  lead.addColorStop(0, 'rgb(0,0,0)')
  lead.addColorStop(1, 'rgb(255,255,255)')
  g.fillStyle = lead
  g.fillRect(0, 0, 128, 48)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/**
 * @param {object} ctx
 * @param {{ rideHeight: number }} options the physics body's height above the ground at rest
 * @returns {Promise<object>} the rig; rejects when the pack cannot be loaded
 */
/**
 * The handling numbers a vehicle pack carries on its root, mapped onto vehicle.js's tuning.
 * Only keys the pack actually sets are returned, so everything else keeps the Runabout's value.
 * The names on the left are the contract (dev/contracts/GARAGE-NODES.md); the right-hand side is
 * the tuning key. Anything that is not a finite number is ignored rather than trusted.
 * @param {object} extras a kit root's userData
 * @returns {object} a partial tuning
 */
export function tuningFromExtras(extras = {}) {
  const map = {
    mass: 'mass',
    ride_height: 'rideHeight',
    wheel_radius: 'wheelRadius',
    wheelbase: 'wheelbase',
    track: 'track',
    top_speed: 'topSpeed',
    boost_speed: 'boostSpeed',
    acceleration: 'acceleration',
    grip: 'grip',
    suspension_rest: 'suspensionRest',
    suspension_travel: 'suspensionTravel',
    suspension_stiffness: 'suspensionStiffness',
    steer_max: 'maxSteer',
  }
  const out = {}
  for (const [from, to] of Object.entries(map)) {
    const value = Number(extras[from])
    if (Number.isFinite(value) && value > 0) out[to] = value
  }
  // A heavier car wants more of everything that holds it up and turns it; these are not authored per pack.
  if (out.mass) {
    const k = out.mass / 520
    out.suspensionMaxForce = Math.round(14000 * k)
    out.inertia = { pitch: Math.round(330 * k), yaw: Math.round(340 * k), roll: Math.round(190 * k) }
    out.driftAssist = Math.round(14000 * k)
    out.uprightStiffness = Math.round(2600 * k)
    out.uprightDamping = Math.round(520 * k)
    out.airUprightStiffness = Math.round(4200 * k)
    out.airUprightDamping = Math.round(900 * k)
    out.impactImpulse = Math.round(260 * k)
  }
  // Acceleration under boost and in reverse follows the forward figure, as the Runabout's does.
  if (out.acceleration) {
    out.boostAcceleration = Math.round(out.acceleration * 1.29 * 10) / 10
    out.reverseAcceleration = Math.round(out.acceleration * 0.7 * 10) / 10
  }
  if (out.topSpeed) out.reverseSpeed = Math.round(out.topSpeed * 0.43 * 10) / 10
  // A low, light car can be kept on its wheels with less; a tall one needs its centre of mass lower still.
  if (out.rideHeight) out.centerOfMassY = -Math.max(0.2, out.rideHeight * 0.46)
  return out
}

export async function loadRig(ctx, { rideHeight, pack, car: carName, label, driverPack, driver: driverName }) {
  await ctx.assets.load(pack, { label: label || carName.toLowerCase() })
  const car = ctx.assets.kit(carName)
  if (!car) throw new Error(`rig: the pack ${pack} holds no asset named "${carName}"`)
  if (driverPack && driverPack !== pack) await ctx.assets.load(driverPack, { label: 'cast' })
  const driver = ctx.assets.kit(driverName)
  if (!driver) throw new Error(`rig: no driver named "${driverName}"`)
  const extras = car.userData || {}
  const num = (value, fallback) => (Number.isFinite(Number(value)) && value !== undefined ? Number(value) : fallback)
  const seatXRight = num(extras.seat_x_right, FALLBACK.seatXRight)
  const seatXLeft = num(extras.seat_x_left, FALLBACK.seatXLeft)
  const swapSeconds = num(extras.swap_seconds, FALLBACK.swapSeconds)
  const swapHop = num(extras.swap_hop, FALLBACK.swapHop)

  const named = name => {
    const node = car.getObjectByName(name)
    if (!node) throw new Error(`${carName}: the model has no node "${name}"`)
    return node
  }
  const optional = name => car.getObjectByName(name) || null

  // A three-wheeler names its single front wheel Wheel_FL and leaves Wheel_FR out. vehicle.js always wants
  // four wheel nodes, so the missing one becomes an empty group at the same place: apply() then puts both
  // front rays on the centre line (tuning.frontTrack = 0) and halves what each front spring carries.
  const threeWheeler = Number(extras.wheel_count) === 3 || !car.getObjectByName('Wheel_FR')

  // ---- colliders: the proxies say how big the car is; they are not drawn
  const dims = { body: null, canopy: null }
  for (const [key, name] of [['body', 'col_box_01'], ['canopy', 'col_box_02']]) {
    const node = car.getObjectByName(name)
    if (!node) continue
    _box.setFromObject(node)
    _box.getSize(_size)
    _box.getCenter(_centre)
    // body-origin space: the model hangs rideHeight below the body origin
    dims[key] = { half: { x: _size.x / 2, y: _size.y / 2, z: _size.z / 2 }, centre: { x: _centre.x, y: _centre.y - rideHeight, z: _centre.z } }
    node.parent.remove(node)
  }
  for (const name of ['col_box_01_1', 'col_box_02_1']) car.getObjectByName(name)?.removeFromParent()

  // ---- wheels, knuckles
  let wheels
  if (threeWheeler) {
    const front = named('Wheel_FL')
    const phantom = new THREE.Group()
    phantom.name = 'Wheel_FR_phantom'
    phantom.position.copy(front.position)
    front.parent.add(phantom)
    wheels = [front, phantom, ...REAR_WHEELS.map(named)]
  } else {
    wheels = WHEELS.map(named)
  }
  const knuckles = KNUCKLES.map(optional).filter(Boolean)

  // ---- anchors by name (anchor_seat_r is also reachable as 'seat_r')
  const anchors = new Map()
  car.traverse(node => {
    if (node.name.startsWith('anchor_')) anchors.set(node.name.slice(7), node)
  })
  const seatR = anchors.get('seat_r')
  const seatL = anchors.get('seat_l')
  if (!seatR || !seatL) throw new Error(`${carName}: the model has no seat anchors`)

  // ---- the driver and the column: the two parts that change sides
  const column = named('Column')
  const steeringWheel = named('SteeringWheel')
  driver.position.copy(seatR.position)
  driver.position.y += num(driver.userData && driver.userData.seat_z_offset, 0)
  car.add(driver)
  const head = driver.getObjectByName('Head')
  const backpack = driver.getObjectByName('Backpack')
  const bags = backpack ? backpack.position.x : 0
  const columnY = column.position.y
  const driverY = seatR.position.y

  // The wheel turns about the normal of its disc, the way that points at the driver (towards the rear),
  // so a positive angle is anticlockwise from the seat: a left turn.
  const wheelMesh = steeringWheel.children.find(child => child.isMesh)
  const wheelBase = steeringWheel.quaternion.clone()
  let wheelAxis = wheelMesh ? thinAxis(wheelMesh) : new THREE.Vector3(0, 1, 0)
  if (wheelAxis.clone().applyQuaternion(wheelBase).z > 0) wheelAxis.negate()
  const wheelSpin = new THREE.Quaternion()

  // ---- lamps: the car's Glow meshes get their own material
  const lampMaterial = ctx.materials.get('Glow').clone()
  lampMaterial.name = 'GlowLamp'
  const shared = ctx.materials.get('Glow')
  car.traverse(node => {
    if (node.isMesh && node.material === shared) node.material = lampMaterial
  })
  // The light on the road: one soft additive patch in front of the lamps, visible only as the lamps come up.
  const poolMap = poolTexture()
  const beamMaterial = new THREE.MeshBasicMaterial({
    name: 'LampPool',
    map: poolMap,
    color: new THREE.Color(1.0, 0.82, 0.5),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
  const beamGeo = new THREE.PlaneGeometry(4.6, 9.5)
  beamGeo.rotateX(-Math.PI / 2)
  const beams = new THREE.Mesh(beamGeo, beamMaterial)
  beams.name = 'headlamp-pool'
  const lampA = anchors.get('light_01')
  beams.position.set(0, 0.06, (lampA ? lampA.position.z : 1.1) + 4.1)
  beams.renderOrder = 5
  beams.frustumCulled = false
  beams.visible = false
  car.add(beams)

  car.position.set(0, -rideHeight, 0)
  car.traverse(node => {
    if (node.isMesh) {
      node.castShadow = node.castShadow || node.material.name !== 'GlowLamp'
      node.receiveShadow = true
    }
  })

  // ---- the chase anchor, converted from the model's authoring frame
  const chaseNode = anchors.get('camera_chase')
  const chase = chaseNode
    ? {
        position: chaseNode.position.clone(),
        // the extras are in the authoring frame (x, y toward the rear, z up)
        look: new THREE.Vector3(num(chaseNode.userData.look_x, 0), num(chaseNode.userData.look_z, 0.75), -num(chaseNode.userData.look_y, -0.6)),
        lensMm: num(chaseNode.userData.lens_mm, 35),
      }
    : null

  // ---- animation state
  const state = { seat: 'right', t: 0, target: 0, steering: 0, night: 0 }

  function applySeat() {
    const k = smoothstep01(state.t)
    const x = seatXRight + (seatXLeft - seatXRight) * k
    const hop = swapHop * Math.sin(Math.PI * state.t)
    driver.position.x = x
    driver.position.y = driverY + hop
    column.position.x = x
    column.position.y = columnY + hop
    if (backpack) backpack.position.x = bags - (x - seatXRight)
  }

  /**
   * Which side the Driver and the Column sit on.
   * @param {'left'|'right'} side
   * @param {{ instant?: boolean }} [options] true: no slide
   * @returns {boolean} true when the side changed
   */
  function setSeat(side, { instant = false } = {}) {
    const next = side === 'left' ? 'left' : 'right'
    const changed = next !== state.seat
    state.seat = next
    state.target = next === 'left' ? 1 : 0
    if (instant) {
      state.t = state.target
      applySeat()
    }
    return changed
  }

  /**
   * @param {number} dt seconds
   * @param {{ steer: number, night: number }} input steer: the front wheels' angle in radians, positive to the left;
   *        night: 0 daylight .. 1 lamps at full
   */
  function update(dt, { steer, night }) {
    if (state.t !== state.target) {
      const step = dt / Math.max(0.05, swapSeconds)
      state.t = state.t < state.target ? Math.min(state.target, state.t + step) : Math.max(state.target, state.t - step)
      applySeat()
    }
    // the steering wheel follows the front wheels, with a little lag so it reads as a hand on it
    state.steering += (steer - state.steering) * (1 - Math.exp(-dt * 14))
    const angle = THREE.MathUtils.clamp(state.steering * FALLBACK.steerRatio, -FALLBACK.steerMax, FALLBACK.steerMax)
    steeringWheel.quaternion.copy(wheelBase).multiply(wheelSpin.setFromAxisAngle(wheelAxis, angle))
    if (head) head.rotation.y = THREE.MathUtils.clamp(state.steering * 0.7, -0.45, 0.45)

    if (Math.abs(night - state.night) > 0.002) {
      state.night = night
      lampMaterial.color.setScalar(1.0 + 1.5 * night)
      beamMaterial.opacity = Math.min(0.75, night * 0.85)
      beams.visible = night > 0.02
    }
  }

  applySeat()

  function dispose() {
    lampMaterial.dispose()
    beamMaterial.dispose()
    beamGeo.dispose()
    poolMap.dispose()
  }

  return {
    root: car,
    name: carName,
    extras,
    threeWheeler,
    driver,
    column,
    steeringWheel,
    head,
    wheels,
    knuckles,
    anchors,
    dims,
    chase,
    seatX: { right: seatXRight, left: seatXLeft },
    swapSeconds,
    state,
    setSeat,
    update,
    dispose,
  }
}
