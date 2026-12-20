/**
 * Kit check: loads one asset pack and shows it the way the island engine lights it, so a pack can be judged
 * (and its data verified) in three.js before it goes anywhere near the world.
 *
 *   kitcheck.html?pack=<name>[&asset=<Root>][&cam=front|three-quarter|top|close][&spin=0|1][&colliders=1]
 *
 * One more switch, for looking at the data itself: &flat=1 draws COLOR_0 unlit (no sun, no shadows), which
 * shows exactly what the palette, gradient, jitter and baked occlusion add up to.
 *
 * What it does to the file:
 *   - materials are replaced, by contract name, with shared ones built like the engine's:
 *       Matte / Foliage / Cloth  MeshLambertMaterial, vertex colours (Cloth double sided)
 *       Gold / Glass             MeshStandardMaterial, fixed colour, RoomEnvironment reflections
 *       Glow                     MeshBasicMaterial, vertex colour x 1.5
 *       Screen                   MeshStandardMaterial, dark and glossy
 *     Foliage and Cloth sway in the vertex shader, weighted by the `_wind` attribute.
 *   - col_* and anchor_* nodes are hidden (colliders=1 draws them).
 *
 * What it reports, in window.__kit:
 *   ready      true once everything is loaded and two frames have been drawn (also true after a failure)
 *   pack, bytes, triangles
 *   assets     [{ name, triangles, materials, hasColor, hasWind, extras, colliders, anchors, size,
 *                 colorMin, colorMax, windMax, parts }]
 *   errors     [string]  anything that breaks the kit contract on this side of the pipeline
 *
 * The light values mirror the engine's "golden" mood (world/js/config.js); update them here if that changes.
 */
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

const MOOD = {
  sunDir: [-0.62, 0.44, 0.65],
  sunColor: '#ffe4c4',
  sunIntensity: 3.3,
  skyZenith: '#7fb0dd',
  skyHorizon: '#f7dcbb',
  groundBounce: '#d9c6a4',
  fogColor: '#f4d8b8',
  ambientIntensity: 1.3,
  exposure: 1.05,
}
// ?mood=sunIntensity:3,exposure:1.1,sunColor:ffe0bb lets a check try other light without editing this file
for (const pair of (new URLSearchParams(location.search).get('mood') || '').split(',')) {
  const [key, value] = pair.split(':')
  if (key in MOOD) MOOD[key] = typeof MOOD[key] === 'number' ? Number(value) : `#${value.replace(/^#/, '')}`
}
const GROUND = '#ead7a8' // palette "sand"
const MATERIAL_NAMES = ['Matte', 'Gold', 'Glass', 'Glow', 'Foliage', 'Cloth', 'Screen']
const WIND_MATERIALS = ['Foliage', 'Cloth']
const KINDS = ['static', 'dynamic', 'landmark', 'scatter']
const VIEWS = {
  // yaw from the front toward +X, elevation, both in degrees; fill = how much of the frame the content takes
  'three-quarter': { yaw: 30, pitch: 15, fill: 0.86 },
  front: { yaw: 0, pitch: 5, fill: 0.86 },
  top: { yaw: 0, pitch: 88, fill: 0.86 },
  close: { yaw: 24, pitch: 11, fill: 0.97 },
}
const LINEUP_YAW = 14 // the whole row is seen less from the side than a single asset

const params = new URLSearchParams(location.search)
const packName = (params.get('pack') || 'anchors').replace(/[^A-Za-z0-9_-]/g, '')
const onlyAsset = params.get('asset')
const viewName = VIEWS[params.get('cam')] ? params.get('cam') : 'three-quarter'
const spin = params.get('spin') === '1'
const showColliders = params.get('colliders') === '1'
const flat = params.get('flat') === '1'

const kit = (window.__kit = { ready: false, pack: packName, bytes: 0, triangles: 0, assets: [], errors: [] })
const caption = document.getElementById('caption')

// ------------------------------------------------------------------------------------------------ renderer
const canvas = document.getElementById('view')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
renderer.toneMapping = THREE.NeutralToneMapping
renderer.toneMappingExposure = MOOD.exposure
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap

const scene = new THREE.Scene()
scene.fog = new THREE.Fog(MOOD.fogColor, 90, 700)
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 3000)

