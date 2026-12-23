/**
 * Camera rig.
 *
 *   follow     the gameplay camera: behind and above its target, on critically
 *              damped springs; drag orbits, wheel and pinch zoom, and after a
 *              few seconds without input it eases back behind the target
 *   cinematic  a fixed view ({ position, target, fov }), a named one
 *              ({ preset }) or a slow orbit ({ orbit }); the establishing shot
 *              before the start gate is such an orbit
 *   free       the rig lets go of the camera (the debug tools fly it)
 *
 * Every change of mode or view can ease in over `seconds`: the rig blends from
 * the pose on screen to the live pose of the new mode. Angles follow the world
 * convention: azimuth is the heading the camera looks along (0 = +Z, growing
 * counter-clockwise seen from above), elevation its angle above the horizon.
 *
 * Framing: the subject need not sit in the middle of the picture. The follow
 * camera keeps the vehicle below the centre, so more of the way ahead shows;
 * the opening orbit keeps it above the start gate's plate; and setOffset()
 * lets an interface system move the subject out from under whatever it puts
 * on screen. This shifts the lens (a view offset), not the camera.
 *
 * With prefers-reduced-motion there is no shake, no speed effect, no swoop
 * (views cut instead of gliding) and the camera turns more slowly.
 */
import * as THREE from 'three'
import { fovForAspect } from '../core/renderer.js'
import { ZOOM_UNITS_PER_DOUBLING } from '../core/input.js'
import { createView, findSite, groundHeight, orbitPosition, resolveView } from '../core/views.js'
import { GROUPS } from '../core/physics.js'

const DEG = Math.PI / 180

/** Everything that shapes how the camera feels. Exposed as api.tuning. */
const TUNING = {
  pitch: 32 * DEG,
  distance: 11,
  frameY: -0.12, // the vehicle sits this far below the centre, as a fraction of the picture's height
  minDistance: 5.5,
  maxDistance: 28,
  minPitch: 8 * DEG,
  maxPitch: 80 * DEG,
  focusHeight: 0.9, // the look-at point above the target's origin

  lookAheadSeconds: 0.24, // the focus leads the target by this much of its velocity
  lookAheadMax: 4.5,
  referenceSpeed: 19, // m/s at which the speed effects are complete
  speedPullBack: 1.8, // metres further away at reference speed
  speedPitchDrop: 4 * DEG, // and this much flatter, to see further ahead
  speedFov: 4, // degrees wider at reference speed

  focusRate: 11, // spring rates (1/s): higher is tighter
  focusRateY: 4.5, // soft, so suspension travel does not shake the picture
  followRate: 4.2, // swinging round behind the target
  followRateReduced: 2,
  pitchRate: 3,
  zoomRate: 8,
  orbitRate: 18, // while the visitor drags
  offsetRate: 3.5, // framing changes

  dragYaw: 3.4, // radians per viewport height dragged
  dragPitch: 2.2,
  holdSeconds: 3, // the view stays where it was dragged for this long
  clearance: 1.2, // metres kept above the terrain
  // Line of sight: a ball swept from the vehicle to the wanted camera spot stops at the first static solid.
  sight: { enabled: true, radius: 0.35, skin: 0.15, minReach: 1.4, rateIn: 26, rateOut: 1.4 },
  snapDistance: 14, // a target that jumps further than this is a teleport: cut, do not chase

  // frameY lifts the vehicle clear of the start gate's plate, which sits in the middle of the window.
  // The opening: a slow circle round the car. At the courtyard house (a normal visit) it is replaced by `home`:
  // high enough to look down over the rooftops, swaying `sway` radians either side of `aim` (from the car's
  // heading) instead of circling, because the courtyard's walls stand close on the other side.
  intro: {
    distance: 15, pitch: 40 * DEG, speed: 4 * DEG, speedReduced: 1 * DEG, swoopSeconds: 2.4, frameY: 0.27,
    home: { distance: 21, pitch: 56 * DEG, aim: 10.5 * DEG, sway: 38 * DEG },
    // Arriving at a landmark (?at=liberty): its own framing, swung gently either side.
    // top: where the landmark's highest point may sit at most, in clip space (-1 bottom .. 1 top).
    landmark: { sway: 18 * DEG, top: 0.84 },
  },
  blend: { follow: 1.2, cinematic: 1.4, free: 0 },
  shake: { decay: 1.8, offset: 0.22, impulseForFull: 9000 },
}

