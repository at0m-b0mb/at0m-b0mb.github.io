/**
 * On foot: step out of the car and walk, run and jump; step back in beside it.
 *
 *   F (or the pause sheet's "Get out and walk")   out of the car, or back in when it is within IN_REACH
 *   W A S D / arrows (or a pad, or the touch pad)  walk, relative to where the camera looks
 *   Shift                                          run
 *   Space                                          jump
 *
 * The figure is one of the standing people of the people packs: six characters, each in the three outfits the
 * packs already carry (Student01..03 and so on). The choice lives in the garage under "On foot" and is kept in
 * localStorage (kp.world.walker.v1). The figure is a rigid mesh like every person here, so walking is a stride
 * rock (bob, roll, lean), never swinging limbs.
 *
 * Movement is Rapier's character controller on a kinematic capsule: walls, buildings, the parked car and the
 * people (whose bodies the motion system hands out round the player) all stop it; it climbs kerbs and steps and
 * keeps to the ground on slopes. The capsule is in its own collision group and only queries others, so it never
 * pushes the car or anything else. While on foot the car is parked (vehicle.parked: brakes on, no input),
 * ctx.player is the walker (zones, coins and the people's bodies follow it), and the camera follows the figure
 * from closer and lower.
 *
 * Api (ctx.systems.onfoot): active, toggle(), getOut(), getIn(), characters, outfits, choice,
 * choose(character, outfit), renderPicker(root), stats().
 */
import * as THREE from 'three'
import { createStride } from './stride.js'

const STORE_KEY = 'kp.world.walker.v1'
const CHARACTERS = [
  { id: 'student', name: 'Student', model: 'Student', pack: 'people-2' },
  { id: 'office', name: 'Office worker', model: 'OfficeGoer', pack: 'people-2' },
  { id: 'jogger', name: 'Jogger', model: 'Jogger', pack: 'people-3' },
  { id: 'professor', name: 'Professor', model: 'Professor', pack: 'people-3' },
  { id: 'salwar', name: 'Salwar kameez', model: 'WomanSalwar', pack: 'people' },
  { id: 'sari', name: 'Sari', model: 'WomanSari', pack: 'people' },
]
const OUTFITS = [1, 2, 3]

const WALK = 2.3 // m/s
const RUN = 6.2
const ACCEL = 14 // how fast the speed follows the stick (1/s)
const TURN = 10 // how fast the figure turns to face its way (1/s)
const GRAVITY = 20
const JUMP = 6.2 // m/s straight up: about a metre
const IN_REACH = 3.6 // metres from the car's centre to get back in
const HALF = 0.55 // capsule: half the straight part, and the radius
const RADIUS = 0.28
const LIFT = HALF + RADIUS // capsule centre above the feet
const OWN_BIT = 0x0008
const WORLD_BIT = 0x0001
const PROP_BIT = 0x0002
const VEHICLE_BIT = 0x0004
/** On foot the camera stands closer and lower, and looks at a head, not a roof. */
const VIEW = { distance: 5.4, pitch: 17 * (Math.PI / 180), focusHeight: 1.35, minDistance: 2.2 }

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))

