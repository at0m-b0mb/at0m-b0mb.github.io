/**
 * WebGLRenderer, scene, camera, resize and the device-pixel-ratio policy.
 * `composer` stays null until post.js installs one; render() then uses it.
 *
 * Sizing: the canvas is laid out by CSS and never styled from here. Its
 * drawing buffer is CSS size x min(devicePixelRatio, tier cap), re-read on
 * every resize, on every change of the device pixel ratio (browser zoom, a
 * move to another screen) and whenever the tier changes. While the cap is not
 * in the way the buffer matches the device pixels exactly, also at fractional
 * zoom levels, so the picture is never resampled.
 */
import * as THREE from 'three'

const BASE_FOV = 42
const MIN_HORIZONTAL_FOV = 40
const MAX_FOV = 62
const NEAR = 0.5
const FAR = 1600
const INITIAL_DPR_CAP = 1.5

/**
 * Depth fit. The depth buffer has 24 bits and spends them close to the near plane: with near at 0.5 m one
 * step is about z^2 / 8.4e6 m (7 mm at 240 m, 13 cm at 1040 m), so from a raised camera faces a little apart
 * (water on a bank, a pad on the ground, a roof on a parapet) fight. The step shrinks as near grows, so
 * fitDepth() moves the near plane out to `share` of the camera's clearance: the distance from the camera to
 * the nearest bounding box of anything drawn (instances one by one), less `margin` for sway, skinning and a
 * frame of movement. Nothing drawn is that close, so nothing is clipped. In the street the clearance is a
 * few metres and near stays at `minNear`; over the roofs and in the high views it grows, up to `maxNear`
 * (below the nearest sky piece on every tier). The far plane stays the tier's (sky.js keeps it in
 * camera.userData.baseFar) unless the camera stands so high that the ground would fall beyond it.
 */
const DEPTH_FIT = Object.freeze({ minNear: 0.5, maxNear: 200, share: 0.5, margin: 1.5, loose: 3, farReach: 1.8, farMargin: 300, bigMesh: 160, cell: 24 })
const _fitBox = new THREE.Box3()
const _fitSphere = new THREE.Sphere()
const _fitPoint = new THREE.Vector3()
const _fitMatrix = new THREE.Matrix4()

/**
 * The soft shadow edge. three r187's PCF filter takes five taps on a disc turned by a noise of the
 * screen pixel (interleavedGradientNoise( gl_FragCoord.xy )), so every penumbra is a grain fixed to
 * the screen that crawls over the land whenever the camera moves, and resamples whenever the sun turns.
 * In its place, a 5x5 tent on the shadow map's own texel grid (nine hardware-filtered taps, after
 * Castano's filter for The Witness): no noise at all, so the edge stays on the surface, keeps its
 * softness, and comes out the same when the shadow box steps by whole texels behind the car.
 * The tent's width is fixed, so shadow.radius is not read. The filter must be in the chunk before the
 * first material compiles: three's program cache key does not include chunk text. Directional and
 * spot shadows share this getShadow(); point shadows have their own and are left as they are.
 */
