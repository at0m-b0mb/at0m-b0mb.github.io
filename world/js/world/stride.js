/**
 * Real legs and arms for the figure the visitor walks. The people packs store a
 * bone index on every vertex (`_bone`) and the joint positions in the root's
 * extras, so each limb can be turned about its own joint; no skeleton and no
 * new models. The crowd's figures are untouched: this works on a copy of the
 * geometry, rewritten each frame (under 2,500 vertices).
 *
 * A model of several people (school kids) names its joints k0_…, k1_… and
 * shifts each one's bone ids by 20.
 *
 *   const rig = createStride(figure, { swing, hold })   null when the figure has no rig
 *       hold: arms left as modelled, one string of 'L' / 'R' per person
 *   rig.pose({ step, gait, run, air })            step: radians, one stride = 2π
 *
 * The figures are authored mid-stride, so every angle is measured from that
 * pose. At gait 0 the figure stands with its legs together; mid-stride on a
 * person who has stopped looks like a freeze-frame.
 */
import * as THREE from 'three'

const BONES = 20 // per person, style_people.BONES
const BONE = { upperL: 7, foreL: 8, handL: 9, upperR: 11, foreR: 12, handR: 13, thighL: 14, shinL: 15, footL: 16, thighR: 17, shinR: 18, footR: 19 }

/** Turn the (y, z) of a point about a joint: positive angle swings what hangs below it forward (+z). */
function turn(p, joint, angle) {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const y = p[1] - joint[1]
  const z = p[2] - joint[2]
  p[1] = joint[1] + y * c + z * s
  p[2] = joint[2] - y * s + z * c
}

/** Forward angle of the segment from a to b, 0 = straight down. */
const lean = (a, b) => Math.atan2(b[2] - a[2], a[1] - b[1])