/** In the home court the follow camera stands higher and further back, so the court and the lane beyond the gate show over the gate's walls; it eases to the normal view within 4 to 18 m of the spawn. */
const HOME_FRAMING = { from: 4, to: 18, lift: 14 * DEG, pull: 3.5 }

/** How the follow camera departs from the model's chase anchor (distance factor, extra pitch in radians, metres above its look-at point). */
const CHASE_FRAMING = { distance: 0.9, lift: 2.5 * DEG, focusRaise: 0.55 }

const _vector = new THREE.Vector3()
const _forward = new THREE.Vector3()
const _quaternion = new THREE.Quaternion()

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function wrapAngle(angle) {
  return angle - Math.PI * 2 * Math.round(angle / (Math.PI * 2))
}

/** Exact step of a critically damped spring towards a fixed target; the same at any frame rate. */
function spring(state, target, rate, dt) {
  const offset = state.x - target
  const decay = Math.exp(-rate * dt)
  const drive = state.v + rate * offset
  state.x = target + (offset + drive * dt) * decay
  state.v = (state.v - rate * drive * dt) * decay
}

function springAngle(state, target, rate, dt) {
  state.x = target + wrapAngle(state.x - target)
  spring(state, target, rate, dt)
}

function smoother(t) {
  return t * t * t * (t * (t * 6 - 15) + 10)
}

/**
 * The Runabout's model carries the art director's chase shot (anchor_camera_chase: where the camera
 * stands and what it looks at, in the car's own frame). The follow camera's distance, pitch and look-at
 * height come from it, lifted a little so the road ahead and the monuments on the horizon both show.
 * Without the model (the placeholder car) TUNING stands.
 */