const SHADOW_FILTER_FROM = 'vec2 texelSize = vec2( 1.0 ) / shadowMapSize;'
const SHADOW_FILTER_TO = ') * 0.2;'
const SHADOW_TENT = /* glsl */ `vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
				vec2 tentUv = shadowCoord.xy * shadowMapSize;
				vec2 tentBase = floor( tentUv + 0.5 );
				vec2 st = tentUv + 0.5 - tentBase;
				tentBase = ( tentBase - 0.5 ) * texelSize;
				vec3 uw = vec3( 4.0 - 3.0 * st.x, 7.0, 1.0 + 3.0 * st.x );
				vec3 vw = vec3( 4.0 - 3.0 * st.y, 7.0, 1.0 + 3.0 * st.y );
				vec3 uo = vec3( ( 3.0 - 2.0 * st.x ) / uw.x - 2.0, ( 3.0 + st.x ) / 7.0, st.x / uw.z + 2.0 ) * texelSize.x;
				vec3 vo = vec3( ( 3.0 - 2.0 * st.y ) / vw.x - 2.0, ( 3.0 + st.y ) / 7.0, st.y / vw.z + 2.0 ) * texelSize.y;
				shadow = (
					uw.x * vw.x * texture( shadowMap, vec3( tentBase + vec2( uo.x, vo.x ), shadowCoord.z ) ) +
					uw.y * vw.x * texture( shadowMap, vec3( tentBase + vec2( uo.y, vo.x ), shadowCoord.z ) ) +
					uw.z * vw.x * texture( shadowMap, vec3( tentBase + vec2( uo.z, vo.x ), shadowCoord.z ) ) +
					uw.x * vw.y * texture( shadowMap, vec3( tentBase + vec2( uo.x, vo.y ), shadowCoord.z ) ) +
					uw.y * vw.y * texture( shadowMap, vec3( tentBase + vec2( uo.y, vo.y ), shadowCoord.z ) ) +
					uw.z * vw.y * texture( shadowMap, vec3( tentBase + vec2( uo.z, vo.y ), shadowCoord.z ) ) +
					uw.x * vw.z * texture( shadowMap, vec3( tentBase + vec2( uo.x, vo.z ), shadowCoord.z ) ) +
					uw.y * vw.z * texture( shadowMap, vec3( tentBase + vec2( uo.y, vo.z ), shadowCoord.z ) ) +
					uw.z * vw.z * texture( shadowMap, vec3( tentBase + vec2( uo.z, vo.z ), shadowCoord.z ) )
				) * ( 1.0 / 144.0 );`

function patchShadowFilter() {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment
  if (chunk.includes('tentBase')) return
  const from = chunk.indexOf(SHADOW_FILTER_FROM)
  const to = from < 0 ? -1 : chunk.indexOf(SHADOW_FILTER_TO, from)
  // Another three.js release: keep its own filter rather than guess at its text.
  if (to < 0 || !chunk.slice(from, to).includes('interleavedGradientNoise( gl_FragCoord.xy )')) return
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, from) + SHADOW_TENT + chunk.slice(to + SHADOW_FILTER_TO.length)
}
patchShadowFilter()

/**
 * Vertical field of view for a viewport: constant on landscape screens,
 * widened on portrait ones so the horizontal view does not collapse.
 * @param {number} aspect width / height
 * @param {number} [base] vertical fov in degrees on landscape screens
 */