// sky: a soft horizon-to-zenith gradient on a big inward-facing sphere
{
  const geometry = new THREE.SphereGeometry(1500, 32, 16)
  const zenith = new THREE.Color(MOOD.skyZenith)
  const horizon = new THREE.Color(MOOD.skyHorizon)
  const position = geometry.attributes.position
  const colors = new Float32Array(position.count * 3)
  const c = new THREE.Color()
  for (let i = 0; i < position.count; i++) {
    const t = THREE.MathUtils.smoothstep(position.getY(i) / 1500, -0.02, 0.55)
    c.copy(horizon).lerp(zenith, t).toArray(colors, i * 3)
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const sky = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false })
  )
  sky.renderOrder = -1
  scene.add(sky)
}

const ground = new THREE.Mesh(new THREE.CircleGeometry(1400, 48), new THREE.MeshLambertMaterial({ color: GROUND }))
ground.rotation.x = -Math.PI / 2
ground.receiveShadow = true
scene.add(ground)

const sunDir = new THREE.Vector3(...MOOD.sunDir).normalize()
const sun = new THREE.DirectionalLight(MOOD.sunColor, MOOD.sunIntensity)
sun.castShadow = true
sun.shadow.radius = 3
scene.add(sun, sun.target)
const hemi = new THREE.HemisphereLight(
  new THREE.Color(MOOD.skyZenith).lerp(new THREE.Color(MOOD.skyHorizon), 0.4),
  MOOD.groundBounce,
  MOOD.ambientIntensity
)
scene.add(hemi)

// ------------------------------------------------------------------------------------------------ materials
const wind = { uTime: { value: 0 }, uWind: { value: new THREE.Vector3(1, 0, 0.6) } } // xy: direction (x, z), z: strength

const WIND_PARS = /* glsl */ `
attribute float _wind; // 0 rigid .. 1 free tip
uniform float uTime;
uniform vec3 uWind;
`
const WIND_MOVE = {
  sway: /* glsl */ `
  {
    vec3 windPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
    float gust = sin(dot(windPos.xz, uWind.xy) * 0.16 - uTime * 1.5) * 0.5 + 0.5;
    float rustle = sin(uTime * 3.7 + windPos.x * 1.3 + windPos.z * 1.7) * 0.2;
    transformed.xz += uWind.xy * ((0.3 + 0.7 * gust + rustle) * uWind.z * _wind * 0.28);
  }`,
  flutter: /* glsl */ `
  {
    vec3 windPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
    float wave = sin(dot(windPos.xz, uWind.xy) * 2.6 - uTime * 6.0) * 0.65 + sin(windPos.y * 3.1 + uTime * 4.3) * 0.35;
    transformed += normal * (wave * uWind.z * _wind * 0.12);
  }`,
}

