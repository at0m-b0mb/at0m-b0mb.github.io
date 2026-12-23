/**
 * The Runabout: a Rapier raycast vehicle drawn with the hero pack's car and
 * Driver (world/runabout.js builds the visual rig), with grey-box placeholders
 * only when the pack cannot be loaded.
 *
 * Model space: the vehicle faces +Z, its left side is +X, wheels are ordered
 * front-left, front-right, rear-left, rear-right. The rigid-body origin is the
 * centre of the lower body box, rideHeight above the ground at rest.
 *
 * fixedUpdate() turns input into steering, engine and brake values and runs
 * the wheel rays; update() reads the interpolated pose and animates the
 * wheels, the steering wheel, the Driver's seat and the headlamps.
 *
 * The lane swap (plan 3.6 and 6.2): India drives on the left with the wheel on
 * the right, the USA the other way. Once the car's s along the road passes
 * layout.lanes.swapS (with a few metres of play) the Driver and the Column
 * slide across the bench in 0.8 s, and back when it drives home.
 *
 * Events emitted: 'vehicle:impact' { impulse, position }, 'vehicle:water' { position },
 * 'vehicle:reset' { reason, position } with reason 'manual', 'flipped', 'fell'
 * or 'sunk', 'vehicle:teleport' { position, heading } and
 * 'lanes:swap' { side: 'left'|'right' (the side of the road traffic keeps),
 * seat: 'left'|'right' (where the Driver now sits), s, instant }.
 */
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { GROUPS } from '../core/physics.js'
import { loadRunabout } from './runabout.js'
import { loadRig, tuningFromExtras } from './rig.js'

/** Everything that shapes how the car feels. Exposed as api.tuning; apply() pushes edits to Rapier. */
const TUNING = {
  mass: 520,
  // Low centre of mass (metres below the body origin) and generous roll inertia keep it on its wheels.
  centerOfMassY: -0.27,
  inertia: { pitch: 330, yaw: 340, roll: 190 },
  linearDamping: 0.03,
  angularDamping: 0.7,

  wheelbase: 1.7,
  track: 1.2,
  frontTrack: null, // null: the same as track. 0 puts both front rays on the centre line (a three-wheeler)
  wheelRadius: 0.3,
  wheelWidth: 0.22,
  rideHeight: 0.58, // body origin above the ground at rest

  suspensionRest: 0.3,
  suspensionTravel: 0.22,
  suspensionStiffness: 30,
  suspensionCompression: 2.6,
  suspensionRelaxation: 3.8,
  suspensionMaxForce: 14000,

  grip: 1.7,
  rearGripOnHandbrake: 0.75,
  gripRecovery: 3.5, // per second, back to full grip after a handbrake slide

  topSpeed: 14,
  boostSpeed: 19,
  reverseSpeed: 6,
  acceleration: 8.5,
  boostAcceleration: 11,
  reverseAcceleration: 6,
  powerBand: 0.6, // fraction of top speed with full acceleration

  maxSteer: 0.56,
  lateralGrip: 9.5, // m/s^2 the steering may ask for at speed
  steerRate: 2.6, // rad/s towards the target
  steerReturnRate: 4.2, // rad/s back to centre
  driftSteer: 1.3, // extra steering authority while the handbrake is held

  serviceBrake: 13, // m/s^2
  handbrakeRear: 5,
  handbrakeFront: 3.5,
  handbrakeDrive: 0.45, // share of the engine that still reaches the front wheels
  coastBrake: 2,
  parkBrake: 14,
  parkSpeed: 0.6,
  parkStiffness: 25, // 1/s^2: pull back to the spot where the car came to rest

  // Past this slip angle (radians) a yaw torque turns the nose back towards the direction of travel,
  // so a slide can be held and does not wind up into a spin.
  driftSlip: 0.3,
  driftAssist: 14000, // N m per radian beyond it

  uprightStiffness: 2600, // N m per radian of tilt, wheels on the ground
  uprightDamping: 520,
  airUprightStiffness: 4200,
  airUprightDamping: 900,

  waterDrag: 2.2, // 1/s of extra damping per metre of water over the wheels
  sinkDepth: 0.9, // wheels this far under the sea for sinkSeconds: back to dry land
  sinkSeconds: 1.2,

  flipSeconds: 2.5,
  fallY: -6,
  impactImpulse: 260, // N s in one step before a hit is worth an event (resting weight is about 85)
}

const WHEEL_SIDE = [1, -1, 1, -1]
const WHEEL_END = [1, 1, -1, -1]
const FRONT = [0, 1]
const REAR = [2, 3]
const BODY_SIZE = { x: 1.4, y: 0.62, z: 2.6 }
const SAFE_INTERVAL = 0.25
const PARK_SLACK = 0.3 // pushed further than this from its parking spot, the car parks anew where it is
const NEUTRAL = Object.freeze({ throttle: 0, steer: 0, brake: false, boost: false, reset: false })
/** While the driver is out walking (onfoot.js) the car stands with its brakes on and hears nothing. */
const PARKED = Object.freeze({ throttle: 0, steer: 0, brake: true, boost: false, reset: false })
const SUSPENSION_DOWN = Object.freeze({ x: 0, y: -1, z: 0 })
// With this axle the controller's forward is +Z and a positive steering angle turns left.
const AXLE = Object.freeze({ x: -1, y: 0, z: 0 })