export function fovForAspect(aspect, base = BASE_FOV) {
  const needed = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(MIN_HORIZONTAL_FOV / 2)) / aspect))
  return THREE.MathUtils.clamp(needed, base, Math.max(base, MAX_FOV))
}

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const canvas = document.getElementById('world')
  if (!canvas) throw new Error('renderer: <canvas id="world"> is missing')

  const instance = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  instance.outputColorSpace = THREE.SRGBColorSpace
  // Neutral keeps the painted vertex colours where ACES would shift and
  // desaturate them; it only rolls off the highlights.
  instance.toneMapping = THREE.NeutralToneMapping
  instance.toneMappingExposure = ctx.mood.exposure
  instance.shadowMap.enabled = true
  instance.shadowMap.type = THREE.PCFShadowMap
  // Counted per frame in render(), so shadow and post passes add up.
  instance.info.autoReset = false
  // Until a sky dome exists the background is the haze itself, so far land melts into it without an edge.
  instance.setClearColor(ctx.mood.fogColor)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, NEAR, FAR)
  camera.position.set(60, 70, 150)
  camera.lookAt(0, 0, 0)
  scene.add(camera)

  /** w, h: CSS pixels. dpr: the ratio in use. pixelWidth, pixelHeight: the drawing buffer. */
  const size = { w: 0, h: 0, dpr: 1, pixelWidth: 0, pixelHeight: 0 }
  const resizeListeners = new Set()
  /** The canvas box in device pixels as the browser reports it, when it does. */
  const deviceBox = { w: 0, h: 0 }
  let dprCap = INITIAL_DPR_CAP
  let dirty = true

  const api = {
    instance,
    scene,
    camera,
    canvas,
    size,
    composer: null,
    baseFov: BASE_FOV,
    fovForAspect: (aspect, base = api.baseFov) => fovForAspect(aspect, base),
    render,
    fitDepth,
    onResize,
    setQuality,
    dispose,
  }

  function applySize() {
    dirty = false
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (w === 0 || h === 0) {
      size.w = w
      size.h = h
      return
    }
    const device = window.devicePixelRatio || 1
    const dpr = Math.min(device, dprCap)
    let pixelWidth = Math.max(1, Math.round(w * dpr))
    let pixelHeight = Math.max(1, Math.round(h * dpr))
    // clientWidth is a rounded number of CSS pixels. Uncapped, the browser's own
    // device-pixel measurement is the truth, as long as it belongs to this layout.
    const fresh = Math.abs(deviceBox.w - w * device) <= device + 1 && Math.abs(deviceBox.h - h * device) <= device + 1
    if (dpr === device && fresh) {
      pixelWidth = deviceBox.w
      pixelHeight = deviceBox.h
    }
    if (w === size.w && h === size.h && dpr === size.dpr && pixelWidth === size.pixelWidth && pixelHeight === size.pixelHeight) return

    size.w = w
    size.h = h
    size.dpr = dpr
    size.pixelWidth = pixelWidth
    size.pixelHeight = pixelHeight
    instance.setPixelRatio(dpr)
    // three.js floors (size x ratio): a hundredth of a pixel on top keeps the product from landing just below the integer.
    instance.setSize((pixelWidth + 0.01) / dpr, (pixelHeight + 0.01) / dpr, false)
    camera.aspect = pixelWidth / pixelHeight
    camera.fov = fovForAspect(camera.aspect, api.baseFov)
    camera.updateProjectionMatrix()
    for (const fn of resizeListeners) fn(w, h, dpr)
  }

  function invalidate() {
    dirty = true
    // A stopped loop would leave the old frame stretched over the new size.
    if (ctx.loop && ctx.loop.paused && !document.hidden) render()
  }

  /** Draw one frame (through the composer when post.js installed one). Never draws at 0x0. */
  function render() {
    if (dirty) applySize()
    if (size.w === 0 || size.h === 0) return
    instance.info.reset()
    if (api.composer) api.composer.render(ctx.loop ? ctx.loop.dt : 0)
    else instance.render(scene, camera)
  }

  /**
   * Fit the near and far planes to where the camera stands (see DEPTH_FIT). Run by the camera rig once it
   * has placed the camera for the frame.
   * @param {(x: number, z: number) => number} [groundAt] the ground's height, for the far plane
   */
  function fitDepth(groundAt) {
    const p = camera.position
    const clear = clearance(p)
    const want = THREE.MathUtils.clamp(DEPTH_FIT.share * (clear - DEPTH_FIT.margin), DEPTH_FIT.minNear, DEPTH_FIT.maxNear)
    // Down at once (something came close); up only in steps, so a person walking by does not re-fit every frame.
    let changed = false
    if (want < camera.near || want > camera.near * 1.2) {
      camera.near = want
      changed = true
    }
    const baseFar = camera.userData.baseFar || FAR
    const height = groundAt ? p.y - groundAt(p.x, p.z) : p.y
    const far = Math.max(baseFar, height * DEPTH_FIT.farReach + DEPTH_FIT.farMargin)
    if (Math.abs(far - camera.far) > 1) {
      camera.far = far
      changed = true
    }
    if (changed) camera.updateProjectionMatrix()
  }

  /** The distance from p to the nearest bounding box of anything drawn; 0 when something cannot be bounded. */
  function clearance(p) {
    // Nearer than this and near stays at minNear whatever else is found: stop looking.
    const enough = DEPTH_FIT.minNear / DEPTH_FIT.share + DEPTH_FIT.margin
    let best = Infinity
    const stack = [scene]
    while (stack.length) {
      const o = stack.pop()
      if (!o.visible || o.userData.noDepthFit) continue
      for (let i = 0; i < o.children.length; i++) stack.push(o.children[i])
      if (!(o.isMesh || o.isLine || o.isPoints || o.isSprite)) continue
      const d = o.isBatchedMesh ? batchedClearance(o, p, best) : o.isInstancedMesh ? instancedClearance(o, p, best) : shapeClearance(o, p)
      if (d < best) best = d
      if (best <= enough) return best
    }
    return best
  }

  function shapeClearance(o, p) {
    const g = o.geometry
    if (!g || !g.attributes || !g.attributes.position) return 0
    // Points and lines may be rewritten every frame: measure their vertices themselves.
    if (o.isPoints || o.isLine) {
      const a = g.attributes.position
      if (a.count > 4096) return 0
      let best = Infinity
      for (let i = 0; i < a.count; i++) {
        _fitPoint.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld)
        best = Math.min(best, _fitPoint.distanceTo(p))
      }
      return best - DEPTH_FIT.loose
    }
    if (o.isSprite) {
      _fitPoint.setFromMatrixPosition(o.matrixWorld)
      return _fitPoint.distanceTo(p) - o.matrixWorld.getMaxScaleOnAxis() - DEPTH_FIT.loose
    }
    if (o.isSkinnedMesh || g.morphAttributes.position) {
      if (!g.boundingSphere) g.computeBoundingSphere()
      _fitSphere.copy(g.boundingSphere).applyMatrix4(o.matrixWorld)
      return _fitSphere.distanceToPoint(p) - DEPTH_FIT.loose
    }
    if (!g.boundingBox) g.computeBoundingBox()
    const size = g.boundingBox.max.x - g.boundingBox.min.x + g.boundingBox.max.z - g.boundingBox.min.z
    if (!(size > DEPTH_FIT.bigMesh) || o.matrixWorld.determinant() === 0) return _fitBox.copy(g.boundingBox).applyMatrix4(o.matrixWorld).distanceToPoint(p)
    // A wide mesh (the land round the world, a terrain tile, a road, the sea) has a box that reaches over
    // everything near it: measure its cells instead, in its own space.
    const cells = cellsOf(g)
    _fitPoint.copy(p).applyMatrix4(_fitMatrix.copy(o.matrixWorld).invert())
    const e = o.matrixWorld.elements
    const scale = Math.sqrt(Math.min(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]))
    let best = Infinity
    for (let i = 0; i < cells.length; i += 6) {
      const dx = Math.max(cells[i] - _fitPoint.x, 0, _fitPoint.x - cells[i + 3])
      const dy = Math.max(cells[i + 1] - _fitPoint.y, 0, _fitPoint.y - cells[i + 4])
      const dz = Math.max(cells[i + 2] - _fitPoint.z, 0, _fitPoint.z - cells[i + 5])
      const d = dx * dx + dy * dy + dz * dz
      if (d < best) best = d
    }
    return Math.sqrt(best) * scale
  }

  /** Boxes of a wide geometry on a grid of at most 32 x 32 cells (each triangle counted in every cell its box
   * crosses), as [minX, minY, minZ, maxX, maxY, maxZ] per non-empty cell. Built once per geometry. */
  const cellCache = new WeakMap()
  function cellsOf(g) {
    let cells = cellCache.get(g)
    if (cells) return cells
    const b = g.boundingBox
    const step = Math.max(DEPTH_FIT.cell, (b.max.x - b.min.x) / 32, (b.max.z - b.min.z) / 32)
    const nx = Math.max(1, Math.ceil((b.max.x - b.min.x) / step))
    const nz = Math.max(1, Math.ceil((b.max.z - b.min.z) / step))
    const grid = new Float32Array(nx * nz * 6)
    for (let i = 0; i < nx * nz; i++) grid.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], i * 6)
    const pos = g.attributes.position
    const index = g.index
    const count = index ? index.count : pos.count
    const at = k => (index ? index.getX(k) : k)
    for (let t = 0; t + 2 < count; t += 3) {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
      for (let k = 0; k < 3; k++) {
        const v = at(t + k)
        const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v)
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z)
        x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z)
      }
      const i0 = Math.min(nx - 1, Math.floor((x0 - b.min.x) / step)), i1 = Math.min(nx - 1, Math.floor((x1 - b.min.x) / step))
      const j0 = Math.min(nz - 1, Math.floor((z0 - b.min.z) / step)), j1 = Math.min(nz - 1, Math.floor((z1 - b.min.z) / step))
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const c = (j * nx + i) * 6
          grid[c] = Math.min(grid[c], x0); grid[c + 1] = Math.min(grid[c + 1], y0); grid[c + 2] = Math.min(grid[c + 2], z0)
          grid[c + 3] = Math.max(grid[c + 3], x1); grid[c + 4] = Math.max(grid[c + 4], y1); grid[c + 5] = Math.max(grid[c + 5], z1)
        }
      }
    }
    const kept = []
    for (let c = 0; c < grid.length; c += 6) if (grid[c] !== Infinity) for (let k = 0; k < 6; k++) kept.push(grid[c + k])
    cells = new Float32Array(kept)
    cellCache.set(g, cells)
    return cells
  }

  /** Instance by instance: its bounding sphere first, the box only for the ones that could be nearest. */
  function batchedClearance(o, p, best) {
    const info = o._instanceInfo
    const data = o._matricesTexture && o._matricesTexture.image && o._matricesTexture.image.data
    if (!info || !data || typeof o.getBoundingSphereAt !== 'function') return 0
    for (let i = 0; i < info.length; i++) {
      const it = info[i]
      if (!it.active || !it.visible) continue
      _fitMatrix.fromArray(data, i * 16).premultiply(o.matrixWorld)
      if (!o.getBoundingSphereAt(it.geometryIndex, _fitSphere)) return 0
      if (_fitSphere.applyMatrix4(_fitMatrix).distanceToPoint(p) >= best) continue
      if (!o.getBoundingBoxAt(it.geometryIndex, _fitBox)) return 0
      best = Math.min(best, _fitBox.applyMatrix4(_fitMatrix).distanceToPoint(p))
    }
    return best
  }

  function instancedClearance(o, p, best) {
    const g = o.geometry
    const data = o.instanceMatrix && o.instanceMatrix.array
    if (!g || !data) return 0
    if (!g.boundingSphere) g.computeBoundingSphere()
    if (!g.boundingBox) g.computeBoundingBox()
    for (let i = 0; i < o.count; i++) {
      _fitMatrix.fromArray(data, i * 16).premultiply(o.matrixWorld)
      if (_fitSphere.copy(g.boundingSphere).applyMatrix4(_fitMatrix).distanceToPoint(p) >= best) continue
      best = Math.min(best, _fitBox.copy(g.boundingBox).applyMatrix4(_fitMatrix).distanceToPoint(p))
    }
    return best
  }

  /**
   * Be told about viewport changes.
   * @param {(w: number, h: number, dpr: number) => void} fn CSS width and height, and the pixel ratio in use
   * @returns {() => void} unsubscribe
   */
  function onResize(fn) {
    resizeListeners.add(fn)
    return () => resizeListeners.delete(fn)
  }

  /** The tier decides the pixel-ratio cap. */
  function setQuality(quality) {
    dprCap = quality.settings.dprCap
    invalidate()
  }

  const observer = new ResizeObserver(entries => {
    const box = entries[entries.length - 1].devicePixelContentBoxSize
    if (box && box[0]) {
      deviceBox.w = box[0].inlineSize
      deviceBox.h = box[0].blockSize
    }
    dirty = true
    // Observers run after layout and before the paint: drawn here, the frame that shows the new
    // size already has a buffer of that size, and a resize or a zoom step never shows a stretched picture.
    if (ctx.loop && ctx.loop.frame > 0 && !document.hidden) render()
  })
  try {
    observer.observe(canvas, { box: 'device-pixel-content-box' })
  } catch {
    observer.observe(canvas)
  }
  window.addEventListener('resize', invalidate)
  window.addEventListener('orientationchange', invalidate)

  // devicePixelRatio changes when the page is zoomed or the window moves to another screen.
  let dprQuery = null
  function watchDpr() {
    if (dprQuery) dprQuery.removeEventListener('change', onDprChange)
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    dprQuery.addEventListener('change', onDprChange)
  }
  function onDprChange() {
    invalidate()
    watchDpr()
  }
  watchDpr()

  function onContextLost(event) {
    event.preventDefault()
    if (ctx.loop) ctx.loop.pause('context-lost')
  }
  function onContextRestored() {
    dirty = true
    if (ctx.loop) ctx.loop.resume('context-lost')
  }
  canvas.addEventListener('webglcontextlost', onContextLost)
  canvas.addEventListener('webglcontextrestored', onContextRestored)

  const offMood = ctx.events.on('mood:change', () => {
    instance.setClearColor(ctx.mood.fogColor)
    instance.toneMappingExposure = ctx.mood.exposure
  })

  function dispose() {
    offMood()
    observer.disconnect()
    window.removeEventListener('resize', invalidate)
    window.removeEventListener('orientationchange', invalidate)
    if (dprQuery) dprQuery.removeEventListener('change', onDprChange)
    canvas.removeEventListener('webglcontextlost', onContextLost)
    canvas.removeEventListener('webglcontextrestored', onContextRestored)
    instance.dispose()
  }

  applySize()
  return api
}