function withWind(material, kind) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = wind.uTime
    shader.uniforms.uWind = wind.uWind
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WIND_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND_MOVE[kind]}`)
  }
  material.customProgramCacheKey = () => `kit-wind-${kind}`
  return material
}

const environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
const materials = {
  Matte: new THREE.MeshLambertMaterial({ name: 'Matte', vertexColors: true }),
  Foliage: withWind(new THREE.MeshLambertMaterial({ name: 'Foliage', vertexColors: true }), 'sway'),
  Cloth: withWind(new THREE.MeshLambertMaterial({ name: 'Cloth', vertexColors: true, side: THREE.DoubleSide }), 'flutter'),
  Gold: new THREE.MeshStandardMaterial({ name: 'Gold', color: 0xd9ad4e, metalness: 1, roughness: 0.3, envMap: environment }),
  Glass: new THREE.MeshStandardMaterial({
    // The world's Glass (core/materials.js); there it reflects the sky dome, here the studio room.
    name: 'Glass', color: 0x5e7286, metalness: 0, roughness: 0.15, envMap: environment, envMapIntensity: 1.3,
  }),
  Glow: new THREE.MeshBasicMaterial({ name: 'Glow', vertexColors: true, color: new THREE.Color(1.5, 1.5, 1.5) }),
  Screen: new THREE.MeshStandardMaterial({
    name: 'Screen', color: 0x000000, metalness: 0, roughness: 0.22, emissive: 0x0a0a0c, envMap: environment,
  }),
}
const unknownMaterial = new THREE.MeshBasicMaterial({ name: 'Unknown', color: 0xff00ff })
const flatMaterial = new THREE.MeshBasicMaterial({ name: 'Flat', vertexColors: true, side: THREE.DoubleSide, fog: false })
const colliderMaterial = new THREE.MeshBasicMaterial({ color: 0x1166ff, wireframe: true, fog: false, toneMapped: false })

// ------------------------------------------------------------------------------------------------ inspection
/** The name the pack builder gave a node: GLTFLoader renames duplicates and keeps the original in userData. */
const authoredName = (node) => node.userData?.name ?? node.name

function attributeRange(attribute, itemSize) {
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < attribute.count; i++) {
    let v = attribute.getX(i)
    if (itemSize >= 3) v = 0.2126 * v + 0.7152 * attribute.getY(i) + 0.0722 * attribute.getZ(i)
    if (v < min) min = v
    if (v > max) max = v
  }
  return [min, max]
}

const round = (v, digits = 3) => Number(v.toFixed(digits))

/** Swap materials, hide the helpers, and describe one top-level node of the pack. */
function inspect(root) {
  const name = authoredName(root)
  const info = {
    name, triangles: 0, materials: [], hasColor: true, hasWind: null, extras: {}, colliders: [], anchors: [],
    size: [0, 0, 0], colorMin: null, colorMax: null, windMax: null, parts: [],
  }
  const fail = (message) => kit.errors.push(`${name}: ${message}`)
  for (const [key, value] of Object.entries(root.userData || {})) if (key !== 'name') info.extras[key] = value
  if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) fail('root name is not PascalCase')
  if (!KINDS.includes(info.extras.kind)) fail(`extras.kind is ${JSON.stringify(info.extras.kind)}`)
  if (typeof info.extras.category !== 'string' || !info.extras.category) fail('extras.category is missing')
  if (!(info.extras.footprint_r > 0)) fail('extras.footprint_r is missing')
  if (info.extras.kind === 'dynamic' && !(info.extras.mass > 0)) fail('dynamic asset without extras.mass')

  const helpers = []
  let colorMin = Infinity
  let colorMax = -Infinity
  let windMax = -Infinity
  root.updateWorldMatrix(true, true)
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert()
  root.traverse((node) => {
    if (node === root) return
    const nodeName = authoredName(node)
    let helper = null
    for (let n = node; n && n !== root; n = n.parent) {
      const nn = authoredName(n)
      if (nn.startsWith('col_') || nn.startsWith('anchor_')) helper = n
    }
    if (helper) {
      if (helper !== node) return
      if (nodeName.startsWith('col_')) {
        if (!/^col_(box|cyl|sphere|hull|tri)_\d{2,3}$/.test(nodeName)) fail(`collider name ${nodeName}`)
        info.colliders.push(nodeName)
      } else {
        const p = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld).applyMatrix4(toRoot)
        const extras = {}
        for (const [key, value] of Object.entries(node.userData || {})) if (key !== 'name') extras[key] = value
        info.anchors.push({ name: nodeName, position: [round(p.x), round(p.y), round(p.z)], extras })
      }
      helpers.push(node)
      return
    }
    if (!node.isMesh) return
    const materialName = (node.material?.name || '').replace(/\.\d+$/, '')
    const geometry = node.geometry
    const triangles = (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3
    info.triangles += triangles
    info.parts.push({ node: authoredName(node.parent === root ? node : node.parent), material: materialName, triangles })
    if (!info.materials.includes(materialName)) info.materials.push(materialName)
    if (!MATERIAL_NAMES.includes(materialName)) fail(`material "${materialName}" is not in the contract`)
    const color = geometry.attributes.color
    if (!color) {
      info.hasColor = false
      fail(`${materialName} primitive without COLOR_0`)
    } else {
      const [lo, hi] = attributeRange(color, 3)
      colorMin = Math.min(colorMin, lo)
      colorMax = Math.max(colorMax, hi)
    }
    if (WIND_MATERIALS.includes(materialName)) {
      const windAttribute = geometry.attributes._wind
      if (!windAttribute) {
        info.hasWind = false
        fail(`${materialName} primitive without _wind`)
      } else {
        if (info.hasWind === null) info.hasWind = true
        windMax = Math.max(windMax, attributeRange(windAttribute, 1)[1])
      }
    }
    node.material = flat && color ? flatMaterial : materials[materialName] || unknownMaterial
    node.castShadow = materialName !== 'Glow' && !flat
    node.receiveShadow = !flat
  })
  for (const node of helpers) {
    if (!showColliders) {
      node.visible = false
    } else if (authoredName(node).startsWith('col_')) {
      node.traverse((n) => {
        if (n.isMesh) n.material = colliderMaterial
      })
    } else {
      node.add(new THREE.AxesHelper(0.5))
    }
  }
  if (info.triangles === 0) fail('no render mesh')
  if (colorMin !== Infinity) {
    info.colorMin = round(colorMin)
    info.colorMax = round(colorMax)
  }
  if (windMax !== -Infinity) info.windMax = round(windMax)
  const box = renderBounds(root)
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3())
    info.size = [round(size.x, 2), round(size.y, 2), round(size.z, 2)]
    if (box.min.y > 0.05 && !info.extras.floating) fail(`lowest point is ${round(box.min.y, 2)} m above the ground`)
  }
  return info
}

/** Bounds of what is drawn (colliders and anchors left out), in world space. */
function renderBounds(object) {
  const box = new THREE.Box3()
  object.updateWorldMatrix(true, true)
  object.traverse((node) => {
    if (!node.isMesh || node.material === colliderMaterial) return
    for (let n = node; n; n = n.parent) if (!n.visible) return
    node.geometry.computeBoundingBox()
    box.union(new THREE.Box3().copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld))
  })
  return box
}

// ------------------------------------------------------------------------------------------------ view
const content = new THREE.Group()
scene.add(content)
const view = { target: new THREE.Vector3(), yaw: 0, pitch: 0, distance: 10, box: new THREE.Box3(), corners: [], touched: false }

function viewDirection() {
  return new THREE.Vector3(Math.sin(view.yaw) * Math.cos(view.pitch), Math.sin(view.pitch), Math.cos(view.yaw) * Math.cos(view.pitch))
}

/** Put the camera where everything shown fills the frame: fit on each asset's own box, then centre the picture. */
function fitCamera() {
  const { yaw, pitch, fill } = VIEWS[viewName]
  if (!view.touched) {
    view.yaw = THREE.MathUtils.degToRad(!onlyAsset && viewName === 'three-quarter' ? LINEUP_YAW : yaw)
    view.pitch = THREE.MathUtils.degToRad(pitch)
  }
  view.box.getCenter(view.target)
  view.distance = Math.max(view.box.getSize(new THREE.Vector3()).length(), 1) * 2
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
  const tanH = tanV * camera.aspect
  const p = new THREE.Vector3()
  for (let pass = 0; pass < 6; pass++) {
    placeCamera()
    camera.updateMatrixWorld()
    const inverse = camera.matrixWorldInverse.copy(camera.matrixWorld).invert()
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (const corner of view.corners) {
      p.copy(corner).applyMatrix4(inverse)
      const depth = Math.max(-p.z, 0.05)
      x0 = Math.min(x0, p.x / depth / tanH)
      x1 = Math.max(x1, p.x / depth / tanH)
      y0 = Math.min(y0, p.y / depth / tanV)
      y1 = Math.max(y1, p.y / depth / tanV)
    }
    // slide the target to the middle of what is seen, then scale the distance to the wider of the two extents
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
    view.target.addScaledVector(right, ((x0 + x1) / 2) * tanH * view.distance)
    view.target.addScaledVector(up, ((y0 + y1) / 2) * tanV * view.distance)
    view.distance *= Math.max((x1 - x0) / 2, (y1 - y0) / 2, 1e-3) / fill
  }
  placeCamera()
}

function placeCamera() {
  const dir = viewDirection()
  camera.position.copy(view.target).addScaledVector(dir, view.distance)
  camera.up.set(0, 1, 0)
  if (Math.abs(dir.y) > 0.999) camera.up.set(0, 0, -1)
  camera.lookAt(view.target)
}

function fitSun() {
  const sphere = view.box.getBoundingSphere(new THREE.Sphere())
  const radius = Math.max(sphere.radius, 1) * 1.15
  sun.target.position.copy(sphere.center)
  sun.position.copy(sphere.center).addScaledVector(sunDir, radius * 3)
  const shadowCamera = sun.shadow.camera
  // long evening shadows fall well outside the content: widen the map in the direction they fall
  const reach = radius * 2.2
  shadowCamera.left = -reach
  shadowCamera.right = reach
  shadowCamera.top = reach
  shadowCamera.bottom = -reach
  shadowCamera.near = 0.1
  shadowCamera.far = radius * 3 + reach
  shadowCamera.updateProjectionMatrix()
  const size = Math.min(renderer.capabilities.maxTextureSize, radius > 9 ? 4096 : 2048)
  sun.shadow.mapSize.setScalar(size)
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = ((2 * reach) / size) * 2.5
}

function resize() {
  const width = Math.max(window.innerWidth, 1)
  const height = Math.max(window.innerHeight, 1)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(width, height, false)
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  if (view.corners.length) {
    if (view.touched) placeCamera()
    else fitCamera()
  }
}
window.addEventListener('resize', resize)
// a browser zoom or a move to another screen changes devicePixelRatio without always firing resize
let pixelRatioQuery = null
function watchPixelRatio() {
  pixelRatioQuery?.removeEventListener('change', watchPixelRatio)
  pixelRatioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
  pixelRatioQuery.addEventListener('change', watchPixelRatio)
  resize()
}
watchPixelRatio()

// drag to orbit, wheel (or trackpad pinch) to move in and out; the page itself never scrolls or zooms
{
  let drag = null
  canvas.addEventListener('pointerdown', (event) => {
    drag = { x: event.clientX, y: event.clientY }
    canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener('pointermove', (event) => {
    if (!drag) return
    view.touched = true
    view.yaw -= (event.clientX - drag.x) * 0.006
    view.pitch = THREE.MathUtils.clamp(view.pitch + (event.clientY - drag.y) * 0.005, 0.02, 1.55)
    drag = { x: event.clientX, y: event.clientY }
    placeCamera()
  })
  const release = () => (drag = null)
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      view.touched = true
      view.distance = THREE.MathUtils.clamp(view.distance * Math.exp(event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), 0.5, 600)
      placeCamera()
    },
    { passive: false }
  )
}

// ------------------------------------------------------------------------------------------------ load
async function load() {
  const url = `../assets/models/world/${packName}.glb`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  const buffer = await response.arrayBuffer()
  kit.bytes = buffer.byteLength
  const draco = new DRACOLoader().setDecoderPath('../vendor/three/addons/libs/draco/gltf/')
  const loader = new GLTFLoader().setDRACOLoader(draco)
  const gltf = await loader.parseAsync(buffer, new URL('../assets/models/world/', location.href).href)
  draco.dispose()

  const roots = [...gltf.scene.children]
  let x = 0
  for (const root of roots) {
    const info = inspect(root)
    kit.assets.push(info)
    kit.triangles += info.triangles
    if (onlyAsset && info.name !== onlyAsset) continue
    content.add(root)
    if (!onlyAsset) {
      // line the assets up along X with a gap, as the Blender line-up does
      const box = renderBounds(root)
      root.position.x += x - box.min.x
      x += box.max.x - box.min.x + 1.4
    }
  }
  if (onlyAsset && !content.children.length) throw new Error(`no asset called ${onlyAsset} in ${packName}.glb`)
  const row = renderBounds(content)
  if (!onlyAsset) {
    const centre = (row.min.x + row.max.x) / 2
    for (const root of content.children) root.position.x -= centre
  }
  view.box.copy(renderBounds(content))
  for (const root of content.children) {
    const box = showColliders ? new THREE.Box3().setFromObject(root) : renderBounds(root)
    box.min.y = Math.max(box.min.y, 0) // the buried skirt is not part of the picture
    for (let i = 0; i < 8; i++) {
      view.corners.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z))
    }
  }
  view.box.min.y = Math.max(view.box.min.y, 0)
  fitCamera()
  fitSun()
}

function describe() {
  const shown = onlyAsset ? kit.assets.filter((a) => a.name === onlyAsset) : kit.assets
  const lines = [
    `${packName}.glb  ${(kit.bytes / 1024).toFixed(0)} KB  ${kit.assets.length} assets  ${kit.triangles} tris  ${viewName}`,
  ]
  if (onlyAsset) {
    for (const a of shown) {
      lines.push(`${a.name}  ${a.triangles} tris  ${a.materials.join(' ')}  ${a.extras.kind}/${a.extras.category}  ${a.size.join(' x ')} m`)
    }
  }
  if (kit.errors.length) lines.push(`${kit.errors.length} problem(s): ${kit.errors[0]}`)
  caption.textContent = lines.join('\n')
}

let frames = 0
let loaded = false
let last = performance.now()
function frame(now = performance.now()) {
  requestAnimationFrame(frame)
  const dt = Math.min((now - last) / 1000, 0.1)
  last = now
  wind.uTime.value += dt
  if (spin && loaded) {
    view.yaw += dt * 0.35
    placeCamera()
  }
  renderer.render(scene, camera)
  if (loaded && ++frames === 2) kit.ready = true
}

load()
  .catch((error) => {
    kit.errors.push(String(error?.message || error))
    console.error(error)
  })
  .finally(() => {
    loaded = true
    describe()
  })
frame()