export async function create(ctx) {
  const RAPIER = ctx.RAPIER
  const physics = ctx.physics
  const scene = ctx.renderer.scene
  const reduced = Boolean(ctx.config.reducedMotion)
  const packs = () => ctx.systems.packs

  const stored = read()
  const choice = {
    character: CHARACTERS.some(c => c.id === stored.character) ? stored.character : 'student',
    outfit: OUTFITS.includes(stored.outfit) ? stored.outfit : 1,
  }

  // ---- the figure: a group that carries the heading, and the model inside it that rocks
  const group = new THREE.Group()
  group.name = 'Walker'
  group.visible = false
  scene.add(group)
  let figure = null
  let loading = null
  let rig = null // turns the figure's own legs and arms
  let gaitNow = 0
  let airNow = 0

  // ---- the body: a kinematic capsule moved by the character controller
  const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -400, 0))
  const collider = physics.world.createCollider(
    RAPIER.ColliderDesc.capsule(HALF, RADIUS).setCollisionGroups(((OWN_BIT << 16) | WORLD_BIT) >>> 0),
    body
  )
  const controller = physics.world.createCharacterController(0.03)
  controller.setUp({ x: 0, y: 1, z: 0 })
  controller.setMaxSlopeClimbAngle(48 * (Math.PI / 180))
  controller.setMinSlopeSlideAngle(55 * (Math.PI / 180))
  controller.enableAutostep(0.42, 0.18, false)
  controller.enableSnapToGround(0.45)
  controller.setApplyImpulsesToDynamicBodies(false)
  const QUERY = ((OWN_BIT << 16) | WORLD_BIT | PROP_BIT | VEHICLE_BIT) >>> 0

  const state = { active: false, x: 0, y: 0, z: 0, vy: 0, vx: 0, vz: 0, yaw: 0, grounded: true, step: 0, t: 0, saved: null }
  const position = new THREE.Vector3()
  const player = { position, object: group, onFoot: true }
  const _forward = new THREE.Vector3()

  function read() {
    try {
      const value = JSON.parse(localStorage.getItem(STORE_KEY) || '{}')
      return value && typeof value === 'object' ? value : {}
    } catch {
      return {}
    }
  }

  function write() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(choice))
    } catch {
      // storage off: the walker is the student every visit
    }
  }

  /** Put the chosen figure into the group (loading its pack first, once). */
  function dress() {
    const character = CHARACTERS.find(c => c.id === choice.character) || CHARACTERS[0]
    const name = `${character.model}0${choice.outfit}`
    const job = (async () => {
      const gltf = await packs().load(character.pack)
      const source = gltf && gltf.scene ? gltf.scene.getObjectByName(name) : null
      if (!source) throw new Error(`onfoot: ${name} is not in ${character.pack}`)
      const next = source.clone(true)
      next.position.set(0, 0, 0)
      next.rotation.set(0, 0, 0)
      next.scale.set(1, 1, 1)
      // the packs carry lower-detail twins and helper nodes beside the figure: only the figure itself shows
      next.traverse(node => {
        if (/(Lod\d|^col_|^anchor)/.test(node.name) && node !== next) node.visible = false
        if (node.isMesh) {
          node.castShadow = true
          node.receiveShadow = true
          node.frustumCulled = false
        }
      })
      if (loading !== job) return
      if (figure) group.remove(figure)
      if (rig) rig.dispose()
      figure = next
      // long hems stay with the hips, so the legs under them take shorter steps
      rig = reduced ? null : createStride(figure, { swing: /sari|salwar/.test(character.id) ? 0.5 : 1 })
      group.add(figure)
    })()
    loading = job
    return job.catch(error => console.warn(error))
  }

  // ---- out of the car and back in
  function carSide() {
    const v = ctx.vehicle
    const h = v.heading
    // the left of the car (its driver's side), 1.9 m out; the right if the left is a wall
    for (const side of [1, -1]) {
      const x = v.position.x + Math.cos(h) * 1.9 * side
      const z = v.position.z - Math.sin(h) * 1.9 * side
      const hit = physics.raycastDown(x, z, 8, v.position.y + 3)
      const ground = hit ? hit.y : ctx.terrain.heightAt(x, z)
      if (ground < v.position.y + 1.2) return { x, z, y: ground }
    }
    return { x: v.position.x, z: v.position.z, y: v.position.y + 1.5 }
  }

  async function getOut() {
    const v = ctx.vehicle
    if (state.active || !v || !v.position) return false
    if (Math.hypot(v.velocity.x, v.velocity.z) > 3) return false // stop first
    await dress()
    const at = carSide()
    state.x = at.x
    state.y = at.y
    state.z = at.z
    state.vx = state.vz = state.vy = 0
    state.yaw = v.heading
    body.setTranslation({ x: at.x, y: at.y + LIFT + 0.02, z: at.z }, true)
    state.active = true
    v.parked = true
    seatShown(false)
    group.visible = true
    place(0)
    ctx.player = player
    // the camera: closer, lower, on the figure
    const cam = ctx.camera
    if (cam) {
      const t = cam.tuning
      state.saved = { distance: t.distance, pitch: t.pitch, focusHeight: t.focusHeight, minDistance: t.minDistance }
      Object.assign(t, VIEW)
      cam.setTarget(group)
    }
    ctx.events.emit('onfoot:change', { active: true })
    return true
  }

  function getIn() {
    if (!state.active) return false
    state.active = false
    group.visible = false
    body.setTranslation({ x: 0, y: -400, z: 0 }, true)
    ctx.player = null
    const v = ctx.vehicle
    if (v) v.parked = false
    seatShown(true)
    const cam = ctx.camera
    if (cam) {
      if (state.saved) Object.assign(cam.tuning, state.saved)
      cam.setTarget(v ? v.object : null)
    }
    ctx.events.emit('onfoot:change', { active: false })
    return true
  }

  /** The seated driver leaves the car with you and is back at the wheel when you get in. */
  function seatShown(on) {
    const car = ctx.vehicle && ctx.vehicle.object
    if (!car) return
    car.traverse(node => {
      if (/^Driver/.test(node.name) && node.parent && !/^Driver/.test(node.parent.name)) node.visible = on
    })
  }

  function nearCar() {
    const v = ctx.vehicle
    return Boolean(v && Math.hypot(v.position.x - state.x, v.position.z - state.z) < IN_REACH)
  }

  function toggle() {
    if (!state.active) return getOut()
    if (nearCar()) return getIn()
    // too far to get in: the car comes to you, parked beside you, so nobody is ever stranded
    const v = ctx.vehicle
    if (v && v.teleport) v.teleport({ x: state.x - Math.sin(state.yaw) * 3, z: state.z - Math.cos(state.yaw) * 3, heading: state.yaw })
    return getIn()
  }

  // ---- F, unless something else has the keyboard
  function onKey(event) {
    if (event.code !== 'KeyF' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
    const el = document.activeElement
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
    if (ctx.input && ctx.input.enabled === false) return
    if (document.querySelector('.gx:not([hidden]), dialog[open]')) return
    event.preventDefault()
    toggle()
  }
  addEventListener('keydown', onKey)

  // ---- moving
  function update(dt) {
    if (!state.active) return
    dt = Math.min(dt, 0.05)
    const actions = ctx.input && ctx.input.enabled !== false ? ctx.input.actions : null
    const ahead = actions ? actions.throttle : 0
    const right = actions ? actions.steer : 0
    const run = Boolean(actions && actions.boost)

    // where the camera looks, flattened: W walks into the picture
    ctx.renderer.camera.getWorldDirection(_forward)
    let fx = _forward.x
    let fz = _forward.z
    const fl = Math.hypot(fx, fz) || 1
    fx /= fl
    fz /= fl
    let mx = fx * ahead + -fz * right
    let mz = fz * ahead + fx * right
    const m = Math.hypot(mx, mz)
    if (m > 1) {
      mx /= m
      mz /= m
    }
    const top = run ? RUN : WALK
    const k = Math.min(1, dt * ACCEL)
    state.vx += (mx * top - state.vx) * k
    state.vz += (mz * top - state.vz) * k
    if (m > 0.05) state.yaw += wrap(Math.atan2(mx, mz) - state.yaw) * Math.min(1, dt * TURN)

    if (state.grounded && actions && actions.brake && !state.jumpHeld) {
      state.vy = JUMP
      state.grounded = false
    }
    state.jumpHeld = Boolean(actions && actions.brake)
    state.vy -= GRAVITY * dt

    controller.computeColliderMovement(
      collider,
      { x: state.vx * dt, y: state.vy * dt, z: state.vz * dt },
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      QUERY
    )
    const moved = controller.computedMovement()
    const p = body.translation()
    const nx = p.x + moved.x
    const ny = p.y + moved.y
    const nz = p.z + moved.z
    body.setNextKinematicTranslation({ x: nx, y: ny, z: nz })
    state.grounded = controller.computedGrounded()
    if (state.grounded && state.vy < 0) state.vy = 0
    // a fall off the world (into the sea, under the map) puts you back beside the car
    if (ny < ctx.terrain.heightAt(nx, nz) - 6 || ny < -60) {
      const at = carSide()
      body.setTranslation({ x: at.x, y: at.y + LIFT + 0.02, z: at.z }, true)
      state.vy = 0
      return
    }
    const covered = Math.hypot(nx - state.x, nz - state.z)
    state.x = nx
    state.y = ny - LIFT
    state.z = nz
    place(covered)
    state.t += dt
  }

  /** The figure follows the body: heading on the group, the stride rock on the model. */
  function place(covered) {
    group.position.set(state.x, state.y, state.z)
    group.rotation.set(0, state.yaw, 0)
    position.set(state.x, state.y + 0.9, state.z)
    if (!figure) return
    const speed = Math.hypot(state.vx, state.vz)
    const running = speed > WALK + 0.6
    if (reduced) {
      figure.position.set(0, 0, 0)
      figure.rotation.set(0, 0, 0)
      return
    }
    state.step += (covered * Math.PI) / (running ? 1.15 : 0.62)
    const gait = state.grounded ? clamp(speed / WALK, 0, 1) : 0
    const breathe = Math.sin(state.t * 1.6) * 0.004 * (1 - gait)
    figure.position.y = Math.abs(Math.sin(state.step)) * (running ? 0.07 : 0.03) * gait + breathe
    figure.rotation.z = Math.sin(state.step) * (running ? 0.07 : 0.045) * gait * (rig ? 0.35 : 1)
    if (rig) {
      // eased, so a step never snaps on or off
      gaitNow += (gait - gaitNow) * 0.2
      airNow += ((state.grounded ? 0 : 1) - airNow) * 0.2
      rig.pose({ step: state.step, gait: gaitNow, run: clamp((speed - WALK) / (RUN - WALK), 0, 1), air: airNow })
    }
    figure.rotation.x = clamp(speed / RUN, 0, 1) * 0.16 + (state.grounded ? 0 : -0.08)
  }

  // ---- the picker, drawn inside the garage sheet
  async function choose(character, outfit) {
    if (CHARACTERS.some(c => c.id === character)) choice.character = character
    if (OUTFITS.includes(outfit)) choice.outfit = outfit
    write()
    if (state.active) await dress()
    else dress()
    ctx.events.emit('onfoot:choice', { ...choice })
  }

  function renderPicker(root) {
    const doc = root.ownerDocument
    const el = (tag, cls, text) => {
      const node = doc.createElement(tag)
      if (cls) node.className = cls
      if (text) node.textContent = text
      return node
    }
    const button = (label, sub, on, pick) => {
      const b = el('button', `w-garage-item${on ? ' is-on' : ''}`)
      b.type = 'button'
      b.setAttribute('aria-pressed', String(on))
      b.append(el('span', 'w-garage-name', label))
      if (sub) b.append(el('span', 'w-garage-blurb', sub))
      b.addEventListener('click', () => {
        const label = b.textContent
        pick()
        renderPicker(root)
        // the redraw replaced this button: keep the keyboard on its replacement
        const again = [...root.querySelectorAll('.w-garage-item')].find(n => n.textContent === label)
        if (again) again.focus()
      })
      return b
    }
    root.replaceChildren(el('h2', 'w-garage-h', 'On foot'))
    for (const c of CHARACTERS) root.append(button(c.name, null, c.id === choice.character, () => choose(c.id, choice.outfit)))
    root.append(el('h2', 'w-garage-h w-garage-h--sub', 'Outfit'))
    const row = el('div', 'w-garage-row')
    for (const o of OUTFITS) row.append(button(String(o), null, o === choice.outfit, () => choose(choice.character, o)))
    root.append(row)
    root.append(el('p', 'w-garage-blurb', 'Press F beside the car to get out and walk. Shift runs, Space jumps.'))
  }

  // the pack of the chosen figure is fetched while the page is idle, so the first F is instant
  setTimeout(() => dress(), 8000)

  return {
    get active() {
      return state.active
    },
    characters: CHARACTERS,
    outfits: OUTFITS,
    choice,
    toggle,
    getOut,
    getIn,
    choose,
    renderPicker,
    update,
    stats: () => ({ active: state.active, grounded: state.grounded, x: state.x, y: state.y, z: state.z, figure: figure ? figure.name : null }),
    dispose() {
      removeEventListener('keydown', onKey)
      scene.remove(group)
      physics.world.removeCharacterController(controller)
      physics.world.removeRigidBody(body)
      if (ctx.player === player) ctx.player = null
    },
  }
}