function frameFromChaseAnchor(ctx, tuning) {
  const rig = ctx.vehicle && ctx.vehicle.rig
  const chase = rig && rig.chase
  if (!chase) return
  const run = Math.hypot(chase.position.x - chase.look.x, chase.position.z - chase.look.z)
  const rise = chase.position.y - chase.look.y
  if (!(run > 1) || !(rise > 0)) return
  tuning.distance = clamp(Math.hypot(run, rise) * CHASE_FRAMING.distance, tuning.minDistance, tuning.maxDistance)
  tuning.pitch = clamp(Math.atan2(rise, run) + CHASE_FRAMING.lift, tuning.minPitch, tuning.maxPitch)
  // The model's origin is on the ground; the vehicle's, rideHeight above it.
  tuning.focusHeight = Math.max(0.3, chase.look.y - ctx.vehicle.tuning.rideHeight + CHASE_FRAMING.focusRaise)
}

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const camera = ctx.renderer.camera
  const tuning = structuredClone(TUNING)
  const reduced = ctx.config.reducedMotion
  frameFromChaseAnchor(ctx, tuning)

  /** The pose a mode asks for, and the one on screen after blending. */
  const pose = { position: new THREE.Vector3(), target: new THREE.Vector3(), fov: camera.fov, frameY: 0 }
  const shown = { position: camera.position.clone(), target: new THREE.Vector3(), fov: camera.fov }
  const blend = { t: 0, seconds: 0, position: new THREE.Vector3(), target: new THREE.Vector3(), fov: camera.fov }

  // Follow state.
  const focus = { x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, z: { x: 0, v: 0 } }
  const azimuth = { x: 0, v: 0 }
  const elevation = { x: tuning.pitch, v: 0 }
  const distance = { x: tuning.distance, v: 0 }
  const goal = { yaw: 0, pitch: tuning.pitch, distance: tuning.distance }
  const targetState = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), heading: 0, speed: 0, known: false }
  const previousTarget = new THREE.Vector3()
  // Line of sight: how far along the chase ray the camera may stand, eased (null until first measured).
  const sight = { reach: null, from: new THREE.Vector3(), direction: new THREE.Vector3(), ball: null, groups: 0, rotation: { x: 0, y: 0, z: 0, w: 1 }, velocity: { x: 0, y: 0, z: 0 } }
  let hold = 0
  let primed = false

  // Cinematic state.
  const view = createView()
  const cine = { preset: null, fov: null, orbit: null, frameY: 0 }
  const scratch = [0, 0, 0]

  // Framing: where the subject sits relative to the centre, in fractions of the picture.
  const offset = { x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, userX: 0, userY: 0, appliedX: 0, appliedY: 0, appliedAspect: 0, snap: true }

  let target = ctx.vehicle ? ctx.vehicle.object : null
  let intro = false
  let trauma = 0
  let clock = 0

  const api = {
    mode: 'cinematic',
    /** What the camera looks at (the shadow rig centres on it). Updated in place. */
    focus: shown.target,
    tuning,
    get azimuth() {
      return Math.atan2(shown.target.x - shown.position.x, shown.target.z - shown.position.z)
    },
    /** Setting it turns the follow camera to a heading; it eases back after the hold time. */
    set azimuth(value) {
      goal.yaw = value
      hold = tuning.holdSeconds
    },
    get elevation() {
      return Math.asin(clamp((shown.position.y - shown.target.y) / (shown.position.distanceTo(shown.target) || 1), -1, 1))
    },
    get distance() {
      return shown.position.distanceTo(shown.target)
    },
    /** Setting it zooms the follow camera, within its limits. */
    set distance(value) {
      goal.distance = clamp(value, tuning.minDistance, tuning.maxDistance)
    },
    setTarget,
    setMode,
    setOffset,
    shake,
    lateUpdate,
    resize,
    dispose,
  }

  /**
   * The object the follow camera tracks; null leaves the camera where it is.
   * @param {THREE.Object3D|null} object
   */
  function setTarget(object) {
    target = object || null
    targetState.known = false
    primed = false
    sight.reach = null
  }

  /**
   * Switch mode or view.
   * @param {'follow'|'cinematic'|'free'} mode
   * @param {object} [options]
   * @param {number} [options.seconds] time to ease from the current picture; 0 cuts
   * @param {string} [options.preset] cinematic: a name resolveView() knows ('top', 'overview', a site id)
   * @param {number[]|THREE.Vector3} [options.position] cinematic: where the camera stands
   * @param {number[]|THREE.Vector3} [options.target] cinematic: what it looks at
   * @param {number} [options.fov] cinematic: vertical field of view in degrees
   * @param {{ center?: THREE.Vector3, distance?: number, pitch?: number, speed?: number, heading?: number }} [options.orbit]
   *        cinematic: circle a point (the follow target when no centre is given); radians and radians per second
   * @param {number} [options.frameY] cinematic: how far above the centre the subject sits, as a fraction of the picture's height
   * @returns {boolean} false when the mode or the preset is unknown
   */
  function setMode(mode, options = {}) {
    if (mode === 'cinematic') {
      if (!enterCinematic(options)) return false
    } else if (mode === 'follow') {
      primed = false
    } else if (mode !== 'free') {
      return false
    }
    startBlend(options.seconds ?? tuning.blend[mode])
    intro = false
    const previous = api.mode
    api.mode = mode
    if (previous !== mode) ctx.events.emit('camera:mode', { mode, previous })
    return true
  }

  function enterCinematic(options) {
    cine.frameY = options.frameY ?? 0
    if (options.orbit) {
      const orbit = options.orbit
      cine.orbit = {
        center: orbit.center ? new THREE.Vector3().copy(orbit.center) : null,
        distance: orbit.distance ?? tuning.intro.distance,
        pitch: orbit.pitch ?? tuning.intro.pitch,
        speed: orbit.speed ?? (reduced ? tuning.intro.speedReduced : tuning.intro.speed),
        heading: orbit.heading ?? api.azimuth,
        // sway > 0: swing back and forth about `heading` instead of going round
        sway: orbit.sway ?? 0,
        base: orbit.heading ?? api.azimuth,
        phase: 0,
      }
      cine.preset = null
      cine.fov = options.fov ?? null
      return true
    }
    if (options.preset) {
      if (!resolveView(ctx, options.preset, view)) return false
      cine.preset = options.preset
      cine.fov = view.fov
    } else if (options.position && options.target) {
      toArray(options.position, view.position)
      toArray(options.target, view.target)
      cine.preset = null
      cine.fov = options.fov ?? null
    } else {
      return false
    }
    cine.orbit = null
    return true
  }

  function startBlend(seconds) {
    blend.seconds = reduced ? 0 : Math.max(0, seconds)
    if (blend.seconds === 0) offset.snap = true
    blend.t = 0
    blend.position.copy(shown.position)
    blend.target.copy(shown.target)
    blend.fov = shown.fov
  }

  /**
   * Move the subject away from the centre of the picture, on top of each
   * mode's own framing: for a panel that covers the right third, setOffset(-0.17, 0)
   * keeps the subject in the middle of what is left. Eased; (0, 0) undoes it.
   * @param {number} x fraction of the picture's width, positive moves the subject right
   * @param {number} y fraction of the picture's height, positive moves it up
   */
  function setOffset(x, y) {
    offset.userX = clamp(Number(x) || 0, -0.45, 0.45)
    offset.userY = clamp(Number(y) || 0, -0.45, 0.45)
  }

  function applyOffset(dt) {
    const goalX = offset.userX
    const goalY = offset.userY + pose.frameY
    if (offset.snap || reduced) {
      offset.snap = false
      offset.x.x = goalX
      offset.y.x = goalY
      offset.x.v = offset.y.v = 0
    } else {
      spring(offset.x, goalX, tuning.offsetRate, dt)
      spring(offset.y, goalY, tuning.offsetRate, dt)
    }
    const x = Math.abs(offset.x.x) < 5e-4 ? 0 : offset.x.x
    const y = Math.abs(offset.y.x) < 5e-4 ? 0 : offset.y.x
    const aspect = camera.aspect
    if (x === offset.appliedX && y === offset.appliedY && aspect === offset.appliedAspect) return
    offset.appliedX = x
    offset.appliedY = y
    offset.appliedAspect = aspect
    if (x === 0 && y === 0) {
      camera.clearViewOffset()
      return
    }
    // The window into the full picture moves the other way: left for a subject that should sit further
    // right. setViewOffset() takes the camera's aspect from the full size it is given, so that is the aspect.
    camera.setViewOffset(aspect, 1, -x * aspect, y, aspect, 1)
  }

  /**
   * Shake the camera. Amounts add up to 1 and fade within a second.
   * @param {number} amount 0..1
   */
  function shake(amount) {
    if (!reduced) trauma = clamp(trauma + amount, 0, 1)
  }

  function readTarget(dt) {
    const vehicle = ctx.vehicle
    if (vehicle && target === vehicle.object) {
      targetState.position.copy(vehicle.position)
      targetState.velocity.copy(vehicle.velocity)
      targetState.heading = vehicle.heading
      targetState.speed = vehicle.speed
    } else {
      target.getWorldPosition(targetState.position)
      target.getWorldQuaternion(_quaternion)
      _forward.set(0, 0, 1).applyQuaternion(_quaternion)
      targetState.heading = Math.atan2(_forward.x, _forward.z)
      if (targetState.known && dt > 0) {
        _vector.subVectors(targetState.position, previousTarget).divideScalar(dt)
        targetState.velocity.lerp(_vector, 1 - Math.exp(-dt * 8))
      } else {
        targetState.velocity.set(0, 0, 0)
      }
      targetState.speed = targetState.velocity.dot(_forward)
    }
    previousTarget.copy(targetState.position)
    targetState.known = true
  }

  function followPose(dt) {
    if (!target) return
    readTarget(dt)
    const input = ctx.input ? ctx.input.actions : null
    const speed01 = reduced ? 0 : clamp(Math.abs(targetState.speed) / tuning.referenceSpeed, 0, 1)
    const spawn = ctx.layout && ctx.layout.spawn
    const near = spawn ? clamp(1 - (Math.hypot(targetState.position.x - spawn.x, targetState.position.z - spawn.z) - HOME_FRAMING.from) / (HOME_FRAMING.to - HOME_FRAMING.from), 0, 1) : 0
    const home = near * near * (3 - 2 * near)

    // The focus runs a little ahead of the target, the more the faster it goes.
    let leadX = targetState.velocity.x * tuning.lookAheadSeconds
    let leadZ = targetState.velocity.z * tuning.lookAheadSeconds
    const lead = Math.hypot(leadX, leadZ)
    if (lead > tuning.lookAheadMax) {
      leadX *= tuning.lookAheadMax / lead
      leadZ *= tuning.lookAheadMax / lead
    }
    const goalX = targetState.position.x + leadX
    // The finale (art pass): over the last stretch of the Mall the camera rises and flattens so the
    // Capitol's dome stands in the picture instead of being cut off at the top of the frame.
    const fin = ctx.region && ctx.region.w ? (ctx.region.w.finale || 0) ** 3 : 0
    const goalY = targetState.position.y + tuning.focusHeight + 1.5 * fin
    const goalZ = targetState.position.z + leadZ

    const jumped = Math.hypot(goalX - focus.x.x, goalY - focus.y.x, goalZ - focus.z.x) > tuning.snapDistance
    if (!primed || jumped) {
      primed = true
      focus.x.x = goalX
      focus.y.x = goalY
      focus.z.x = goalZ
      focus.x.v = focus.y.v = focus.z.v = 0
      sight.reach = null
      azimuth.x = targetState.heading
      azimuth.v = 0
      elevation.x = tuning.pitch + home * HOME_FRAMING.lift
      elevation.v = 0
      distance.x = goal.distance + home * HOME_FRAMING.pull
      distance.v = 0
      goal.yaw = targetState.heading
      goal.pitch = tuning.pitch
      hold = 0
    }

    if (input && (input.lookX !== 0 || input.lookY !== 0)) {
      if (hold <= 0) {
        goal.yaw = azimuth.x
        goal.pitch = elevation.x
      }
      hold = tuning.holdSeconds
      goal.yaw -= input.lookX * tuning.dragYaw
      goal.pitch = clamp(goal.pitch + input.lookY * tuning.dragPitch, tuning.minPitch, tuning.maxPitch)
    } else if (hold > 0) {
      hold -= dt
    }
    if (input && input.zoom !== 0) {
      goal.distance = clamp(goal.distance * 2 ** (input.zoom / ZOOM_UNITS_PER_DOUBLING), tuning.minDistance, tuning.maxDistance)
    }

    const held = hold > 0
    spring(focus.x, goalX, tuning.focusRate, dt)
    spring(focus.y, goalY, tuning.focusRateY, dt)
    spring(focus.z, goalZ, tuning.focusRate, dt)
    springAngle(azimuth, held ? goal.yaw : targetState.heading, held ? tuning.orbitRate : reduced ? tuning.followRateReduced : tuning.followRate, dt)
    spring(elevation, held ? goal.pitch : tuning.pitch + home * HOME_FRAMING.lift - speed01 * tuning.speedPitchDrop - fin * 9 * DEG, held ? tuning.orbitRate : tuning.pitchRate, dt)
    spring(distance, goal.distance + home * HOME_FRAMING.pull + speed01 * tuning.speedPullBack, tuning.zoomRate, dt)

    pose.target.set(focus.x.x, focus.y.x, focus.z.x)
    pose.position.fromArray(orbitPosition(pose.target.toArray(scratch), azimuth.x, elevation.x, distance.x, scratch))
    pose.fov = fovForAspect(camera.aspect, ctx.renderer.baseFov + speed01 * tuning.speedFov)
    pose.frameY = tuning.frameY
    keepLineOfSight(dt)
  }

  /**
   * Pull the wanted camera position in to the first static solid between it and the vehicle, so it never
   * ends up inside a wall. Only the world's own colliders count (not the car, props, sensors or water).
   * In is fast, out is slow, and the way in never lags past the hit.
   */
  function keepLineOfSight(dt, origin = null) {
    const physics = ctx.physics
    const world = physics && physics.world
    const RAPIER = ctx.RAPIER
    const s = tuning.sight
    if (!s.enabled || !world || !RAPIER || !(dt > 0)) return
    if (!sight.ball) {
      sight.ball = new RAPIER.Ball(s.radius)
      const bit = GROUPS.world >>> 16
      sight.groups = ((bit << 16) | bit) >>> 0
    }
    if (origin) sight.from.copy(origin)
    else sight.from.set(targetState.position.x, targetState.position.y + tuning.focusHeight, targetState.position.z)
    sight.direction.subVectors(pose.position, sight.from)
    const wanted = sight.direction.length()
    if (wanted < 1e-3) return
    sight.direction.divideScalar(wanted)
    sight.velocity.x = sight.direction.x
    sight.velocity.y = sight.direction.y
    sight.velocity.z = sight.direction.z
    const hit = world.castShape(sight.from, sight.rotation, sight.velocity, sight.ball, 0, wanted, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, sight.groups)
    const toi = hit ? (hit.time_of_impact ?? hit.timeOfImpact) : null
    const free = toi === null ? wanted : clamp(toi - s.skin, Math.min(s.minReach, wanted), wanted)
    if (sight.reach === null) sight.reach = free
    else if (free < sight.reach) {
      sight.reach += (free - sight.reach) * (1 - Math.exp(-s.rateIn * dt))
      sight.reach = Math.min(sight.reach, free + 0.2)
    } else {
      sight.reach += (free - sight.reach) * (1 - Math.exp(-s.rateOut * dt))
    }
    const reach = Math.min(sight.reach, wanted)
    if (reach < wanted) pose.position.copy(sight.from).addScaledVector(sight.direction, reach)
  }

  function cinematicPose(dt) {
    const orbit = cine.orbit
    if (orbit) {
      if (orbit.sway > 0) {
        orbit.phase += (orbit.speed / orbit.sway) * dt
        orbit.heading = wrapAngle(orbit.base + orbit.sway * Math.sin(orbit.phase))
      } else {
        orbit.heading = wrapAngle(orbit.heading + orbit.speed * dt)
      }
      if (orbit.center) pose.target.copy(orbit.center)
      else if (target) pose.target.copy(target.getWorldPosition(_vector)).y += tuning.focusHeight
      pose.position.fromArray(orbitPosition(pose.target.toArray(scratch), orbit.heading, orbit.pitch, orbit.distance, scratch))
      // Circling the car (the opening shot), the camera must not swing through the walls around it.
      if (!orbit.center && target) keepLineOfSight(dt, pose.target)
    } else {
      pose.position.fromArray(view.position)
      pose.target.fromArray(view.target)
    }
    // A named view brings a lens chosen to frame it; anything else uses the page's own, widened on tall screens.
    pose.fov = cine.preset && cine.fov ? cine.fov : fovForAspect(camera.aspect, cine.fov ?? ctx.renderer.baseFov)
    pose.frameY = cine.frameY
  }

  /** In free mode something else moves the camera: keep `focus` on what it looks at. */
  function trackFreeCamera() {
    camera.getWorldDirection(_forward)
    const reach = _forward.y < -0.05 ? clamp(camera.position.y / -_forward.y, 5, 400) : 30
    shown.position.copy(camera.position)
    shown.target.copy(camera.position).addScaledVector(_forward, reach)
    shown.fov = camera.fov
  }

  function lateUpdate(dt) {
    clock += dt
    if (api.mode === 'free') {
      // Whoever flies the camera gets a plain, centred lens.
      if (offset.appliedX !== 0 || offset.appliedY !== 0) {
        offset.appliedX = offset.appliedY = 0
        camera.clearViewOffset()
      }
      offset.snap = true
      trackFreeCamera()
      fitDepth()
      return
    }
    if (api.mode === 'follow') followPose(dt)
    else cinematicPose(dt)

    if (blend.t < blend.seconds) {
      blend.t += dt
      const k = smoother(clamp(blend.t / blend.seconds, 0, 1))
      shown.position.lerpVectors(blend.position, pose.position, k)
      shown.target.lerpVectors(blend.target, pose.target, k)
      shown.fov = blend.fov + (pose.fov - blend.fov) * k
    } else {
      shown.position.copy(pose.position)
      shown.target.copy(pose.target)
      shown.fov = pose.fov
    }

    if (ctx.terrain) {
      const floor = ctx.terrain.heightAt(shown.position.x, shown.position.z) + tuning.clearance
      if (shown.position.y < floor) shown.position.y = floor
    }

    camera.position.copy(shown.position)
    camera.lookAt(shown.target)
    if (Math.abs(camera.fov - shown.fov) > 0.005) {
      camera.fov = shown.fov
      camera.updateProjectionMatrix()
    }
    applyOffset(dt)

    if (trauma > 0) {
      const strength = trauma * trauma * tuning.shake.offset
      camera.translateX(strength * 0.5 * (Math.sin(clock * 37.1) + Math.sin(clock * 23.7 + 1.3)))
      camera.translateY(strength * 0.5 * (Math.sin(clock * 31.3 + 2.1) + Math.sin(clock * 19.9 + 0.7)))
      trauma = Math.max(0, trauma - tuning.shake.decay * dt)
    }
    fitDepth()
  }

  /** The depth buffer's near and far planes follow where the camera now stands (renderer.fitDepth). */
  const groundAt = (x, z) => ctx.terrain.heightAt(x, z)
  function fitDepth() {
    if (ctx.renderer.fitDepth) ctx.renderer.fitDepth(ctx.terrain ? groundAt : null)
  }

  /** A named view frames the island for one aspect ratio: frame it again for the new one. */
  function resize() {
    if (api.mode === 'cinematic' && cine.preset && resolveView(ctx, cine.preset, view)) cine.fov = view.fov
  }

  function toArray(source, out) {
    if (Array.isArray(source)) {
      out[0] = source[0]
      out[1] = source[1]
      out[2] = source[2]
    } else {
      out[0] = source.x
      out[1] = source.y
      out[2] = source.z
    }
  }

  const offStart = ctx.events.on('start', () => {
    if (intro) setMode('follow', { seconds: tuning.intro.swoopSeconds })
  })
  const offImpact = ctx.events.on('vehicle:impact', detail => {
    shake(clamp(detail.impulse / tuning.shake.impulseForFull, 0.08, 0.7))
  })

  function dispose() {
    offStart()
    offImpact()
    camera.clearViewOffset()
  }

  // Until the visitor enters: a slow circle round the vehicle. With nothing to circle, the whole island.
  camera.getWorldDirection(_forward)
  shown.target.copy(camera.position).addScaledVector(_forward, 100)
  if (target) {
    const at = ctx.config && ctx.config.flags ? ctx.config.flags.at : null
    const home = !at || at.site === 'home' ? tuning.intro.home : null
    const heading = (ctx.vehicle ? ctx.vehicle.heading : 0) + (home ? home.aim : -0.6)
    let orbit = home ? { heading, sway: home.sway, pitch: home.pitch, distance: home.distance } : { heading }
    let fov = null
    // A landmark arrival opens on the landmark, not on the car 100 m short of it; Start flies down to the car.
    const site = !home && at && at.site ? findSite(ctx, at.site) : null
    const shot = site && site.kind !== 'site' ? resolveView(ctx, site.id, createView()) : null
    if (shot) {
      const dx = shot.target[0] - shot.position[0]
      const dz = shot.target[2] - shot.position[2]
      const rise = shot.position[1] - shot.target[1]
      const flat = Math.hypot(dx, dz)
      if (flat > 1) {
        const pitch = Math.atan2(rise, flat)
        fov = shot.fov
        // Stand back far enough for the whole landmark to show above the start card: the target sits at
        // 2 * frameY in clip space, and its top may climb no higher than tuning.intro.landmark.top.
        const base = Math.max(0, ...site.pieces.map(piece => piece.base || 0))
        const above = groundHeight(ctx, site.x, site.z) + base + (site.height || 0) - shot.target[1]
        const room = tuning.intro.landmark.top - 2 * tuning.intro.frameY
        const half = (fovForAspect(camera.aspect, fov ?? ctx.renderer.baseFov) * DEG) / 2
        const fit = above > 0 && room > 0 ? (above * Math.cos(pitch)) / (room * Math.tan(half)) : 0
        orbit = {
          center: { x: shot.target[0], y: shot.target[1], z: shot.target[2] },
          heading: Math.atan2(dx, dz),
          pitch,
          distance: Math.max(Math.hypot(flat, rise), fit),
          sway: tuning.intro.landmark.sway,
        }
      }
    }
    setMode('cinematic', { orbit, fov, seconds: 0, frameY: tuning.intro.frameY })
    intro = true
  } else {
    setMode('cinematic', { preset: 'overview', seconds: 0 })
  }
  lateUpdate(0)

  return api
}