export function createStride(figure, { swing = 1, hold = [] } = {}) {
  let joints = null
  figure.traverse(node => {
    if (!joints && node.userData && node.userData.joints) joints = node.userData.joints
  })
  if (typeof joints === 'string') {
    try {
      joints = JSON.parse(joints)
    } catch {
      return null
    }
  }
  if (!joints) return null
  const names = joints.thigh_l ? [''] : Object.keys(joints).filter(key => /^k\d+_thigh_l$/.test(key)).map(key => key.slice(0, key.indexOf('_') + 1)).sort()
  if (!names.length) return null

  function measure(prefix, person) {
  // Blender (x, y, z, front -y) to glTF (x, z, -y)
  const at = name => (joints[prefix + name] ? [joints[prefix + name][0], joints[prefix + name][2], -joints[prefix + name][1]] : null)

  const sides = {}
  for (const side of ['L', 'R']) {
    const low = side.toLowerCase()
    const hip = at('thigh_' + low)
    const knee = at('shin_' + low)
    const ankle = at('foot_' + low)
    const shoulder = at('upperarm_' + low)
    const elbow = at('forearm_' + low)
    const wrist = at('hand_' + low)
    if (!hip || !knee || !ankle) return null
    const thigh = lean(hip, knee)
    const arm = shoulder && elbow ? lean(shoulder, elbow) : 0
    const bend = elbow && wrist ? lean(elbow, wrist) - arm : 0
    sides[side] = { hip, knee, ankle, shoulder, elbow, thigh, flex: thigh - lean(knee, ankle), arm, bend, holding: bend > 1.0, fixed: (hold[person] || '').includes(side) }
  }
  return sides
  }

  const people = names.map(measure)
  if (people.some(sides => !sides)) return null

  const parts = []
  figure.traverse(node => {
    if (!node.isMesh || !node.geometry.attributes._bone || /(Lod\d|^col_|^anchor)/.test(node.name)) return
    const geometry = node.geometry.clone()
    const source = node.geometry.attributes
    const count = source.position.count
    const copy = attribute => {
      const out = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) {
        out[i * 3] = attribute.getX(i)
        out[i * 3 + 1] = attribute.getY(i)
        out[i * 3 + 2] = attribute.getZ(i)
      }
      return out
    }
    const rest = copy(source.position)
    const restNormal = source.normal ? copy(source.normal) : null
    geometry.setAttribute('position', new THREE.BufferAttribute(rest.slice(), 3))
    if (restNormal) geometry.setAttribute('normal', new THREE.BufferAttribute(restNormal.slice(), 3))
    const bone = new Uint8Array(count)
    const who = new Uint8Array(count)
    for (let i = 0; i < count; i++) {
      const id = Math.round(source._bone.getX(i))
      bone[i] = id % BONES
      who[i] = Math.min(people.length - 1, Math.floor(id / BONES))
    }
    node.geometry = geometry
    parts.push({ geometry, rest, restNormal, bone, who })
  })
  if (!parts.length) return null

  const posed = people.map(() => ({ L: {}, R: {} }))
  const p = [0, 0, 0]
  const n = [0, 0, 0]
  const origin = [0, 0, 0]
  let still = false

  /** Carry one vertex (or, with `normal`, its direction: turned about the origin) with its limb. */
  function limb(point, normal, id, person) {
    const sides = people[person]
    const angles = posed[person]
    const L = id >= BONE.thighR ? false : id >= BONE.thighL
    if (id >= BONE.thighL) {
      const side = L ? 'L' : 'R'
      const s = sides[side]
      const a = angles[side]
      if (id === BONE.footL || id === BONE.footR) turn(point, normal ? origin : s.ankle, -(a.thigh - a.flex) * 0.6) // the sole stays near level
      if (id !== BONE.thighL && id !== BONE.thighR) turn(point, normal ? origin : s.knee, -a.flex)
      turn(point, normal ? origin : s.hip, a.thigh)
      return
    }
    const left = id >= BONE.upperL && id <= BONE.handL
    if (!left && !(id >= BONE.upperR && id <= BONE.handR)) return
    const side = left ? 'L' : 'R'
    const s = sides[side]
    const a = angles[side]
    if (!s.shoulder || !s.elbow) return
    if (id !== BONE.upperL && id !== BONE.upperR) turn(point, normal ? origin : s.elbow, a.bend)
    turn(point, normal ? origin : s.shoulder, a.arm)
  }

  return {
    pose({ step = 0, gait = 0, run = 0, air = 0 }) {
      const idle = gait < 0.002 && air < 0.002
      if (idle && still) return
      still = idle
      for (let person = 0; person < people.length; person++) for (const side of ['L', 'R']) {
        const s = people[person][side]
        const a = posed[person][side]
        // two people side by side are a little out of step with each other
        const phase = step + person * 1.1 + (side === 'L' ? 0 : Math.PI)
        const stride = Math.sin(phase) * (0.46 + 0.34 * run) * swing
        const flex = 0.12 + Math.max(0, Math.cos(phase)) * (0.85 + 0.75 * run) * swing
        const tuck = side === 'L' ? 0.55 : -0.15
        a.thigh = (stride * gait - s.thigh) * (1 - air) + (tuck - s.thigh) * air
        a.flex = (flex * gait + 0.05 * (1 - gait) - s.flex) * (1 - air) + (0.9 - s.flex) * air
        // arms swing against the legs; one that carries something barely moves
        const reach = s.holding ? 0.12 : 0.36 + 0.16 * run
        a.arm = (-Math.sin(phase) * reach * gait - (s.holding ? 0 : s.arm * 0.8)) * (1 - air) + 0.5 * air * (s.holding ? 0.2 : 1)
        a.bend = s.holding ? 0 : (0.25 + 0.85 * run - s.bend) * gait * (1 - air)
        if (s.fixed) a.arm = a.bend = 0 // a lead or another hand: it stays where it was modelled
      }
      for (const part of parts) {
        const position = part.geometry.attributes.position
        const normal = part.restNormal ? part.geometry.attributes.normal : null
        for (let i = 0; i < part.bone.length; i++) {
          const id = part.bone[i]
          if (id < BONE.upperL) continue
          p[0] = part.rest[i * 3]
          p[1] = part.rest[i * 3 + 1]
          p[2] = part.rest[i * 3 + 2]
          limb(p, false, id, part.who[i])
          position.array[i * 3 + 1] = p[1]
          position.array[i * 3 + 2] = p[2]
          if (normal) {
            n[0] = part.restNormal[i * 3]
            n[1] = part.restNormal[i * 3 + 1]
            n[2] = part.restNormal[i * 3 + 2]
            limb(n, true, id, part.who[i])
            normal.array[i * 3 + 1] = n[1]
            normal.array[i * 3 + 2] = n[2]
          }
        }
        position.needsUpdate = true
        if (normal) normal.needsUpdate = true
      }
    },
    dispose() {
      for (const part of parts) part.geometry.dispose()
    },
  }
}