/** A car set down lands on a solid this far (metres) above the ground at most; anything higher is overhead. */
const LAND_REACH = 5
const COLORS = { body: '#efe6d3', trim: '#c9a227', tyre: '#2a2622', hub: '#d8cfbd', lamp: '#fff1c9' }
const DEFAULT_DRIVER = 'Driver'

const _rotation = new THREE.Quaternion()
const _forward = new THREE.Vector3()
const _up = new THREE.Vector3()
const _right = new THREE.Vector3()
const _velocity = new THREE.Vector3()
const _angular = new THREE.Vector3()
const _torque = new THREE.Vector3()
const _point = new THREE.Vector3()
const _hold = new THREE.Vector3()
const _yaw = new THREE.Quaternion()
const _axisY = new THREE.Vector3(0, 1, 0)

function approach(value, target, maxDelta) {
  return value + Math.max(-maxDelta, Math.min(maxDelta, target - value))
}

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const RAPIER = ctx.RAPIER
  const tuning = structuredClone(TUNING)
  const seaLevel = ctx.config.world.seaLevel
  const gravityY = ctx.config.physics.gravity.y
  const requested = ctx.config.flags.at
  const spawn = (requested && (requested.site ? arrival(requested.site) : requested)) || ctx.layout.spawn || { x: 0, z: 0, heading: 0 }

  /**
   * Where a visitor is set down at a site: the plan's `arrive` pose, else the
   * centre of the site's zone, facing the site when the zone was moved away from it.
   * @returns {{ x: number, z: number, heading: number }|null} null for an unknown site
   */
  function arrival(siteId) {
    const site = (ctx.layout.sites || []).find(entry => entry.id === siteId)
    if (!site) return null
    const at = site.arrive || (ctx.zones && ctx.zones.get(siteId)) || site
    const facing = at.x === site.x && at.z === site.z ? 0 : Math.atan2(site.x - at.x, site.z - at.z)
    return { x: at.x, z: at.z, heading: at.heading ?? facing }
  }

  // ---------------------------------------------------------------- visuals

  const object = new THREE.Group()
  object.name = 'vehicle'
  const bodyPivot = new THREE.Group()
  bodyPivot.name = 'vehicle-body'
  object.add(bodyPivot)
  ctx.renderer.scene.add(object)

  // The real car comes first: its size fits the colliders and its wheels the suspension. A pack that
  // will not load leaves the grey-box placeholder in its place and the game still plays.
  let rig = null
  try {
    rig = await loadRunabout(ctx, { rideHeight: tuning.rideHeight })
  } catch (error) {
    console.warn('vehicle: the Runabout could not be loaded, using the placeholder', error)
  }
  const placeholder = rig ? { body: new THREE.Group(), wheels: WHEEL_SIDE.map(() => new THREE.Group()), geometries: [] } : buildPlaceholder()
  bodyPivot.add(placeholder.body)

  const wheels = WHEEL_SIDE.map((side, i) => {
    const wheelObject = placeholder.wheels[i]
    object.add(wheelObject)
    return {
      object: wheelObject,
      steer: 0,
      spin: 0,
      compression: 0,
      contact: false,
      contactPoint: new THREE.Vector3(),
      // Not part of the contract: where the wheel hangs and how its spring moved this step.
      anchor: new THREE.Vector3((side * tuning.track) / 2, 0, (WHEEL_END[i] * tuning.wheelbase) / 2),
      length: tuning.suspensionRest,
      previousLength: tuning.suspensionRest,
    }
  })

  function buildPlaceholder() {
    const matte = ctx.materials.get('Matte')
    const tint = ctx.materials.tint
    const body = new THREE.Group()

    const shell = new THREE.Mesh(tint(new RoundedBoxGeometry(BODY_SIZE.x, BODY_SIZE.y, BODY_SIZE.z, 4, 0.16), COLORS.body), matte)
    const cabin = new THREE.Mesh(new RoundedBoxGeometry(1.18, 0.5, 1.25, 4, 0.14), ctx.materials.get('Glass'))
    cabin.position.set(0, 0.5, -0.22)
    const roof = new THREE.Mesh(tint(new RoundedBoxGeometry(1.24, 0.09, 1.31, 3, 0.04), COLORS.body), matte)
    roof.position.set(0, 0.76, -0.22)
    const stripe = new THREE.Mesh(tint(new THREE.BoxGeometry(BODY_SIZE.x + 0.02, 0.06, BODY_SIZE.z - 0.5), COLORS.trim), matte)
    stripe.position.y = -0.1
    const lampGeometry = tint(new THREE.BoxGeometry(0.26, 0.12, 0.05), COLORS.lamp)
    const lamps = [-0.42, 0.42].map(x => {
      const lamp = new THREE.Mesh(lampGeometry, ctx.materials.get('Glow'))
      lamp.position.set(x, 0.06, BODY_SIZE.z / 2)
      return lamp
    })
    body.add(shell, cabin, roof, stripe, ...lamps)
    for (const mesh of [shell, cabin, roof, stripe]) {
      mesh.castShadow = true
      mesh.receiveShadow = true
    }

    const tyreGeometry = tint(new THREE.CylinderGeometry(tuning.wheelRadius, tuning.wheelRadius, tuning.wheelWidth, 24), COLORS.tyre)
    tyreGeometry.rotateZ(Math.PI / 2)
    // An off-centre bar on the hub makes the spin readable.
    const hubGeometry = tint(new THREE.BoxGeometry(tuning.wheelWidth + 0.02, tuning.wheelRadius * 1.3, 0.09), COLORS.hub)
    const placeholderWheels = WHEEL_SIDE.map(() => {
      const wheel = new THREE.Group()
      const tyre = new THREE.Mesh(tyreGeometry, matte)
      const hub = new THREE.Mesh(hubGeometry, matte)
      tyre.castShadow = true
      hub.castShadow = true
      wheel.add(tyre, hub)
      return wheel
    })
    return { body, wheels: placeholderWheels, geometries: [shell.geometry, cabin.geometry, roof.geometry, stripe.geometry, lampGeometry, tyreGeometry, hubGeometry] }
  }

  /** The grey box is only a stand-in: once a real car has taken its place, its geometry goes too. */
  function disposePlaceholder() {
    for (const geometry of placeholder.geometries) geometry.dispose()
    placeholder.geometries.length = 0
  }

  // ---------------------------------------------------------------- physics

  function groundAt(x, z) {
    if (ctx.terrain) return ctx.terrain.heightAt(x, z)
    const hit = ctx.physics.raycastDown(x, z)
    return hit ? hit.y : 0
  }

  object.position.set(spawn.x, landingAt(spawn.x, spawn.z) + tuning.rideHeight + 0.05, spawn.z)
  object.quaternion.setFromAxisAngle(_axisY, spawn.heading)

  // Colliders from the model's own proxies (col_box_01: the hull, col_box_02: the plate over the canopy).
  const hull = rig && rig.dims.body ? rig.dims.body : { half: { x: BODY_SIZE.x / 2, y: BODY_SIZE.y / 2, z: BODY_SIZE.z / 2 }, centre: { x: 0, y: 0, z: 0 } }
  const roof = rig && rig.dims.canopy ? rig.dims.canopy : { half: { x: 0.52, y: 0.22, z: 0.58 }, centre: { x: 0, y: 0.5, z: -0.22 } }
  const half = hull.half
  const round = 0.12
  const handle = ctx.physics.addBody(
    object,
    RAPIER.RigidBodyDesc.dynamic()
      .setCanSleep(false)
      .setCcdEnabled(true)
      .setLinearDamping(tuning.linearDamping)
      .setAngularDamping(tuning.angularDamping)
      .setAdditionalMassProperties(
        tuning.mass,
        { x: 0, y: tuning.centerOfMassY, z: 0 },
        { x: tuning.inertia.pitch, y: tuning.inertia.yaw, z: tuning.inertia.roll },
        { x: 0, y: 0, z: 0, w: 1 }
      ),
    [
      // The colliders carry no mass of their own: the mass properties above are the whole truth.
      RAPIER.ColliderDesc.roundCuboid(half.x - round, half.y - round, half.z - round, round)
        .setTranslation(hull.centre.x, hull.centre.y, hull.centre.z)
        .setDensity(0)
        .setFriction(0.25)
        .setRestitution(0.1)
        .setCollisionGroups(GROUPS.vehicle)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(tuning.impactImpulse / ctx.config.physics.step),
      RAPIER.ColliderDesc.cuboid(roof.half.x, roof.half.y, roof.half.z)
        .setTranslation(roof.centre.x, roof.centre.y, roof.centre.z)
        .setDensity(0)
        .setFriction(0.25)
        .setCollisionGroups(GROUPS.vehicle)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(tuning.impactImpulse / ctx.config.physics.step),
    ]
  )
  const body = handle.body
  const controller = ctx.physics.world.createVehicleController(body)
  controller.setIndexForwardAxis = 2

  for (let i = 0; i < 4; i++) {
    controller.addWheel(wheels[i].anchor, SUSPENSION_DOWN, AXLE, tuning.suspensionRest, tuning.wheelRadius)
  }

  /** Push the tuning values into Rapier. Call after editing api.tuning. */
  function apply() {
    const gravity = Math.abs(ctx.config.physics.gravity.y)
    // Hang the wheels so that the body rides at rideHeight once the springs carry the weight.
    const sag = gravity / (4 * tuning.suspensionStiffness)
    const anchorY = -(tuning.rideHeight - tuning.wheelRadius) + (tuning.suspensionRest - sag)
    const frontTrack = tuning.frontTrack ?? tuning.track
    for (let i = 0; i < 4; i++) {
      const track = i < 2 ? frontTrack : tuning.track
      wheels[i].anchor.set((WHEEL_SIDE[i] * track) / 2, anchorY, (WHEEL_END[i] * tuning.wheelbase) / 2)
      controller.setWheelChassisConnectionPointCs(i, wheels[i].anchor)
      controller.setWheelRadius(i, tuning.wheelRadius)
      controller.setWheelSuspensionRestLength(i, tuning.suspensionRest)
      controller.setWheelMaxSuspensionTravel(i, tuning.suspensionTravel)
      controller.setWheelSuspensionStiffness(i, tuning.suspensionStiffness)
      controller.setWheelSuspensionCompression(i, tuning.suspensionCompression)
      controller.setWheelSuspensionRelaxation(i, tuning.suspensionRelaxation)
      controller.setWheelMaxSuspensionForce(i, tuning.suspensionMaxForce)
      controller.setWheelFrictionSlip(i, tuning.grip)
    }
    body.setLinearDamping(tuning.linearDamping)
    body.setAngularDamping(tuning.angularDamping)
    body.setAdditionalMassProperties(
      tuning.mass,
      { x: 0, y: tuning.centerOfMassY, z: 0 },
      { x: tuning.inertia.pitch, y: tuning.inertia.yaw, z: tuning.inertia.roll },
      { x: 0, y: 0, z: 0, w: 1 },
      true
    )
  }
  apply()

  // ------------------------------------------------------------------ state

  const position = new THREE.Vector3().copy(object.position)
  const velocity = new THREE.Vector3()
  const safe = { valid: false, x: 0, y: 0, z: 0, heading: 0 }
  const parked = { valid: false, x: 0, y: 0, z: 0 }
  let steerAngle = 0
  let rearGrip = 1
  let flippedFor = 0
  let sunkFor = 0
  let safeTimer = 0
  let inWater = false
  let impactCooldown = 0
  let resetRequested = false
  let lateral = 0
  let longitudinal = 0
  let leanRoll = 0
  let leanPitch = 0
  /** Nodes that ride with a wheel: { object, wheel }. */
  const followers = []
  /** What is under the visitor now. The garage reads and sets it through setVehicle(). */
  const current = { id: 'runabout', car: 'Runabout', pack: '../assets/models/world/hero.glb', driver: DEFAULT_DRIVER }
  // The lane rule under the car: traffic keeps to `side`, the Driver sits on `seat`.
  const swapS = ctx.layout.lanes ? ctx.layout.lanes.swapS : null
  const lane = { side: null, seat: null, s: 0 }
  const near = {}
  let laneTimer = 0

  const api = {
    ease: 0, // 0..1: how hard the car is asked to hold back for someone ahead
    object,
    body,
    controller,
    tuning,
    position,
    velocity,
    heading: spawn.heading,
    speed: 0,
    grounded: 0,
    wheels,
    /** The Runabout rig (null with the placeholder): driver, column, steering wheel, anchors, chase anchor. */
    rig,
    /** Where the Driver sits and which side of the road the traffic keeps: { side, seat, s }. Updated in place. */
    lane,
    /** A named anchor node of the car model without its 'anchor_' prefix ('deck_01', 'seat_l', 'light_01', ...), or null. */
    anchor: name => (rig && rig.anchors.get(name)) || null,
    apply,
    teleport,
    reset,
    setVisual,
    setVehicle,
    /** Which vehicle and driver are under the visitor right now; updated in place. */
    current,
    fixedUpdate,
    update,
    dispose,
  }

  if (rig) setVisual(rig.root, { wheels: rig.wheels, followers: rig.knuckles.map((node, i) => ({ object: node, wheel: i })) })
  trackLane(true)

  // ------------------------------------------------------------- the swap

  const LANE_PLAY = 3 // metres either side of the line before the Driver changes seats again

  /**
   * Decide which side the car is on from its place along the road. The seat changes once the car is
   * LANE_PLAY metres past the line, and changes back LANE_PLAY metres before it.
   * @param {boolean} [instant] place the Driver without sliding (a teleport, or the first frame)
   */
  function trackLane(instant = false) {
    if (!swapS || !ctx.route) return
    ctx.route.nearest(position.x, position.z, near)
    const s = near.s
    lane.s = s
    let next = lane.side
    if (next === null) next = s >= swapS ? 'after' : 'before'
    else if (instant) next = s >= swapS ? 'after' : 'before'
    else if (next === 'before' && s > swapS + LANE_PLAY) next = 'after'
    else if (next === 'after' && s < swapS - LANE_PLAY) next = 'before'
    if (next === lane.side) return
    const first = lane.side === null
    lane.side = next
    const rule = ctx.layout.lanes[next] || (next === 'after' ? 'right' : 'left')
    lane.seat = rule === 'left' ? 'right' : 'left' // the wheel sits on the side nearer the centre line
    if (rig) rig.setSeat(lane.seat, { instant: instant || first })
    if (!first) ctx.events.emit('lanes:swap', { side: rule, seat: lane.seat, s, instant })
  }

  /** Put the chassis down at a pose, at rest, with nothing left of its previous motion. */
  function place(x, y, z, heading) {
    _yaw.setFromAxisAngle(_axisY, heading)
    ctx.physics.teleport(handle, _point.set(x, y, z), _yaw, true)
    steerAngle = 0
    rearGrip = 1
    flippedFor = 0
    sunkFor = 0
    parked.valid = false
    lateral = 0
    longitudinal = 0
    velocity.set(0, 0, 0)
    position.copy(object.position)
    api.heading = heading
    api.speed = 0
    for (const wheel of wheels) {
      wheel.length = wheel.previousLength = tuning.suspensionRest
      wheel.steer = 0
    }
  }

  /**
   * Move the vehicle somewhere else, standing on the ground.
   * @param {{ x: number, z: number, heading?: number } | { site: string }} pose a point and a heading in radians,
   *        or a site id: the vehicle is set down at that site's arrival point
   * @returns {boolean} false for an unknown site or a pose without numbers
   */
  function teleport(pose) {
    const to = pose && pose.site ? arrival(pose.site) : pose
    if (!to || !Number.isFinite(to.x) || !Number.isFinite(to.z)) return false
    const heading = Number.isFinite(to.heading) ? to.heading : 0
    const y = landingAt(to.x, to.z, body) + tuning.rideHeight + 0.05
    place(to.x, y, to.z, heading)
    // Dry ground becomes the place to come back to; a drop into the sea keeps the last good one.
    if (isDry(to.x, y, to.z)) setSafe(to.x, y, to.z, heading)
    trackLane(true)
    ctx.events.emit('vehicle:teleport', { position, heading })
    return true
  }

  /**
   * Where a car set down at (x, z) comes to rest. The terrain alone is not enough: a solid standing a little
   * above it (the sandbar on the sea) is where it should land, or it is placed underneath and stuck there.
   * Anything taller than LAND_REACH above the ground (a bridge deck, an arch, a tunnel roof) counts as
   * overhead and is left alone, and the car's own colliders are never a landing place.
   */
  function landingAt(x, z, self = null) {
    const ground = groundAt(x, z)
    const hit = ctx.physics.raycastDown ? ctx.physics.raycastDown(x, z, LAND_REACH + 1, ground + LAND_REACH) : null
    if (!hit || !(hit.y > ground + 0.05) || hit.y >= ground + LAND_REACH - 0.01) return ground
    const parent = hit.collider && hit.collider.parent ? hit.collider.parent() : null
    if (parent && self && parent === self) return ground
    return hit.y
  }

  /** Body origin at (x, y, z) has its wheels on land above the sea. */
  function isDry(x, y, z) {
    return y - tuning.rideHeight > seaLevel + 0.1 && !(ctx.terrain && ctx.terrain.isWater(x, z))
  }

  function setSafe(x, y, z, heading) {
    safe.valid = true
    safe.x = x
    safe.y = y
    safe.z = z
    safe.heading = heading
    safeTimer = 0
  }

  /**
   * Back upright at the last place where all four wheels stood on dry ground
   * (the spawn point when there is none yet).
   * @param {string} [reason] 'manual', 'flipped', 'fell' or 'sunk'
   */
  function reset(reason = 'manual') {
    if (safe.valid) place(safe.x, safe.y + 0.12, safe.z, safe.heading)
    else place(spawn.x, groundAt(spawn.x, spawn.z) + tuning.rideHeight + 0.05, spawn.z, spawn.heading)
    trackLane(true)
    ctx.events.emit('vehicle:reset', { reason, position })
  }

  /**
   * Swap the visual for another model (the Runabout rig uses this itself).
   * @param {THREE.Object3D} model faces +Z, origin where the body origin should be (see rideHeight)
   * @param {{ wheels?: THREE.Object3D[], followers?: Array<{ object: THREE.Object3D, wheel: number }> }} [options]
   *        wheels: four wheel nodes in the order front-left, front-right, rear-left, rear-right, modelled
   *        with the axle along X. They are re-parented to the vehicle and keep their own x and z; the
   *        suspension drives their height, steering and spin.
   *        followers: further nodes that ride with one wheel's position and steering (the steering knuckles).
   */
  function setVisual(model, { wheels: wheelObjects, followers: followerList = [] } = {}) {
    bodyPivot.clear()
    bodyPivot.add(model)
    // The last model's followers (its steering knuckles) were moved onto the vehicle itself, so clearing the
    // body pivot does not take them away: without this they stay behind, frozen where that car's wheels were.
    for (const follower of followers) object.remove(follower.object)
    followers.length = 0
    if (!wheelObjects) return
    if (wheelObjects.length !== 4) throw new Error('vehicle.setVisual: expected four wheel nodes (FL, FR, RL, RR)')
    object.updateWorldMatrix(true, true)
    for (let i = 0; i < 4; i++) {
      object.remove(wheels[i].object)
      object.attach(wheelObjects[i])
      wheelObjects[i].rotation.set(0, 0, 0)
      wheels[i].object = wheelObjects[i]
      wheels[i].visualX = wheelObjects[i].position.x
      wheels[i].visualZ = wheelObjects[i].position.z
    }
    for (const follower of followerList) {
      object.attach(follower.object)
      follower.object.rotation.set(0, 0, 0)
      followers.push(follower)
    }
  }

  /**
   * Put another vehicle under the visitor, in place, at speed, without reloading the world.
   * The new rig is loaded BEFORE anything is torn down, so a pack that will not load leaves
   * the car that is already there untouched and the drive carries on.
   * @param {{ id: string, pack: string, car: string, driver?: string, driverPack?: string,
   *           label?: string, tuning?: object }} spec one entry of the garage catalogue
   * @returns {Promise<boolean>} true when the vehicle changed
   */
  async function setVehicle(spec) {
    if (!spec || !spec.pack || !spec.car) throw new Error('vehicle.setVehicle: a spec needs pack and car')
    const sameCar = current.car === spec.car && current.pack === spec.pack
    const sameDriver = current.driver === (spec.driver || DEFAULT_DRIVER)
    if (sameCar && sameDriver) return false

    const next = await loadRig(ctx, {
      rideHeight: Number(spec.tuning?.rideHeight ?? tuning.rideHeight),
      pack: spec.pack,
      car: spec.car,
      label: spec.label || spec.id,
      driver: spec.driver || DEFAULT_DRIVER,
      driverPack: spec.driverPack,
    })

    // From here on nothing may throw: the old car is coming out.
    const pose = { x: position.x, y: object.position.y, z: object.position.z, heading: api.heading }
    const linvel = body.linvel()
    const angvel = body.angvel()

    const previous = rig
    rig = next
    api.rig = next
    setVisual(next.root, { wheels: next.wheels, followers: next.knuckles.map((node, i) => ({ object: node, wheel: i })) })
    if (previous) previous.dispose()
    else disposePlaceholder()

    // Handling comes from the pack's own root properties, with the catalogue allowed the last word.
    Object.assign(tuning, tuningFromExtras(next.extras), spec.tuning || {})
    if (next.threeWheeler) tuning.frontTrack = 0

    // The colliders are the model's own proxies, so they have to be resized with it.
    const nextHull = next.dims.body || { half: { x: BODY_SIZE.x / 2, y: BODY_SIZE.y / 2, z: BODY_SIZE.z / 2 }, centre: { x: 0, y: 0, z: 0 } }
    const nextRoof = next.dims.canopy || nextHull
    resizeColliders(nextHull, nextRoof)

    body.setAdditionalMassProperties(
      tuning.mass,
      { x: 0, y: tuning.centerOfMassY, z: 0 },
      { x: tuning.inertia.pitch, y: tuning.inertia.yaw, z: tuning.inertia.roll },
      { x: 0, y: 0, z: 0, w: 1 },
      true
    )
    body.setLinearDamping(tuning.linearDamping)
    body.setAngularDamping(tuning.angularDamping)
    apply()

    // Put it back exactly where the last one was, still rolling, clear of the ground it now needs.
    _yaw.setFromAxisAngle(_axisY, pose.heading)
    ctx.physics.teleport(handle, { x: pose.x, y: Math.max(pose.y, groundAt(pose.x, pose.z) + tuning.rideHeight + 0.05), z: pose.z }, _yaw, false)
    body.setLinvel(linvel, true)
    body.setAngvel(angvel, true)
    for (const wheel of wheels) {
      wheel.length = tuning.suspensionRest
      wheel.previousLength = tuning.suspensionRest
    }

    current.car = spec.car
    current.pack = spec.pack
    current.driver = spec.driver || DEFAULT_DRIVER
    current.id = spec.id || spec.car
    if (lane.seat) next.setSeat(lane.seat, { instant: true })
    ctx.events.emit('vehicle:changed', { id: current.id, car: current.car, driver: current.driver })
    return true
  }

  /**
   * Resize the two body boxes in place: a new car is a different size. The shapes keep their kind
   * (a round cuboid stays a round cuboid), so only the extents, the border radius and the offset move.
   * Rapier's shape constructors are not on the default export, which is what ctx.RAPIER holds, so this
   * uses the collider setters instead.
   */
  function resizeColliders(nextHull, nextRoof) {
    const list = handle.colliders || []
    const h = nextHull.half
    const r = Math.max(0.01, Math.min(round, h.x * 0.6, h.y * 0.6, h.z * 0.6))
    if (list[0]) {
      list[0].setHalfExtents({ x: Math.max(0.02, h.x - r), y: Math.max(0.02, h.y - r), z: Math.max(0.02, h.z - r) })
      if (list[0].setRoundRadius) list[0].setRoundRadius(r)
      list[0].setTranslationWrtParent(nextHull.centre)
      list[0].setContactForceEventThreshold(tuning.impactImpulse / ctx.config.physics.step)
    }
    if (list[1]) {
      list[1].setHalfExtents({ x: nextRoof.half.x, y: nextRoof.half.y, z: nextRoof.half.z })
      list[1].setTranslationWrtParent(nextRoof.centre)
      list[1].setContactForceEventThreshold(tuning.impactImpulse / ctx.config.physics.step)
    }
  }

  const offContact = ctx.physics.onContact(contact => {
    if (contact.type !== 'force' || impactCooldown > 0) return
    if (contact.a !== handle && contact.b !== handle) return
    const impulse = contact.force * ctx.config.physics.step
    if (impulse < tuning.impactImpulse) return
    impactCooldown = 0.25
    ctx.events.emit('vehicle:impact', { impulse, position: position.clone() })
  })

  // ------------------------------------------------------------- simulation

  function fixedUpdate(h) {
    const actions = api.parked ? PARKED : ctx.input ? ctx.input.actions : NEUTRAL
    const p = body.translation()
    const r = body.rotation()
    const v = body.linvel()
    const w = body.angvel()
    _rotation.set(r.x, r.y, r.z, r.w)
    _forward.set(0, 0, 1).applyQuaternion(_rotation)
    _up.set(0, 1, 0).applyQuaternion(_rotation)
    _right.set(1, 0, 0).applyQuaternion(_rotation)
    _velocity.set(v.x, v.y, v.z)
    _angular.set(w.x, w.y, w.z)

    const speed = _velocity.dot(_forward)
    const sideSpeed = _velocity.dot(_right)
    longitudinal += ((speed - api.speed) / h - longitudinal) * 0.2
    lateral += (speed * _angular.dot(_up) - lateral) * 0.2
    api.speed = speed
    velocity.copy(_velocity)

    // Steering: the faster it goes, the less lock it gets, so a full press never asks for more grip than there is.
    const handbrake = actions.brake
    const lock = Math.min(tuning.maxSteer, Math.atan((tuning.wheelbase * tuning.lateralGrip) / Math.max(speed * speed, 0.01)))
    const target = -actions.steer * Math.min(tuning.maxSteer, lock * (handbrake ? tuning.driftSteer : 1))
    const rate = Math.abs(target) < Math.abs(steerAngle) || target * steerAngle < 0 ? tuning.steerReturnRate : tuning.steerRate
    steerAngle = approach(steerAngle, target, rate * h)

    // Engine and brakes. Brake values are impulses per step and per wheel.
    const throttle = actions.throttle
    const perWheel = (tuning.mass * h) / 4
    let engine = 0
    let frontBrake = 0
    let rearBrake = 0
    let holding = false
    if (throttle > 0 && speed > -0.5) {
      const boost = actions.boost
      const top = boost ? tuning.boostSpeed : tuning.topSpeed
      const band = Math.max(-0.35, Math.min(1, (1.04 - speed / top) / (1.04 - tuning.powerBand)))
      engine = tuning.mass * (boost ? tuning.boostAcceleration : tuning.acceleration) * throttle * band
    } else if (throttle < 0 && speed < 0.5) {
      const band = Math.max(0, Math.min(1, (1.04 + speed / tuning.reverseSpeed) / (1.04 - tuning.powerBand)))
      engine = tuning.mass * tuning.reverseAcceleration * throttle * band
    } else if (throttle !== 0) {
      frontBrake = rearBrake = tuning.serviceBrake * Math.abs(throttle) * perWheel
    } else {
      holding = Math.abs(speed) < tuning.parkSpeed && Math.abs(sideSpeed) < tuning.parkSpeed
      frontBrake = rearBrake = (holding ? tuning.parkBrake : tuning.coastBrake) * perWheel
    }
    // Someone is in the way (motion-life.js sets api.ease): let go of the engine and brake, harder the closer they are.
    if (api.ease > 0 && throttle > 0 && speed > -0.5) {
      engine = 0
      frontBrake = rearBrake = Math.max(tuning.serviceBrake * 1.25 * api.ease, speed < 0.6 ? tuning.parkBrake : 0) * perWheel
    }
    // The handbrake locks the rear wheels and lets them slide; the front pair keeps pulling.
    // Rapier ignores a wheel's brake while it has engine force, so a braked wheel gets none.
    let frontEngine = engine / 4
    let rearEngine = engine / 4
    if (handbrake) {
      frontEngine = engine * tuning.handbrakeDrive * 0.5
      rearEngine = 0
      rearBrake = Math.max(rearBrake, tuning.handbrakeRear * perWheel * 2)
      if (engine === 0) frontBrake = Math.max(frontBrake, tuning.handbrakeFront * perWheel * 2)
    }
    rearGrip = handbrake ? tuning.rearGripOnHandbrake : approach(rearGrip, 1, tuning.gripRecovery * h)

    for (const i of FRONT) {
      controller.setWheelSteering(i, steerAngle)
      controller.setWheelEngineForce(i, frontEngine)
      controller.setWheelBrake(i, frontBrake)
    }
    for (const i of REAR) {
      controller.setWheelEngineForce(i, rearEngine)
      controller.setWheelBrake(i, rearBrake)
      controller.setWheelFrictionSlip(i, tuning.grip * rearGrip)
    }

    controller.updateVehicle(h, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, GROUPS.wheelRay)

    let grounded = 0
    for (let i = 0; i < 4; i++) {
      const wheel = wheels[i]
      wheel.contact = controller.wheelIsInContact(i)
      wheel.previousLength = wheel.length
      wheel.length = wheel.contact ? controller.wheelSuspensionLength(i) : tuning.suspensionRest
      if (wheel.contact) grounded++
    }
    api.grounded = grounded

    // The brakes only cancel the speed the car already has. Parked on a slope it would gain a little in
    // every step and creep downhill. So the pull of gravity along the ground is taken out before the
    // step, and a soft spring holds the car to the spot where it came to rest.
    if (holding && grounded >= 3 && _up.y > 0.7) {
      _hold.set(parked.x - p.x, parked.y - p.y, parked.z - p.z)
      if (!parked.valid || _hold.lengthSq() > PARK_SLACK * PARK_SLACK) {
        parked.valid = true
        parked.x = p.x
        parked.y = p.y
        parked.z = p.z
        _hold.set(0, 0, 0)
      }
      _hold.addScaledVector(_up, -_hold.dot(_up)).multiplyScalar(tuning.parkStiffness)
      _hold.y -= gravityY
      _hold.addScaledVector(_up, gravityY * _up.y)
      body.applyImpulse(_hold.multiplyScalar(body.mass() * h), true)
    } else {
      parked.valid = false
    }

    // Gentle righting torque towards world up; firmer in the air so it lands on its wheels.
    const airborne = grounded === 0
    const stiffness = airborne ? tuning.airUprightStiffness : tuning.uprightStiffness
    const damping = airborne ? tuning.airUprightDamping : tuning.uprightDamping
    _torque.crossVectors(_up, _axisY).multiplyScalar(stiffness)
    _angular.addScaledVector(_up, -_angular.dot(_up))
    _torque.addScaledVector(_angular, -damping)

    // Drift assist. Model +X is the left side, so a positive side speed is a slide to the left.
    const travel = Math.hypot(speed, sideSpeed)
    if (grounded >= 2 && travel > 2) {
      const slip = Math.atan2(sideSpeed, Math.abs(speed))
      const excess = Math.max(0, Math.abs(slip) - tuning.driftSlip)
      const towardsTravel = Math.sign(slip) * (speed < 0 ? -1 : 1)
      _torque.addScaledVector(_up, towardsTravel * excess * tuning.driftAssist * Math.min(1, travel / 6))
    }
    body.applyTorqueImpulse(_torque.multiplyScalar(h), true)

    // Remember where it last stood safely, notice trouble.
    safeTimer += h
    if (grounded === 4 && _up.y > 0.85 && safeTimer >= SAFE_INTERVAL && isDry(p.x, p.y, p.z)) {
      setSafe(p.x, p.y, p.z, Math.atan2(_forward.x, _forward.z))
    }

    // Water over the wheels slows the car down; deep water sends it back to dry land.
    const depth = seaLevel - (p.y - tuning.rideHeight)
    const wet = depth > 0.15
    if (wet && !inWater) ctx.events.emit('vehicle:water', { position: new THREE.Vector3(p.x, p.y, p.z) })
    inWater = wet
    body.setLinearDamping(tuning.linearDamping + Math.max(0, Math.min(depth, 1.5)) * tuning.waterDrag)
    sunkFor = depth > tuning.sinkDepth ? sunkFor + h : 0

    if (impactCooldown > 0) impactCooldown -= h
    flippedFor = _up.y < 0.35 ? flippedFor + h : 0
    if (p.y < tuning.fallY) reset('fell')
    else if (flippedFor > tuning.flipSeconds) reset('flipped')
    else if (sunkFor > tuning.sinkSeconds) reset('sunk')
    else if (resetRequested) reset('manual')
    resetRequested = false
  }

  function update(dt) {
    if (ctx.input && ctx.input.actions.reset && !api.parked) resetRequested = true

    position.copy(object.position)
    _forward.set(0, 0, 1).applyQuaternion(object.quaternion)
    api.heading = Math.atan2(_forward.x, _forward.z)

    const alpha = ctx.loop.alpha
    const handbrake = api.parked || (ctx.input ? ctx.input.actions.brake : false)
    for (let i = 0; i < 4; i++) {
      const wheel = wheels[i]
      const length = wheel.previousLength + (wheel.length - wheel.previousLength) * alpha
      const front = i < 2
      wheel.steer = front ? steerAngle : 0
      wheel.compression = Math.min(1, Math.max(0, (tuning.suspensionRest - length) / tuning.suspensionTravel))
      // Rear wheels lock under the handbrake; a wheel in the air keeps turning.
      if (!(handbrake && !front && wheel.contact)) wheel.spin += (api.speed / tuning.wheelRadius) * dt
      const x = wheel.visualX ?? wheel.anchor.x
      const z = wheel.visualZ ?? wheel.anchor.z
      wheel.object.position.set(x, wheel.anchor.y - length, z)
      wheel.object.rotation.set(wheel.spin, wheel.steer, 0, 'YXZ')
      wheel.contactPoint.set(wheel.anchor.x, wheel.anchor.y - length - tuning.wheelRadius, wheel.anchor.z)
      object.localToWorld(wheel.contactPoint)
    }

    for (const follower of followers) {
      const wheel = wheels[follower.wheel]
      follower.object.position.copy(wheel.object.position)
      follower.object.rotation.set(0, wheel.steer, 0)
    }
    laneTimer += dt
    if (laneTimer >= 0.1) {
      laneTimer = 0
      trackLane()
    }
    if (rig) rig.update(dt, { steer: steerAngle, night: nightAmount() })

    // The body leans a little into what the chassis is doing. Cosmetic only.
    const ease = 1 - Math.exp(-dt * 8)
    leanRoll += (THREE.MathUtils.clamp(lateral * 0.006, -0.075, 0.075) - leanRoll) * ease
    leanPitch += (THREE.MathUtils.clamp(-longitudinal * 0.0045, -0.05, 0.05) - leanPitch) * ease
    bodyPivot.rotation.set(leanPitch, 0, leanRoll)
  }

  /** 0 in daylight, 1 when the lamps should be at full: a low sun, or the Times Square pocket of early evening. */
  function nightAmount() {
    let night = 0
    const mood = ctx.mood
    if (mood && mood.sunDir) night = THREE.MathUtils.clamp((0.3 - mood.sunDir.y) / 0.14, 0, 1)
    const w = ctx.region && ctx.region.w
    if (w) night = Math.max(night, (w.glow || 0) * 0.85, (w.finale || 0) * 0.3)
    return night
  }

  function dispose() {
    offContact()
    if (rig) rig.dispose()
    ctx.physics.world.removeVehicleController(controller)
    ctx.physics.remove(handle)
    ctx.renderer.scene.remove(object)
    for (const geometry of placeholder.geometries) geometry.dispose()
  }

  return api
}
