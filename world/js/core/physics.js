/**
 * Rapier world: fixed stepping, body <-> Object3D sync with interpolation,
 * collider builders, contact events and debug lines.
 *
 * fixedUpdate() steps the world; update() writes each tracked Object3D at
 * lerp(previous, current, loop.alpha). This system runs before the vehicle,
 * so the vehicle's forces computed in its fixedUpdate() act on the next step.
 */
import * as THREE from 'three'

const WORLD_BIT = 0x0001
const PROP_BIT = 0x0002
const VEHICLE_BIT = 0x0004
const ALL_BITS = 0xffff

/**
 * Interaction groups, packed the way Rapier wants them (membership << 16 | filter).
 * Colliders are members of every group unless told otherwise, so plain static
 * colliders are driveable. Give small dynamic props `GROUPS.prop` so the
 * vehicle's wheel rays (`GROUPS.wheelRay`) ignore them while its body still hits them.
 */
export const GROUPS = Object.freeze({
  world: ((WORLD_BIT << 16) | ALL_BITS) >>> 0,
  prop: ((PROP_BIT << 16) | ALL_BITS) >>> 0,
  vehicle: ((VEHICLE_BIT << 16) | ALL_BITS) >>> 0,
  wheelRay: ((ALL_BITS << 16) | WORLD_BIT) >>> 0,
})

