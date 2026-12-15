/**
 * The eight milestones on the countryside highway, as Indian road stones in
 * place of the layout's paper blocks (road-stone-1 to -8): a white-washed stone
 * with a yellow, round-topped cap and a dark band at the foot, standing on the
 * left verge. The year is painted in black on the cap and the role on the
 * white face, both from the block's own name (taken as it stands, never
 * reworded). Each stone is turned a little toward the oncoming car so that the
 * lettering can be read on the approach, not only from abeam.
 *
 * Geometry is built from three.js primitives, tinted with vertex colours and
 * merged into one mesh on the shared Matte material. The lettering is a second
 * mesh: eight pairs of painted faces cut from one canvas atlas. Each stone has
 * a collider the size of its block's. Each block is hidden by its own id (the
 * 'road' site keeps its stop and its sign), and its floating label goes with
 * it: the stone carries its own text now.
 *
 * ctx.systems.stones: { object, stones, dispose }
 */

import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'
import { tint } from '../core/materials.js'
import { getScatter } from './scatter.js'

const ID = /^road-stone-(\d+)$/
/** The stone, in metres: across (x), deep (z), and the heights of its parts. */
const W = 0.8
const D = 0.4
const FOOT = { w: 0.86, d: 0.46, buried: 0.32, h: 0.14 }
const BODY = { y0: 0.14, y1: 0.72 }
const LIP = { w: 0.88, d: 0.48, h: 0.05 }
const CAP = { straight: 0.05, radius: 0.4 }
/** How far each stone is turned toward the oncoming car (radians). */
const TOWARD = (24 * Math.PI) / 180

const WHITE = '#f1ecdf'
const DUST = '#d4c8b0'
const YELLOW = '#f0b323'
const YELLOW_DEEP = '#d99a12'
const BAND = '#2d2825'
const INK = '#1d1915'

/** Atlas cell: the role panel (face of the body) over the year panel (face of the cap). */
const ROLE_PX = { w: 512, h: 370 }
const YEAR_PX = { w: 512, h: 176 }
const CELL = { w: 512, h: ROLE_PX.h + YEAR_PX.h }
const COLUMNS = 4
/** The painted faces, in metres. */
const ROLE_FACE = { w: 0.72, h: 0.52, y: (BODY.y0 + BODY.y1) / 2 + 0.01 }
const YEAR_FACE = { w: 0.64, h: 0.22, y: BODY.y1 + LIP.h + CAP.straight + 0.08 }
/** The whole stone is drawn this much larger than the block it replaces (a real highway stone stands about a metre). */
const SCALE = 1.3
const CAP_BASE = BODY.y1 + LIP.h

const Y_AXIS = new THREE.Vector3(0, 1, 0)

const hash = k => {
  const v = Math.sin(k * 12.9898 + 78.233) * 43758.5453
  return v - Math.floor(v)
}

/** 'COMMUNITY LEAD 2021' -> { role: 'COMMUNITY LEAD', year: '2021' }; a name without a year stays whole. */
function split(name) {
  const m = /^(.*\S)\s+(\d{4})$/.exec(String(name || '').trim())
  return m ? { role: m[1], year: m[2] } : { role: String(name || '').trim(), year: '' }
}

