// Prototype: Cycles panoramas projected onto the plan's room, so gliding
// between standing points keeps depth. Standing still, every pixel is the render.
import * as THREE from 'three'

type V3 = [number, number, number]
interface Point { name: string; image: string; at: V3 }
const points: Point[] = await (await fetch('/private/points.json')).json()
const plan = await (await fetch('/private/attic.json')).json()

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.outputColorSpace = THREE.LinearSRGBColorSpace // the images are finished pictures: pass them through
document.body.prepend(renderer.domElement)
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(62, 1, 0.02, 50)
camera.rotation.order = 'YXZ'
const load = async (p: Point) => {
  const t = await new THREE.TextureLoader().loadAsync(p.image)
  t.colorSpace = THREE.NoColorSpace
  t.wrapS = THREE.RepeatWrapping
  t.minFilter = THREE.LinearFilter
  t.generateMipmaps = false
  t.anisotropy = 8
  return t
}
const textures = await Promise.all(points.map(load))

const material = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  uniforms: { a: { value: textures[0] }, b: { value: textures[0] }, pa: { value: new THREE.Vector3() }, pb: { value: new THREE.Vector3() }, k: { value: 0 } },
  vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position,1.); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
  fragmentShader: `
    varying vec3 w; uniform sampler2D a, b; uniform vec3 pa, pb; uniform float k;
    vec3 view(sampler2D t, vec3 from){
      vec3 d = normalize(w - from);
      // Middle of the image is west (-x), its right half north (-z)
      float u = .5 + atan(-d.z, -d.x) / 6.28318530718;
      return texture2D(t, vec2(u, .5 + asin(clamp(d.y, -1., 1.)) / 3.14159265359)).rgb;
    }
    void main(){ gl_FragColor = vec4(mix(view(a, pa), view(b, pb), k), 1.); }`,
})

// Room skin and simple stand-ins for the furniture, all from the plan
const { L, KZ } = plan.geo, { ridge, knee } = plan.ceiling, end = plan.partitions[0].x - plan.partitions[0].t / 2
const quad = (...q: V3[]) => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((i) => q[i]), 3))
  scene.add(new THREE.Mesh(g, material))
}
const E = Math.min(end, L)
quad([0, 0, -KZ], [E, 0, -KZ], [E, 0, KZ], [0, 0, KZ])
for (const s of [-1, 1]) {
  quad([0, 0, s * KZ], [E, 0, s * KZ], [E, knee, s * KZ], [0, knee, s * KZ])
  quad([0, knee, s * KZ], [E, knee, s * KZ], [E, ridge, 0], [0, ridge, 0])
  for (const x of [0, E]) quad([x, 0, 0], [x, 0, s * KZ], [x, knee, s * KZ], [x, ridge, 0])
}
const box = (x: [number, number], y: [number, number], z: [number, number]) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(x[1] - x[0], y[1] - y[0], z[1] - z[0]), material)
  m.position.set((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2)
  scene.add(m)
}
for (const f of plan.furniture) {
  if (f.type === 'rug') continue
  const xs = f.corners.map((c: number[]) => c[0]), zs = f.corners.map((c: number[]) => c[1])
  const x: [number, number] = [Math.min(...xs), Math.max(...xs)], z: [number, number] = [Math.min(...zs), Math.max(...zs)]
  box(x, [0, f.type === 'bed' ? 0.58 : f.h], z)
  if (f.type === 'bed') box([x[0], x[0] + 0.12], [0, 1], z)
}

let at = 0, to = 0, t = 1, yaw = Math.PI / 2, pitch = -0.06
const nav = document.querySelector('nav')!
const go = (i: number) => {
  if (i === to || t < 1) return
  at = to; to = i; t = 0
}
points.forEach((p, i) => {
  const b = document.createElement('button')
  b.textContent = p.name
  b.onclick = () => go(i)
  nav.append(b)
})
const el = renderer.domElement
el.onpointerdown = (e) => el.setPointerCapture(e.pointerId)
el.onpointermove = (e) => {
  if (!el.hasPointerCapture(e.pointerId)) return
  yaw += e.movementX * 0.0032
  pitch = THREE.MathUtils.clamp(pitch + e.movementY * 0.0032, -1.3, 1.3)
}
addEventListener('wheel', (e) => { camera.fov = THREE.MathUtils.clamp(camera.fov + e.deltaY * 0.03, 35, 75) })
const size = () => {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
}
addEventListener('resize', size)
size()
const [A, B] = [new THREE.Vector3(), new THREE.Vector3()]
let last = performance.now()
renderer.setAnimationLoop((now) => {
  t = Math.min(1, t + (now - last) / (matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1400))
  last = now
  const k = t * t * (3 - 2 * t)
  A.set(...points[at].at); B.set(...points[to].at)
  const u = material.uniforms
  u.a.value = textures[at]; u.b.value = textures[to]; u.pa.value.copy(A); u.pb.value.copy(B); u.k.value = k
  camera.position.lerpVectors(A, B, k)
  camera.rotation.set(pitch, yaw, 0)
  camera.updateProjectionMatrix()
  nav.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(i === to)))
  renderer.render(scene, camera)
})
Object.assign(window, { proto: { go, look: (y: number, p: number) => { yaw = y; pitch = p }, frame: (v: number) => { t = v }, info: renderer.info } })