const IDENTITY = Object.freeze(new THREE.Matrix4())
const UNIT_SCALE = Object.freeze(new THREE.Vector3(1, 1, 1))
const _box = new THREE.Box3()
const _vector = new THREE.Vector3()
const _position = new THREE.Vector3()
const _rotation = new THREE.Quaternion()
const _scale = new THREE.Vector3()
const _matrix = new THREE.Matrix4()
const _inverse = new THREE.Matrix4()
const _frame = new THREE.Matrix4()

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const RAPIER = ctx.RAPIER
  const world = new RAPIER.World(ctx.config.physics.gravity)
  world.timestep = ctx.config.physics.step
  const eventQueue = new RAPIER.EventQueue(true)

  /** Handles that carry an Object3D to keep in step. */
  const tracked = []
  /** @type {Map<number, object>} rigid-body handle -> our handle */
  const byBody = new Map()
  const contactListeners = new Set()
  const contact = { type: 'start', colliderA: null, colliderB: null, a: null, b: null, force: 0 }
  const downRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })
  const downHit = { y: 0, distance: 0, normal: new THREE.Vector3(0, 1, 0), collider: null }
  let queriesStale = false
  let debugLines = null

  function readPose(handle) {
    const p = handle.body.translation()
    const q = handle.body.rotation()
    handle.currentPosition.set(p.x, p.y, p.z)
    handle.currentRotation.set(q.x, q.y, q.z, q.w)
  }

  /**
   * Add a collider that never moves.
   * @param {object} colliderDesc RAPIER.ColliderDesc
   * @returns {object} the RAPIER.Collider (pass it to remove())
   */
  function addStatic(colliderDesc) {
    queriesStale = true
    return world.createCollider(colliderDesc)
  }

  /**
   * Create a rigid body that an Object3D follows. The body starts at the
   * object's position and quaternion, so place the object first; the object
   * must live in world space (a direct child of the scene).
   * @param {THREE.Object3D|null} object3d
   * @param {object} rigidBodyDesc RAPIER.RigidBodyDesc
   * @param {object[]} [colliderDescs] RAPIER.ColliderDesc list, attached to the body
   * @returns {{ body: object, colliders: object[], object: THREE.Object3D|null }} handle
   */
  function addBody(object3d, rigidBodyDesc, colliderDescs = []) {
    if (object3d) {
      rigidBodyDesc.setTranslation(object3d.position.x, object3d.position.y, object3d.position.z)
      rigidBodyDesc.setRotation(object3d.quaternion)
    }
    const body = world.createRigidBody(rigidBodyDesc)
    const handle = {
      body,
      colliders: colliderDescs.map(desc => world.createCollider(desc, body)),
      object: object3d,
      previousPosition: new THREE.Vector3(),
      previousRotation: new THREE.Quaternion(),
      currentPosition: new THREE.Vector3(),
      currentRotation: new THREE.Quaternion(),
      asleep: false,
    }
    readPose(handle)
    handle.previousPosition.copy(handle.currentPosition)
    handle.previousRotation.copy(handle.currentRotation)
    byBody.set(body.handle, handle)
    if (object3d) tracked.push(handle)
    queriesStale = true
    return handle
  }

  /**
   * Remove what addBody() or addStatic() returned.
   * @param {object} handle
   */
  function remove(handle) {
    if (!handle) return
    if (handle.body && handle.colliders) {
      const i = tracked.indexOf(handle)
      if (i !== -1) tracked.splice(i, 1)
      byBody.delete(handle.body.handle)
      world.removeRigidBody(handle.body)
    } else {
      world.removeCollider(handle, true)
    }
    queriesStale = true
  }

  /**
   * Move a body instantly, with no interpolation streak.
   * @param {object} handle from addBody()
   * @param {{x: number, y: number, z: number}} position
   * @param {{x: number, y: number, z: number, w: number}} [rotation]
   * @param {boolean} [resetVelocity]
   */
  function teleport(handle, position, rotation, resetVelocity = true) {
    const body = handle.body
    body.setTranslation(position, true)
    if (rotation) body.setRotation(rotation, true)
    if (resetVelocity) {
      _vector.set(0, 0, 0)
      body.setLinvel(_vector, true)
      body.setAngvel(_vector, true)
    }
    readPose(handle)
    handle.previousPosition.copy(handle.currentPosition)
    handle.previousRotation.copy(handle.currentRotation)
    if (handle.object) {
      handle.object.position.copy(handle.currentPosition)
      handle.object.quaternion.copy(handle.currentRotation)
    }
  }

  /**
   * Build colliders from a kit asset's collision nodes.
   * STUB: the kit collision convention is not decided yet; returns no colliders.
   * @param {THREE.Object3D} root
   * @param {object} body RAPIER.RigidBody the colliders would attach to
   * @returns {object[]} the created colliders (always empty for now)
   */
  function collidersFromKit(root, body) {
    return []
  }

  /** Rapier answers queries from the last step: fold in colliders added since, without advancing time. */
  function refreshQueries() {
    const dt = world.timestep
    world.timestep = 0
    world.step()
    world.timestep = dt
    queriesStale = false
  }

  /**
   * Cast a ray straight down and report the first solid surface.
   * @param {number} x
   * @param {number} z
   * @param {number} [maxDist] ray length in metres
   * @param {number} [fromY] height the ray starts at
   * @returns {{ y: number, distance: number, normal: THREE.Vector3, collider: object }|null}
   *          a shared object, overwritten by the next call
   */
  function raycastDown(x, z, maxDist = 400, fromY = 200) {
    if (queriesStale) refreshQueries()
    downRay.origin.x = x
    downRay.origin.y = fromY
    downRay.origin.z = z
    const hit = world.castRayAndGetNormal(downRay, maxDist, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS)
    if (!hit) return null
    downHit.y = fromY - hit.timeOfImpact
    downHit.distance = hit.timeOfImpact
    downHit.normal.set(hit.normal.x, hit.normal.y, hit.normal.z)
    downHit.collider = hit.collider
    return downHit
  }

  /**
   * Be told about contacts. Only colliders that opted in report: set
   * ActiveEvents.COLLISION_EVENTS for 'start' / 'end', CONTACT_FORCE_EVENTS
   * (plus a force threshold) for 'force'.
   * @param {(contact: { type: 'start'|'end'|'force', colliderA: object, colliderB: object, a: object|null, b: object|null, force: number }) => void} fn
   *        `a` and `b` are addBody() handles when the collider belongs to one; the object is reused between calls
   * @returns {() => void} unsubscribe
   */
  function onContact(fn) {
    contactListeners.add(fn)
    return () => contactListeners.delete(fn)
  }

  function emitContact(type, handleA, handleB, force) {
    const colliderA = world.getCollider(handleA)
    const colliderB = world.getCollider(handleB)
    if (!colliderA || !colliderB) return
    const bodyA = colliderA.parent()
    const bodyB = colliderB.parent()
    contact.type = type
    contact.colliderA = colliderA
    contact.colliderB = colliderB
    contact.a = bodyA ? byBody.get(bodyA.handle) || null : null
    contact.b = bodyB ? byBody.get(bodyB.handle) || null : null
    contact.force = force
    for (const fn of contactListeners) fn(contact)
  }

  const onCollision = (a, b, started) => emitContact(started ? 'start' : 'end', a, b, 0)
  const onForce = event => emitContact('force', event.collider1(), event.collider2(), event.totalForceMagnitude())

  function fixedUpdate(h) {
    for (let i = 0; i < tracked.length; i++) {
      const handle = tracked[i]
      handle.previousPosition.copy(handle.currentPosition)
      handle.previousRotation.copy(handle.currentRotation)
    }
    world.timestep = h
    world.step(eventQueue)
    queriesStale = false
    for (let i = 0; i < tracked.length; i++) {
      const handle = tracked[i]
      const asleep = handle.body.isSleeping()
      // Rapier's getters allocate: skip bodies at rest, but still read the step on which one fell asleep.
      if (!asleep || !handle.asleep) readPose(handle)
      handle.asleep = asleep
    }
    if (contactListeners.size > 0) {
      eventQueue.drainCollisionEvents(onCollision)
      eventQueue.drainContactForceEvents(onForce)
    } else {
      eventQueue.clear()
    }
  }

  function update() {
    const alpha = ctx.loop.alpha
    for (let i = 0; i < tracked.length; i++) {
      const handle = tracked[i]
      handle.object.position.lerpVectors(handle.previousPosition, handle.currentPosition, alpha)
      handle.object.quaternion.slerpQuaternions(handle.previousRotation, handle.currentRotation, alpha)
    }
    if (debugLines) refreshDebug()
  }

  function refreshDebug() {
    const buffers = world.debugRender()
    const geometry = debugLines.geometry
    const position = geometry.attributes.position
    if (!position || position.array.length !== buffers.vertices.length) {
      geometry.setAttribute('position', new THREE.BufferAttribute(buffers.vertices, 3))
      geometry.setAttribute('color', new THREE.BufferAttribute(buffers.colors, 4))
    } else {
      position.array.set(buffers.vertices)
      position.needsUpdate = true
      geometry.attributes.color.array.set(buffers.colors)
      geometry.attributes.color.needsUpdate = true
    }
  }

  /**
   * Show or hide Rapier's wireframes.
   * @param {boolean} on
   */
  function debug(on) {
    if (on && !debugLines) {
      debugLines = new THREE.LineSegments(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthTest: false, toneMapped: false })
      )
      debugLines.frustumCulled = false
      debugLines.renderOrder = 999
      ctx.renderer.scene.add(debugLines)
    } else if (!on && debugLines) {
      ctx.renderer.scene.remove(debugLines)
      debugLines.geometry.dispose()
      debugLines.material.dispose()
      debugLines = null
    }
  }

  /** The object's world placement without its scale: the frame a rigid body gives it. */
  function bodyFrame(object) {
    object.updateWorldMatrix(true, false)
    object.matrixWorld.decompose(_position, _rotation, _scale)
    return _frame.compose(_position, _rotation, UNIT_SCALE)
  }

  /**
   * Collect the triangles of an object (and its children) expressed in `frame`.
   * @returns {{ vertices: Float32Array, indices: Uint32Array }}
   */
  function gather(object, frame) {
    const vertices = []
    const indices = []
    object.updateWorldMatrix(true, true)
    _inverse.copy(frame).invert()
    object.traverse(node => {
      if (!node.isMesh) return
      const position = node.geometry.attributes.position
      const base = vertices.length / 3
      _matrix.multiplyMatrices(_inverse, node.matrixWorld)
      for (let i = 0; i < position.count; i++) {
        _vector.fromBufferAttribute(position, i).applyMatrix4(_matrix)
        vertices.push(_vector.x, _vector.y, _vector.z)
      }
      const index = node.geometry.index
      if (index) for (let i = 0; i < index.count; i++) indices.push(base + index.getX(i))
      else for (let i = 0; i < position.count; i++) indices.push(base + i)
    })
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }
  }

  const colliders = {
    /**
     * Heightfield centred on the origin from a row-major grid (heights[iz * (cellsX + 1) + ix]).
     * Each cell is split along the diagonal from (x+1, z) to (x, z+1): triangulate the visible mesh the same way.
     * The corridor terrain makes one per chunk and passes the chunk's centre as x, z.
     * @param {{ heights: Float32Array, cellsX: number, cellsZ: number, sizeX: number, sizeZ: number, x?: number, z?: number }} grid
     */
    heightfield({ heights, cellsX, cellsZ, sizeX, sizeZ, x = 0, z = 0 }) {
      // Rapier wants column-major storage: index = iz + ix * (cellsZ + 1).
      const columnMajor = new Float32Array(heights.length)
      for (let ix = 0; ix <= cellsX; ix++) {
        for (let iz = 0; iz <= cellsZ; iz++) columnMajor[iz + ix * (cellsZ + 1)] = heights[iz * (cellsX + 1) + ix]
      }
      return RAPIER.ColliderDesc.heightfield(cellsZ, cellsX, columnMajor, { x: sizeX, y: 1, z: sizeZ })
        .setTranslation(x, 0, z)
        .setCollisionGroups(GROUPS.world)
    },

    /**
     * Exact triangle collider for static scenery, in world space.
     * @param {THREE.Object3D} object a mesh or a group of meshes, already placed
     */
    trimesh(object) {
      const { vertices, indices } = gather(object, IDENTITY)
      return RAPIER.ColliderDesc.trimesh(vertices, indices).setCollisionGroups(GROUPS.world)
    },

    /**
     * Convex hull of an object's vertices in its body frame (scale baked in), for dynamic props.
     * @param {THREE.Object3D} object
     * @returns {object|null} null when the points are degenerate
     */
    hull(object) {
      const { vertices } = gather(object, bodyFrame(object))
      return RAPIER.ColliderDesc.convexHull(vertices)
    },

    /**
     * Box around an object's bounds in its body frame (scale baked in), for dynamic props.
     * @param {THREE.Object3D} object
     */
    bounds(object) {
      const { vertices } = gather(object, bodyFrame(object))
      _box.makeEmpty()
      for (let i = 0; i < vertices.length; i += 3) _box.expandByPoint(_vector.set(vertices[i], vertices[i + 1], vertices[i + 2]))
      const size = _box.getSize(new THREE.Vector3())
      const center = _box.getCenter(new THREE.Vector3())
      return RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2).setTranslation(center.x, center.y, center.z)
    },
  }

  function dispose() {
    debug(false)
    contactListeners.clear()
    eventQueue.free()
    world.free()
  }

  return {
    world,
    groups: GROUPS,
    colliders,
    addStatic,
    addBody,
    remove,
    teleport,
    collidersFromKit,
    raycastDown,
    onContact,
    debug,
    fixedUpdate,
    update,
    dispose,
  }
}
