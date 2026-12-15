/**
 * Post-processing: the colour grade of the drive (plan 3.2) and the paper fade.
 *
 * One small composer, no addons: the scene is drawn into a multisampled
 * half-float target, then one full-screen pass applies the grade from
 * ctx.mood (gain, saturation, and a 2 percent warm lift in the shadows on the
 * India side), a faint warm vignette, the fade to the paper colour, and last
 * the renderer's tone mapping and output colour space. It is installed as
 * ctx.renderer.composer on tiers whose settings say `post` (high, medium);
 * on the low tier (and under ?nopost, where this system is not loaded)
 * lighting.js folds the gain into the light and fog colours instead.
 *
 * Api: active (true while installed), fade(toOpaque, seconds) -> Promise,
 *   setQuality, resize, update, dispose.
 */
import * as THREE from 'three'

const PAPER = new THREE.Color('#f4efe4')

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`

const FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
uniform vec3 uGain;
uniform float uSaturation;
uniform float uLift;
uniform float uFade;
uniform vec3 uPaper;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  c *= uGain;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  // a warm lift in the shadows, like paper showing through a thin wash
  c += uLift * (1.0 - smoothstep(0.0, 0.35, l)) * vec3(1.0, 0.86, 0.66);
  // a faint warm vignette
  vec2 q = vUv - 0.5;
  c *= mix(1.0, 0.93, smoothstep(0.25, 0.75, dot(q, q) * 2.2)) * vec3(1.0, 0.995, 0.985) + vec3(0.0);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uPaper, uFade);
}`

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const renderer = ctx.renderer
  const gl = renderer.instance
  const mood = ctx.mood

  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true })
  target.texture.name = 'post-scene'
  const uniforms = {
    tScene: { value: target.texture },
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uSaturation: { value: 1 },
    uLift: { value: 0 },
    uFade: { value: 0 },
    uPaper: { value: new THREE.Color().copy(PAPER).convertLinearToSRGB() },
  }
  const material = new THREE.ShaderMaterial({ name: 'Grade', uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, depthTest: false, depthWrite: false })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
  quad.frustumCulled = false
  const screenScene = new THREE.Scene()
  screenScene.add(quad)
  const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

  const composer = {
    render() {
      const size = renderer.size
      if (target.width !== size.pixelWidth || target.height !== size.pixelHeight) target.setSize(size.pixelWidth, size.pixelHeight)
      gl.setRenderTarget(target)
      gl.render(renderer.scene, renderer.camera)
      gl.setRenderTarget(null)
      gl.render(screenScene, screenCamera)
    },
  }

  const api = { active: false, fade, setQuality, resize, update, dispose }

  function install(on) {
    api.active = on
    renderer.composer = on ? composer : renderer.composer === composer ? null : renderer.composer
  }

  // ---- the fade to and from the paper colour
  let fadeFrom = 0
  let fadeTo = 0
  let fadeT = 1
  let fadeSeconds = 0
  let fadeDone = null
  /**
   * @param {boolean} toOpaque true covers the world, false reveals it
   * @param {number} [seconds]
   */
  function fade(toOpaque, seconds = 0.6) {
    fadeFrom = uniforms.uFade.value
    fadeTo = toOpaque ? 1 : 0
    fadeSeconds = Math.max(0, seconds)
    fadeT = fadeSeconds > 0 ? 0 : 1
    if (fadeT >= 1) uniforms.uFade.value = fadeTo
    if (fadeDone) fadeDone()
    return fadeT >= 1 ? Promise.resolve() : new Promise(resolve => (fadeDone = resolve))
  }

  function update(dt) {
    const g = mood.gradeGain || [1, 1, 1]
    uniforms.uGain.value.set(g[0], g[1], g[2])
    uniforms.uSaturation.value = mood.gradeSaturation ?? 1
    // 2 percent on the India side (the grade channel's own weight), none in the USA
    const w = ctx.region && ctx.region.w ? ctx.region.w.grade : 0
    uniforms.uLift.value = 0.02 * (1 - (w || 0))
    if (fadeT < 1) {
      fadeT = Math.min(1, fadeT + dt / fadeSeconds)
      const k = fadeT * fadeT * (3 - 2 * fadeT)
      uniforms.uFade.value = fadeFrom + (fadeTo - fadeFrom) * k
      if (fadeT >= 1 && fadeDone) {
        const done = fadeDone
        fadeDone = null
        done()
      }
    }
  }

  function setQuality(quality) {
    install(Boolean(quality.settings.post))
  }

  function resize() {
    const size = renderer.size
    if (size.pixelWidth > 0) target.setSize(size.pixelWidth, size.pixelHeight)
  }

  function dispose() {
    install(false)
    target.dispose()
    material.dispose()
    quad.geometry.dispose()
  }

  install(ctx.quality ? Boolean(ctx.quality.settings.post) : true)
  return api
}