export async function create(ctx) {
  const blockout = ctx.systems.blockout
  if (!blockout || !blockout.pieces) return {}
  const found = []
  for (const piece of blockout.pieces.values()) {
    const m = ID.exec(piece.id)
    if (m) found.push({ piece, index: Number(m[1]) })
  }
  found.sort((a, b) => a.index - b.index)
  if (!found.length) return {}

  const scatter = (() => {
    try {
      return getScatter(ctx)
    } catch {
      return null
    }
  })()

  // ---- the lettering atlas
  const fontReady = typeof document !== 'undefined' && document.fonts && document.fonts.load
  if (fontReady) {
    try {
      await Promise.race([document.fonts.load('800 64px Inter'), new Promise(resolve => setTimeout(resolve, 1500))])
    } catch {
      /* the fallback sans below is fine */
    }
  }
  const low = ctx.quality && ctx.quality.tier === 'low'
  const px = low ? 0.5 : 1
  const rows = Math.ceil(found.length / COLUMNS)
  const canvas = document.createElement('canvas')
  canvas.width = CELL.w * COLUMNS * px
  canvas.height = CELL.h * rows * px
  const g = canvas.getContext('2d')
  g.scale(px, px)
  g.fillStyle = INK
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const FAMILY = 'Inter, "Helvetica Neue", Arial, sans-serif'
  const WEIGHT = 800

  /**
   * The largest type that fits: the whole role on one line, or broken after any
   * word into two, squeezed sideways (as highway lettering is) down to CONDENSE.
   */
  const CONDENSE = 0.66
  function fit(role, maxW, maxH, maxSize) {
    const words = role.split(/\s+/)
    const options = [[role]]
    for (let i = 1; i < words.length; i++) options.push([words.slice(0, i).join(' '), words.slice(i).join(' ')])
    let best = null
    g.font = `${WEIGHT} 100px ${FAMILY}`
    for (const lines of options) {
      const widest = Math.max(...lines.map(line => g.measureText(line).width))
      const natural = (100 * maxW) / widest
      const size = Math.min(maxSize, natural / CONDENSE, maxH / (lines.length * 1.14))
      if (!best || size > best.size * 1.02) best = { lines, size, squeeze: Math.min(1, natural / size) }
    }
    return best
  }
  function text(string, cx, cy, size, squeeze = 1) {
    g.font = `${WEIGHT} ${size}px ${FAMILY}`
    g.lineJoin = 'round'
    g.lineWidth = Math.max(1, size * 0.05)
    g.strokeStyle = INK
    g.save()
    g.translate(cx, cy)
    g.scale(squeeze, 1)
    g.strokeText(string, 0, 0)
    g.fillText(string, 0, 0)
    g.restore()
  }
  const cells = found.map((entry, i) => {
    const x0 = (i % COLUMNS) * CELL.w
    const y0 = Math.floor(i / COLUMNS) * CELL.h
    const { role, year } = split(entry.piece.name)
    // the role: one or two lines, uppercase, between two painted rules
    const f = fit(role.toUpperCase(), ROLE_PX.w - 36, ROLE_PX.h - 64, 160)
    const lineH = f.size * 1.14
    const top = y0 + ROLE_PX.h / 2 - (lineH * (f.lines.length - 1)) / 2
    f.lines.forEach((line, k) => text(line, x0 + ROLE_PX.w / 2, top + k * lineH + f.size * 0.04, f.size, f.squeeze))
    g.fillRect(x0 + 28, y0 + 18, ROLE_PX.w - 56, 8)
    g.fillRect(x0 + 28, y0 + ROLE_PX.h - 26, ROLE_PX.w - 56, 8)
    // the year on the yellow cap
    if (year) {
      g.letterSpacing = '6px'
      text(year, x0 + YEAR_PX.w / 2 + 3, y0 + ROLE_PX.h + YEAR_PX.h / 2 + 5, 160)
      g.letterSpacing = '0px'
    }
    return { x0, y0 }
  })
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter

  const W_ATLAS = CELL.w * COLUMNS
  const H_ATLAS = CELL.h * rows
  /** A flat panel facing +z with the atlas rectangle (px: x, y, w, h from the top left) on it. */
  function panel(w, h, rect) {
    const geometry = new THREE.PlaneGeometry(w, h)
    const uv = geometry.attributes.uv
    const u0 = rect.x / W_ATLAS
    const u1 = (rect.x + rect.w) / W_ATLAS
    const v0 = 1 - (rect.y + rect.h) / H_ATLAS
    const v1 = 1 - rect.y / H_ATLAS
    uv.setXY(0, u0, v1)
    uv.setXY(1, u1, v1)
    uv.setXY(2, u0, v0)
    uv.setXY(3, u1, v0)
    return geometry
  }

  // ---- the stones
  const parts = []
  const letters = []
  const colliders = []
  const placed = []
  const tmp = new THREE.Object3D()

  function push(geometry, color, matrix, list = parts) {
    let flat = geometry.index ? geometry.toNonIndexed() : geometry
    if (flat !== geometry) geometry.dispose()
    if (flat.attributes.uv && list === parts) flat.deleteAttribute('uv')
    if (typeof color === 'function') {
      const position = flat.attributes.position
      const data = new Float32Array(position.count * 3)
      const c = new THREE.Color()
      for (let i = 0; i < position.count; i++) {
        c.set(color(position.getY(i)))
        data[i * 3] = c.r
        data[i * 3 + 1] = c.g
        data[i * 3 + 2] = c.b
      }
      flat.setAttribute('color', new THREE.BufferAttribute(data, 3))
    } else if (color) {
      tint(flat, color)
    }
    flat.applyMatrix4(matrix)
    list.push(flat)
  }

  const capShape = new THREE.Shape()
  capShape.moveTo(-W / 2, 0)
  capShape.lineTo(W / 2, 0)
  capShape.lineTo(W / 2, CAP.straight)
  capShape.absarc(0, CAP.straight, CAP.radius, 0, Math.PI, false)
  capShape.lineTo(-W / 2, 0)

  const star = new THREE.Vector3()
  const forward = new THREE.Vector3()
  found.forEach((entry, i) => {
    const piece = entry.piece
    const ground = ctx.terrain ? ctx.terrain.heightAt(piece.x, piece.z) : piece.y
    // the block's face looks across the road (+z in its frame); turn it back toward the oncoming car
    const heading = piece.facing + Math.PI / 2
    forward.set(Math.sin(heading), 0, Math.cos(heading))
    star.set(Math.sin(piece.facing), 0, Math.cos(piece.facing))
    star.multiplyScalar(Math.cos(TOWARD)).addScaledVector(forward, -Math.sin(TOWARD))
    const yaw = Math.atan2(star.x, star.z)
    // a hair of lean, never the same twice
    const lean = (hash(i + 3) - 0.5) * 0.035
    const roll = (hash(i + 17) - 0.5) * 0.03
    tmp.position.set(piece.x, ground, piece.z)
    tmp.rotation.set(lean, yaw, roll, 'YXZ')
    tmp.scale.set(SCALE, SCALE, SCALE)
    tmp.updateMatrix()
    const matrix = tmp.matrix.clone()
    const local = (y, z = 0) => new THREE.Matrix4().multiplyMatrices(matrix, new THREE.Matrix4().makeTranslation(0, y, z))

    // whitewash a little browner toward the ground, and a little different on every stone
    const wash = new THREE.Color(WHITE).multiplyScalar(0.96 + hash(i + 40) * 0.06)
    const dust = new THREE.Color(DUST)
    const white = y => {
      const t = Math.min(1, Math.max(0, (y - BODY.y0) / 0.28))
      return wash.clone().lerp(dust, (1 - t) * 0.55).getStyle()
    }
    push(new THREE.BoxGeometry(FOOT.w, FOOT.buried + FOOT.h, FOOT.d), BAND, local((FOOT.h - FOOT.buried) / 2))
    // the body's vertex colours are read from the box's own local y: shift it to the stone's frame
    push(new THREE.BoxGeometry(W, BODY.y1 - BODY.y0, D, 1, 3, 1), y => white(y + (BODY.y0 + BODY.y1) / 2), local((BODY.y0 + BODY.y1) / 2))
    const lip = new THREE.Color(YELLOW_DEEP).multiplyScalar(0.97 + hash(i + 60) * 0.06)
    push(new THREE.BoxGeometry(LIP.w, LIP.h, LIP.d), lip, local(BODY.y1 + LIP.h / 2))
    const cap = new THREE.ExtrudeGeometry(capShape, { depth: D, bevelEnabled: false, curveSegments: 14 })
    cap.translate(0, 0, -D / 2)
    push(cap, new THREE.Color(YELLOW).multiplyScalar(0.97 + hash(i + 80) * 0.06), local(CAP_BASE))

    // painted faces, a hair proud of the stone
    const cell = cells[i]
    const role = panel(ROLE_FACE.w, ROLE_FACE.h, { x: cell.x0, y: cell.y0, w: ROLE_PX.w, h: ROLE_PX.h })
    push(role, null, local(ROLE_FACE.y, D / 2 + 0.004), letters)
    if (split(piece.name).year) {
      const year = panel(YEAR_FACE.w, YEAR_FACE.h, { x: cell.x0, y: cell.y0 + ROLE_PX.h, w: YEAR_PX.w, h: YEAR_PX.h })
      push(year, null, local(YEAR_FACE.y, D / 2 + 0.004), letters)
    }

    placed.push({ index: entry.index, id: piece.id, x: piece.x, z: piece.z, y: ground, yaw })
    if (scatter && scatter.excl) scatter.excl.circle(piece.x, piece.z, 1.1, 'site')
  })

  // ---- build: one mesh for the stone, one for the lettering
  const root = new THREE.Group()
  root.name = 'stones'
  let matte
  try {
    matte = ctx.materials.get('Matte')
  } catch {
    matte = new THREE.MeshLambertMaterial({ vertexColors: true })
  }
  const body = new THREE.Mesh(merge(parts, ['position', 'normal', 'color']), matte)
  body.name = 'stones-body'
  body.castShadow = true
  body.receiveShadow = true
  root.add(body)
  const paint = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
  const lettering = new THREE.Mesh(merge(letters, ['position', 'normal', 'uv']), paint)
  lettering.name = 'stones-lettering'
  lettering.renderOrder = 2
  root.add(lettering)
  ctx.renderer.scene.add(root)
  root.updateMatrixWorld(true)

  // ---- colliders: the stone's own size, where the block's was
  const q = new THREE.Quaternion()
  for (const stone of placed) {
    q.setFromAxisAngle(Y_AXIS, stone.yaw)
    colliders.push(
      ctx.physics.addStatic(
        ctx.RAPIER.ColliderDesc.cuboid(0.43 * SCALE, 0.6 * SCALE, 0.23 * SCALE)
          .setTranslation(stone.x, stone.y + 0.6 * SCALE, stone.z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setCollisionGroups(GROUPS.world)
      )
    )
    blockout.hide(stone.id)
  }

  function dispose() {
    for (const collider of colliders) ctx.physics.remove(collider)
    colliders.length = 0
    root.removeFromParent()
    body.geometry.dispose()
    lettering.geometry.dispose()
    paint.dispose()
    texture.dispose()
    for (const stone of placed) blockout.show(stone.id)
  }

  return { object: root, stones: placed, dispose }
}

/** Non-indexed geometries with the named attributes, as one. */
function merge(list, names) {
  let count = 0
  for (const geometry of list) count += geometry.attributes.position.count
  const out = new THREE.BufferGeometry()
  for (const name of names) {
    const size = list[0].attributes[name].itemSize
    const data = new Float32Array(count * size)
    let offset = 0
    for (const geometry of list) {
      data.set(geometry.attributes[name].array, offset * size)
      offset += geometry.attributes.position.count
    }
    out.setAttribute(name, new THREE.BufferAttribute(data, size))
  }
  for (const geometry of list) geometry.dispose()
  out.computeBoundingSphere()
  return out
}
