/**
 * Model bounds read from a pack's glTF JSON alone, before the pack itself is
 * loaded, so the scatter can lay out its rows at boot while the geometry of
 * the far packs still streams (plan 7.2: the first payload is the Delhi
 * lanes, the car and the Qutub Minar; everything else streams).
 *
 * A .glb starts with a 12-byte header and the JSON chunk; only those bytes are
 * asked for (a server without range support sends the whole file, and the
 * reader cancels it as soon as the JSON is in).
 *
 * The box of a model is the union, in the model root's own frame (the root's
 * transform left out, as scatter.js bakes it), of the POSITION min/max of
 * every primitive with a contract material, under every descendant that is
 * not a col_ / anchor_ node. For axis-aligned node transforms (all the packs
 * so far) this equals the box of the baked geometry.
 *
 *   readPackBounds(url) -> Promise<Map<name, { min: [x, y, z], max: [x, y, z] }>>
 */

const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a

/** Read a response body until `enough(bytes)` says stop, then cancel the rest. */
async function readUntil(response, enough) {
  const reader = response.body.getReader()
  let bytes = new Uint8Array(0)
  while (!enough(bytes)) {
    const { done, value } = await reader.read()
    if (done) break
    const next = new Uint8Array(bytes.length + value.length)
    next.set(bytes)
    next.set(value, bytes.length)
    bytes = next
  }
  reader.cancel().catch(() => {})
  return bytes
}

function header(bytes, url) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, 20)
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error(`not a .glb: ${url}`)
  if (view.getUint32(16, true) !== JSON_CHUNK) throw new Error(`no JSON chunk first: ${url}`)
  return view.getUint32(12, true)
}

/**
 * The JSON chunk of a .glb: two small range requests (the 20-byte header,
 * then the chunk). A server that ignores ranges sends the whole file: then
 * the JSON is read from the start of that one response and the rest cancelled.
 */
export async function readGlbJson(url) {
  const check = response => {
    if (!response.ok) throw new Error(`${response.status} ${response.statusText || ''} for ${url}`.trim())
    return response
  }
  const first = check(await fetch(url, { cache: 'no-store', headers: { Range: 'bytes=0-19' } }))
  const decode = (bytes, at, length) => JSON.parse(new TextDecoder().decode(bytes.subarray(at, at + length)))
  if (first.status !== 206) {
    let length = -1
    const bytes = await readUntil(first, b => {
      if (length < 0 && b.length >= 20) length = header(b, url)
      return length >= 0 && b.length >= 20 + length
    })
    if (length < 0 || bytes.length < 20 + length) throw new Error(`short .glb: ${url}`)
    return decode(bytes, 20, length)
  }
  const head = await readUntil(first, b => b.length >= 20)
  if (head.length < 20) throw new Error(`short .glb: ${url}`)
  const length = header(head, url)
  const second = check(await fetch(url, { cache: 'no-store', headers: { Range: `bytes=20-${20 + length - 1}` } }))
  const skip = second.status === 206 ? 0 : 20
  const bytes = await readUntil(second, b => b.length >= skip + length)
  if (bytes.length < skip + length) throw new Error(`short .glb: ${url}`)
  return decode(bytes, skip, length)
}

/** Column-major 4x4 of a glTF node. */
function nodeMatrix(node) {
  if (node.matrix) return node.matrix.slice()
  const [tx, ty, tz] = node.translation || [0, 0, 0]
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1]
  const [sx, sy, sz] = node.scale || [1, 1, 1]
  const x2 = x + x, y2 = y + y, z2 = z + z
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2
  const wx = w * x2, wy = w * y2, wz = w * z2
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ]
}

function multiply(a, b) {
  const out = new Array(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
    }
  }
  return out
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/**
 * @param {object} json glTF JSON
 * @param {{ materials: string[], skip: RegExp }} rules
 * @returns {Map<string, { min: number[], max: number[] }>} by root node name (authored and with dots removed)
 */
export function boundsFromJson(json, { materials, skip }) {
  const out = new Map()
  const nodes = json.nodes || []
  const allowed = new Set(materials)
  const materialName = index => (json.materials && json.materials[index] ? json.materials[index].name : '')
  const roots = new Set()
  for (const scene of json.scenes || []) for (const i of scene.nodes || []) roots.add(i)
  for (const rootIndex of roots) {
    const root = nodes[rootIndex]
    if (!root || !root.name) continue
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    const stack = (root.children || []).map(i => [i, IDENTITY])
    while (stack.length) {
      const [i, parent] = stack.pop()
      const node = nodes[i]
      if (!node || skip.test(node.name || '')) continue
      const m = multiply(parent, nodeMatrix(node))
      if (node.mesh !== undefined) {
        for (const primitive of json.meshes[node.mesh].primitives) {
          if (!allowed.has(materialName(primitive.material))) continue
          const accessor = json.accessors[primitive.attributes.POSITION]
          if (!accessor || !accessor.min || !accessor.max) continue
          for (let k = 0; k < 8; k++) {
            const px = k & 1 ? accessor.max[0] : accessor.min[0]
            const py = k & 2 ? accessor.max[1] : accessor.min[1]
            const pz = k & 4 ? accessor.max[2] : accessor.min[2]
            for (let a = 0; a < 3; a++) {
              const v = m[a] * px + m[4 + a] * py + m[8 + a] * pz + m[12 + a]
              if (v < min[a]) min[a] = v
              if (v > max[a]) max[a] = v
            }
          }
        }
      }
      for (const c of node.children || []) stack.push([c, m])
    }
    if (min[0] === Infinity) continue
    const box = { min, max }
    out.set(root.name, box)
    const plain = root.name.replace(/[.:/\[\]\s]/g, '')
    if (!out.has(plain)) out.set(plain, box)
  }
  return out
}

/** Bounds of every root model of a pack, from its JSON chunk only. */
export async function readPackBounds(url, rules) {
  return boundsFromJson(await readGlbJson(url), rules)
}
