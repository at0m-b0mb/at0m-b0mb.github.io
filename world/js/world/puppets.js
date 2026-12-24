/**
 * Walking legs for the crowd. A person is one rigid instance in the scatter's
 * batches and cannot bend, so the few nearest the camera are stood in for by a
 * jointed copy (stride.js) while their instance is parked. At most `max` at a
 * time; everyone further off stays as they were.
 *
 *   const puppets = createPuppets(ctx)
 *   puppets.update(actors, eye, park, restore, live)
 *       actors   walkers that have an instance, with .out, .yy, .step, .gait
 *       park(a)  hide the actor's instance     restore(a)  show it again
 */
import { createStride } from './stride.js'

const PACKS = ['people', 'people-2', 'people-3']
/** Models that sit on something or are posed as a scene keep their instance. */
const WHOLE = /CricketKids|Seller|Rider|QuadStudents/
/** Arms that must not swing: the lead hand, and the two hands SchoolKids03 and SchoolRun01-03 join. One entry per person. */
const HOLD = {
  DogWalker01: ['R'], DogWalker02: ['R'], DogWalker03: ['R'], SchoolKids03: ['R', 'L'],
  // the grown-up (k0) holds the child (k1) by the right hand, the child holds on with the left
  SchoolRun01: ['R', 'L'], SchoolRun02: ['R', 'L'], SchoolRun03: ['R', 'L'],
}
/** Authored walking: one of these standing still looks frozen mid-step, so it gets a standing pose too. */
const STRIDING = /^(WomanSalwar|WomanSari|OfficeGoer|Student|Jogger|Professor|SchoolKids|SchoolRun)\d/
const NEAR = 40 // metres from the camera
const KEEP = 44 // a figure already jointed keeps it a little further, so nobody flickers at the edge

export function createPuppets(ctx) {
  // fewer below the high tier; read each frame, since the visitor can change the graphics setting. Times Square brings
  // up to 14 striding figures within 20 m of the camera at once (12-23 life QA, timessquare-slow): with 10, the rest
  // stood rigid, mid-stride, frozen or sliding along their paths, so the high tier joints 16 (medium 10, low 5)
  const most = () => {
    const tier = ctx.quality && ctx.quality.tier
    return tier === 'low' ? 5 : tier === 'high' ? 16 : 10
  }
  const scene = ctx.renderer.scene
  const cache = new Map() // model -> idle puppets
  const worn = new Map() // actor -> puppet
  const failed = new Set()
  const pending = new Set()

  async function make(model) {
    const packs = ctx.systems.packs
    for (const pack of PACKS) {
      if (!packs || !packs.isLoaded(pack)) continue
      const gltf = await packs.load(pack)
      const source = gltf.scene.getObjectByName(model)
      if (!source) continue
      const figure = source.clone(true)
      figure.position.set(0, 0, 0)
      figure.rotation.set(0, 0, 0)
      figure.traverse(node => {
        if (/(Lod\d|^col_|^anchor)/.test(node.name) && node !== figure) node.visible = false
        if (!node.isMesh) return
        // the batches' own materials, so a stand-in is lit like everyone else
        const shared = node.material && ctx.materials.has(node.material.name) && ctx.materials.get(node.material.name)
        if (shared) node.material = shared
        node.castShadow = true
        node.receiveShadow = true
        node.frustumCulled = false
      })
      const rig = createStride(figure, { swing: /Sari|Salwar/.test(model) ? 0.5 : /SchoolKids|SchoolRun/.test(model) ? 0.7 : 1, hold: HOLD[model] })
      if (!rig) break
      figure.visible = false
      scene.add(figure)
      return { model, figure, rig }
    }
    return null
  }

  /** An idle puppet of this model, or null while one is being made. */
  function take(model) {
    const idle = cache.get(model)
    if (idle && idle.length) return idle.pop()
    if (!failed.has(model) && !pending.has(model)) {
      pending.add(model)
      make(model)
        .then(puppet => (puppet ? give(puppet) : failed.add(model)))
        .catch(error => {
          console.warn(`[puppets] ${model}: ${error.message}`)
          failed.add(model)
        })
        .finally(() => pending.delete(model))
    }
    return null
  }

  function give(puppet) {
    puppet.figure.visible = false
    if (!cache.has(puppet.model)) cache.set(puppet.model, [])
    cache.get(puppet.model).push(puppet)
  }

  const chosen = new Set()
  return {
    update(actors, eye, park, restore, live) {
      chosen.clear()
      actors
        .filter(a => (a.kind === 'walker' || (a.kind === 'person' && STRIDING.test(a.rec.model))) && a.inst && a.inst.lod >= 0 && live.has(a.inst) && !WHOLE.test(a.rec.model))
        .map(a => [Math.hypot(a.out.x - eye.x, a.out.z - eye.z), a])
        .filter(([d, a]) => d < (worn.has(a) ? KEEP : NEAR))
        .sort((p, q) => p[0] - q[0])
        .slice(0, most())
        .forEach(([, a]) => chosen.add(a))

      for (const [a, puppet] of worn) {
        if (chosen.has(a)) continue
        give(puppet)
        worn.delete(a)
        if (a.inst) restore(a)
      }
      for (const a of chosen) {
        let puppet = worn.get(a)
        if (!puppet) {
          puppet = take(a.rec.model)
          if (!puppet) continue
          worn.set(a, puppet)
        }
        const o = a.out
        const f = puppet.figure
        f.visible = true
        f.position.set(o.x, a.yy + o.dy, o.z)
        f.rotation.set(o.pitch * 0.5, o.yaw, o.roll * 0.35, 'YXZ')
        f.scale.set(o.sx, o.sy, o.sz)
        puppet.rig.pose({ step: a.step || 0, gait: a.gait || 0, run: a.jog ? 1 : 0, air: a.air ? 1 : 0 })
        park(a)
      }
    },
    count: () => worn.size,
    dispose() {
      for (const puppet of [...worn.values(), ...[...cache.values()].flat()]) {
        scene.remove(puppet.figure)
        puppet.rig.dispose()
      }
      worn.clear()
      cache.clear()
    },
  }
}
