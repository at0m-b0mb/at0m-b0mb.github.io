/**
 * glTF loading with a cache, progress and the kit lookup.
 *
 * A pack is one .glb holding many assets as named nodes. After loading, every
 * named node is indexed (the highest node in the hierarchy wins a name clash),
 * meshes whose material name starts with a contract name are switched to the
 * shared runtime material, so the whole world shades from seven materials, and
 * collider proxies (nodes named col_*) are hidden: they stay in the clone for
 * physics.collidersFromKit() to read.
 */
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { MATERIAL_NAMES } from './materials.js'

const DRACO_PATH = new URL('../../../vendor/three/addons/libs/draco/gltf/', import.meta.url).href
const CONTRACT_MATERIAL = new RegExp(`^(${MATERIAL_NAMES.join('|')})(?![A-Za-z0-9])`)
const COLLIDER_NODE = /^col_/
const UNLIT = new Set(['Glow', 'Screen'])

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const draco = new DRACOLoader().setDecoderPath(DRACO_PATH)
  const loader = new GLTFLoader().setDRACOLoader(draco)

  /** @type {Map<string, Promise<object>>} */
  const cache = new Map()
  /** @type {Map<string, THREE.Object3D>} */
  const kits = new Map()
  /** Files requested and files finished (loaded or failed). */
  const progress = { loaded: 0, total: 0 }

  function report(label) {
    ctx.events.emit('assets:progress', { loaded: progress.loaded, total: progress.total, label })
  }

  /** Give a mesh the shared material its glTF material is named after. */
  function adopt(mesh) {
    const match = CONTRACT_MATERIAL.exec(mesh.material.name || '')
    if (!match) return
    const shared = ctx.materials.get(match[1])
    if (shared.vertexColors && !mesh.geometry.attributes.color) {
      // A flat-coloured source material becomes a vertex colour, or the mesh would render black.
      ctx.materials.tint(mesh.geometry, mesh.material.color || 0xffffff)
    }
    mesh.material.dispose()
    mesh.material = shared
    const lit = !UNLIT.has(match[1])
    mesh.castShadow = lit
    mesh.receiveShadow = lit
  }

  function index(gltf) {
    const queue = []
    for (const scene of gltf.scenes) queue.push(...scene.children)
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i]
      if (node.name && !kits.has(node.name)) kits.set(node.name, node)
      // The loader rewrites names ("Palm.001" becomes "Palm001"): keep the authored one findable too.
      const authored = node.userData.name
      if (authored && !kits.has(authored)) kits.set(authored, node)
      if (COLLIDER_NODE.test(node.name)) node.visible = false
      else if (node.isMesh && node.material && !Array.isArray(node.material)) adopt(node)
      queue.push(...node.children)
    }
  }

  /**
   * Load a .glb/.gltf once; later calls return the same promise.
   * @param {string} url relative URLs resolve against the page
   * @param {{ onProgress?: (fraction: number) => void, label?: string }} [options]
   * @returns {Promise<object>} the GLTFLoader result
   */
  function load(url, { onProgress, label } = {}) {
    const key = new URL(url, document.baseURI).href
    let pending = cache.get(key)
    if (pending) return pending

    const name = label || key.slice(key.lastIndexOf('/') + 1)
    progress.total++
    report(name)
    pending = loader
      .loadAsync(key, onProgress ? event => onProgress(event.lengthComputable ? event.loaded / event.total : 0) : undefined)
      .then(gltf => {
        index(gltf)
        return gltf
      })
      .catch(error => {
        cache.delete(key)
        throw new Error(`assets: could not load ${url}: ${error.message || error}`, { cause: error })
      })
      .finally(() => {
        progress.loaded++
        report(name)
      })
    cache.set(key, pending)
    return pending
  }

  /**
   * Load several files in parallel.
   * @param {Array<string | { url: string, label?: string }>} list
   * @returns {Promise<object[]>} results in the order of the list; rejects when any file fails
   */
  function loadAll(list) {
    return Promise.all(list.map(item => (typeof item === 'string' ? load(item) : load(item.url, item))))
  }

  function find(name) {
    return kits.get(name) || kits.get(THREE.PropertyBinding.sanitizeNodeName(name))
  }

  /** @param {string} name */
  function has(name) {
    return Boolean(find(name))
  }

  /**
   * A new instance of a named node from any loaded pack. Geometry and
   * materials are shared with the source; the clone sits at the origin and
   * keeps the source's rotation and scale.
   * @param {string} name node name as authored or as rewritten by the loader
   * @returns {THREE.Object3D}
   */
  function kit(name) {
    const source = find(name)
    if (!source) throw new Error(`assets: no kit node named "${name}" in ${cache.size} loaded pack(s)`)
    const clone = source.clone(true)
    clone.position.set(0, 0, 0)
    return clone
  }

  /** Names of every indexed node (debugging and tests). */
  function names() {
    return [...kits.keys()]
  }

  function dispose() {
    draco.dispose()
    kits.clear()
    cache.clear()
  }

  return { load, loadAll, kit, has, names, progress, dispose }
}
