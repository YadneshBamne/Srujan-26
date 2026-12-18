// View 2: inside one sensor box (PRD §8.7.2–8.7.3). Every part is drawn in code (no model files) and moves
// with the live readings of the node the user clicked: turbine = flow, needle = pressure, sound rings = level,
// relay + valve = valve state, LED blink + wire pulses = each packet sent.
import { RoundedBox, useGLTF } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import type { CameraControls } from '@react-three/drei'
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import * as THREE from 'three'
import { SceneBoundary } from './SceneBoundary'
import { Box, Cylinder, Model, Solenoid } from './QualityScene'
import { COLORS, type Node, type V3 } from './layout'
import { live, useLive } from './live'
import { DEVICE_INFO } from './qualityTypes'

export const val = (id?: string) => (id ? live.msg?.readings[id] ?? 0 : 0) || 0
const PIPE_Z = -2.6
const PIPE_Y = 0.6

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas')
  cv.width = w; cv.height = h
  draw(cv.getContext('2d')!)
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

// ---- selection state shared between the 3D scene and the 2D panel (hover, click-to-focus, tour, exploded view)
const hw = { sel: null as string | null, hover: null as string | null }
let snap = { ...hw }
const subs = new Set<() => void>()
export function setHw(p: Partial<typeof hw>) { Object.assign(hw, p); snap = { ...hw }; subs.forEach((f) => f()) }
export const useHw = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb) } }, () => snap)

type PartInfo = { id: string; title: string; color: string; at: V3; text: string; how: string; pin: string; live: (n: Node) => string; level?: boolean }
const f1 = (x: number) => x.toFixed(1)
const PARTS: PartInfo[] = [
  { id: 'esp32', title: 'ESP32 · the brain', color: COLORS.water, at: [-1.5, 0.3, 1.1],
    text: 'A tiny Wi-Fi computer. It reads every sensor, decides, and sends one packet to the cloud every tick.',
    how: 'Reads GPIO 27/34/5/18, drives GPIO 26 (valve relay), publishes JSON over Wi-Fi. Blue LED blinks per packet.', pin: 'USB 5 V · 3V3 out',
    live: (n) => `last packet ${n.flow} · tick ${live.tick}` },
  { id: 'oled', title: 'Screen · SSD1306', color: COLORS.i2c, at: [-5, 0.2, 2.5],
    text: 'A 0.96″ OLED that shows the readings on site, so a plumber can read the box without a phone.',
    how: 'Talks I2C (2 wires) to the ESP32; the picture is redrawn every tick.', pin: 'SDA 21 · SCL 22',
    live: (n) => `${f1(val(n.flow))} L/min · ${val(n.pressure).toFixed(2)} bar` },
  { id: 'flow', title: 'Flow sensor · YF-S201', color: COLORS.signal, at: [-5, 0.6, -2.6],
    text: 'A little wheel spins with the water. Every turn sends one electrical pulse. Faster wheel = more flow.',
    how: 'Hall sensor counts pulses; L/min = pulses per second ÷ 7.5. Leaks show up as flow that nobody used.', pin: 'Signal GPIO 27',
    live: (n) => `${f1(val(n.flow))} L/min` },
  { id: 'pressure', title: 'Pressure sensor', color: COLORS.analog, at: [-1.8, 1, -2.6],
    text: 'Measures how hard the water pushes on the pipe. A sudden drop usually means a burst.',
    how: '0.5–4.5 V analogue signal read on an ADC1 pin (ADC2 stops working while Wi-Fi is on).', pin: 'Signal GPIO 34',
    live: (n) => `${val(n.pressure).toFixed(2)} bar` },
  { id: 'valve', title: 'Water valve · solenoid', color: COLORS.power, at: [3, 0.8, -2.6],
    text: 'An electric tap. When the brain spots a burst it shuts this valve by itself, in seconds.',
    how: '12 V coil: powered = open, unpowered = closed (normally closed type). The relay switches the 12 V.', pin: 'via relay · GPIO 26',
    live: (n) => (n.valve ? live.msg?.valves[n.valve] : live.msg?.pump) ?? '–' },
  { id: 'relay', title: 'Relay module', color: COLORS.i2c, at: [4.4, 0.3, 2.2],
    text: 'The ESP32 only makes 3.3 V, too weak for a valve. The relay is a switch the ESP32 flips to feed the valve 12 V.',
    how: 'GPIO 26 high → coil clicks → 12 V reaches the valve. LED: green = open, red = closed.', pin: 'IN GPIO 26',
    live: (n) => ((n.valve ? live.msg?.valves[n.valve] : live.msg?.pump) === 'CLOSED' || live.msg?.pump === 'OFF' ? 'valve CLOSED' : 'valve OPEN') },
  { id: 'level', title: 'Level sensor · JSN-SR04T', color: COLORS.i2c, at: [7, 1.5, 0.6], level: true,
    text: 'Sends a sound pulse down onto the water and times the echo. Longer echo = emptier tank.',
    how: 'Waterproof ultrasonic probe. distance = echo time × 343 m/s ÷ 2. ECHO is 5 V, so a divider drops it to 3.3 V.', pin: 'TRIG 5 · ECHO 18',
    live: (n) => `${val(n.level).toFixed(0)} % full` },
]
const qd = (id: string, key: string, color: string, readout: () => string): PartInfo => ({ id, title: DEVICE_INFO[key].title, pin: DEVICE_INFO[key].pin, text: DEVICE_INFO[key].text, how: '', color, at: [0, 0, 0], live: readout })
const qr = () => live.msg?.quality?.reading
PARTS.push(
  qd('tds', 'tds', COLORS.analog, () => `${qr()?.tds_ppm ?? '–'} ppm`),
  qd('turbidity', 'turbidity', COLORS.analog, () => `${qr()?.turbidity_ntu ?? '–'} NTU`),
  qd('temperature', 'temperature', COLORS.signal, () => `${qr()?.temperature_c ?? '–'} °C`),
  qd('qvalve', 'valve', COLORS.power, () => live.msg?.quality?.valve ?? '–'),
  qd('qrelay', 'relay', COLORS.i2c, () => `valve ${live.msg?.quality?.valve ?? '–'}`),
)

export const info = (id: string) => PARTS.find((p) => p.id === id)!

/** Wraps one part: hover glow box and click to focus. */
export function Part({ id, children }: { id: string; children: React.ReactNode }) {
  const s = useHw()
  const g = useRef<THREE.Group>(null!)
  const inner = useRef<THREE.Group>(null!)
  const box = useRef<THREE.LineSegments>(null!)
  const active = s.hover === id || s.sel === id
  const tmp = useMemo(() => new THREE.Vector3(), [])
  const b3 = useMemo(() => new THREE.Box3(), [])
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), [])
  useFrame(() => {
    box.current.visible = active
    if (active) {
      b3.setFromObject(inner.current)
      b3.getCenter(tmp)
      box.current.position.copy(tmp)
      b3.getSize(box.current.scale).addScalar(0.12)
    }
  })
  const col = info(id).color
  return (
    <group ref={g}>
      <group ref={inner}
        onPointerOver={(e) => { e.stopPropagation(); setHw({ hover: id }); document.body.style.cursor = 'pointer' }}
        onPointerOut={() => { setHw({ hover: hw.hover === id ? null : hw.hover }); document.body.style.cursor = '' }}
        onClick={(e) => { e.stopPropagation(); setHw({ sel: hw.sel === id ? null : id }) }}>
        {children}
      </group>
      <lineSegments ref={box} geometry={edges} visible={false}><lineBasicMaterial color={col} toneMapped={false} /></lineSegments>
    </group>
  )
}

// ---- real 3D models (glTF), if the file is in public/models/hw/. Otherwise the code-drawn part is used.
const known = new Map<string, Promise<boolean>>()
function useFileExists(url: string) {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    let on = true
    if (!known.has(url)) known.set(url, fetch(url, { method: 'HEAD' }).then((r) => r.ok && !(r.headers.get('content-type') || '').includes('html')).catch(() => false))
    known.get(url)!.then((v) => { if (on) setOk(v) })
    return () => { on = false }
  }, [url])
  return ok
}

type Anchor = { c: V3; s: V3 }
function GlbBody({ url, size, rot, flat, anchor, onAnchor }: { url: string; size: number; rot: V3; flat?: boolean; anchor?: string; onAnchor?: (a: Anchor) => void }) {
  const { scene } = useGLTF(url)
  const obj = useMemo(() => {
    const c = scene.clone(true)
    c.rotation.set(...rot)
    if (flat) {   // lay a board down whatever way the file was exported: longest side → X, thinnest → Y
      const d = new THREE.Box3().setFromObject(c).getSize(new THREE.Vector3()).toArray()
      const o = [0, 1, 2].sort((a, b) => d[b] - d[a])
      const row = (i: number) => new THREE.Vector3().setComponent(o[i], 1)
      const m = new THREE.Matrix4().makeBasis(row(0), row(2), row(1)).transpose()
      if (m.determinant() < 0) m.premultiply(new THREE.Matrix4().makeScale(1, 1, -1))
      c.quaternion.premultiply(new THREE.Quaternion().setFromRotationMatrix(m))
    }
    const sz = new THREE.Box3().setFromObject(c).getSize(new THREE.Vector3())
    c.scale.setScalar(size / Math.max(sz.x, sz.y, sz.z))
    const b = new THREE.Box3().setFromObject(c)
    const ctr = b.getCenter(new THREE.Vector3())
    c.position.set(-ctr.x, -b.min.y, -ctr.z)
    c.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true } })
    const w = new THREE.Group(); w.add(c); return w
  }, [scene, size, rot, flat])
  useEffect(() => {   // where a named material ended up, so live overlays (the OLED text) can sit exactly on it
    if (!anchor || !onAnchor) return
    obj.updateMatrixWorld(true)
    const b = new THREE.Box3()
    obj.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && m.name === anchor) b.expandByObject(o) })
    if (b.isEmpty()) return
    b.applyMatrix4(obj.matrixWorld.clone().invert())   // back into the model's own space
    onAnchor({ c: b.getCenter(new THREE.Vector3()).toArray() as V3, s: b.getSize(new THREE.Vector3()).toArray() as V3 })
  }, [obj, anchor, onAnchor])
  return <primitive object={obj} />
}

/** Draws /models/hw/<file>.glb scaled so its longest side is `size`, sitting on y=0; else `fallback`. */
const FLIP: V3 = [Math.PI, 0, 0]
const NO_ROT: V3 = [0, 0, 0]   // a stable default: a fresh [] each render would rebuild the model every frame
export function Fitted({ file, size, rot = NO_ROT, flat, anchor, onAnchor, fallback }: { file: string; size: number; rot?: V3; flat?: boolean; anchor?: string; onAnchor?: (a: Anchor) => void; fallback: React.ReactNode }) {
  const url = `/models/hw/${file}.glb`
  const ok = useFileExists(url)
  return ok ? <SceneBoundary fallback={fallback}><Suspense fallback={fallback}><GlbBody url={url} size={size} rot={rot} flat={flat} anchor={anchor} onAnchor={onAnchor} /></Suspense></SceneBoundary> : <>{fallback}</>
}

/** H1 ESP32 DevKit V1: the brain of the box. LED blinks on every packet sent. */
export function Esp32({ at = [-1.5, 0, 1.1] }: { at?: V3 }) {
  const led = useRef<THREE.MeshStandardMaterial>(null!)
  const glow = useRef<THREE.PointLight>(null!)
  const seen = useRef(0)
  useFrame((_, dt) => {
    if (live.tick !== seen.current) { seen.current = live.tick; led.current.emissiveIntensity = 4; glow.current.intensity = 6 }
    led.current.emissiveIntensity = Math.max(0.1, led.current.emissiveIntensity - dt * 10)
    glow.current.intensity = Math.max(0, glow.current.intensity - dt * 14)
  })
  return (
    <group position={at}>
      <SceneBoundary fallback={<Box at={[0, 0.1, 0]} size={[3, 0.15, 1.5]} color="#2d4035" />}><Suspense fallback={null}><Model file="esp32" size={3.8} /></Suspense></SceneBoundary>
      <mesh position={[-1.35, 0.25, 0.1]}><sphereGeometry args={[0.06, 12, 12]} /><meshStandardMaterial ref={led} color="#3D9BFF" emissive="#3D9BFF" toneMapped={false} /></mesh>
      <pointLight ref={glow} position={[-1.35, 0.9, 0.1]} color="#3D9BFF" distance={4} intensity={0} />
    </group>
  )
}


/** The little water pipe through the box: flow sensor → pressure tee → solenoid valve. Dots = water. */
export function MiniPipe({ node }: { node: Node }) {
  const dots = useRef<THREE.InstancedMesh>(null!)
  const phase = useRef(0)
  const m4 = useMemo(() => new THREE.Matrix4(), [])
  const N = 22
  useFrame((_, dt) => {
    const flow = val(node.flow)
    phase.current = (phase.current + (flow > 0.5 ? (0.15 + flow / 600) * dt : 0)) % 1
    for (let i = 0; i < N; i++) {
      m4.makeTranslation(-8 + 16 * ((i / N + phase.current) % 1), PIPE_Y, PIPE_Z)
      if (flow <= 0.5) m4.scale(new THREE.Vector3(0.001, 0.001, 0.001))
      dots.current.setMatrixAt(i, m4)
    }
    dots.current.instanceMatrix.needsUpdate = true
  })
  return (
    <group>
      <mesh position={[0, PIPE_Y, PIPE_Z]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.3, 0.3, 16, 20, 1, true]} /><meshStandardMaterial color="#cfe2f2" transparent opacity={0.35} side={THREE.DoubleSide} />
      </mesh>
      <instancedMesh ref={dots} args={[undefined, undefined, N]}>
        <sphereGeometry args={[0.16, 10, 10]} />
        <meshStandardMaterial color={COLORS.water} emissive={COLORS.water} emissiveIntensity={1.3} toneMapped={false} />
      </instancedMesh>
    </group>
  )
}

const Brass = () => <meshStandardMaterial color="#c9a24a" metalness={0.9} roughness={0.3} />
const Steel = () => <meshStandardMaterial color="#d3d8de" metalness={0.95} roughness={0.22} />
const Black = () => <meshStandardMaterial color="#15181c" roughness={0.55} metalness={0.1} />
const Glass = () => <meshPhysicalMaterial color="#dfeefa" transparent opacity={0.22} roughness={0.05} side={THREE.DoubleSide} depthWrite={false} />
const ALONG_X: V3 = [0, 0, Math.PI / 2]

/** hex nut / threaded barrel lying along the pipe (x axis) */
function Fitting({ x, r, len, hex = false }: { x: number; r: number; len: number; hex?: boolean }) {
  return (
    <mesh position={[x, 0, 0]} rotation={ALONG_X} castShadow><cylinderGeometry args={[r, r, len, hex ? 6 : 24]} /><Brass /></mesh>
  )
}
function Threads({ x, r, n = 4, gap = 0.1 }: { x: number; r: number; n?: number; gap?: number }) {
  return <>{Array.from({ length: n }, (_, i) => (
    <mesh key={i} position={[x + (i - (n - 1) / 2) * gap, 0, 0]} rotation={[0, Math.PI / 2, 0]}><torusGeometry args={[r, 0.03, 6, 24]} /><Brass /></mesh>
  ))}</>
}
/** a short wire stub leaving a part */
function Stub({ from, to, color }: { from: V3; to: V3; color: string }) {
  const geo = useMemo(() => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(...from), new THREE.Vector3((from[0] + to[0]) / 2, from[1] + 0.25, (from[2] + to[2]) / 2 + 0.1), new THREE.Vector3(...to)]), 12, 0.035, 6), [from, to])
  return <mesh geometry={geo}><meshStandardMaterial color={color} roughness={0.5} /></mesh>
}

/** H2 YF-S201: clear cutaway body so you can see the turbine; each turn = a pulse on the yellow wire. */
export function FlowSensor({ node }: { node: Node }) {
  const turbine = useRef<THREE.Group>(null!)
  const sticker = useMemo(() => canvasTex(512, 256, (c) => {
    c.fillStyle = '#eceae2'; c.fillRect(0, 0, 512, 256); c.fillStyle = '#17212b'
    c.font = 'bold 74px Arial'; c.fillText('YF-S201', 28, 96); c.font = '34px Arial'
    c.fillText('1–30 L/min · 5–18 V', 28, 150); c.font = 'bold 40px Arial'; c.fillStyle = '#2c7be5'; c.fillText('FLOW  ➜', 28, 214)
  }), [])
  useFrame((_, dt) => { turbine.current.rotation.x += dt * Math.min(40, val(node.flow) / 6) })
  return (
    <group position={[-5, PIPE_Y, PIPE_Z]}>
      <mesh rotation={ALONG_X}><cylinderGeometry args={[0.64, 0.64, 1.7, 36, 1, true]} /><Glass /></mesh>
      {[-0.85, 0.85].map((x) => <mesh key={x} position={[x, 0, 0]} rotation={[0, Math.PI / 2, 0]} castShadow><torusGeometry args={[0.64, 0.08, 10, 36]} /><meshStandardMaterial color="#20252c" roughness={0.5} /></mesh>)}
      {[-1.1, 1.1].map((x) => <mesh key={x} position={[x, 0, 0]} rotation={ALONG_X} castShadow><cylinderGeometry args={[0.52, 0.52, 0.4, 28]} /><meshStandardMaterial color="#20252c" roughness={0.5} /></mesh>)}
      <Fitting x={-1.5} r={0.5} len={0.4} hex /><Fitting x={1.5} r={0.5} len={0.4} hex />
      <Fitting x={-1.95} r={0.34} len={0.5} /><Fitting x={1.95} r={0.34} len={0.5} />
      <Threads x={-1.95} r={0.34} /><Threads x={1.95} r={0.34} />
      <mesh rotation={ALONG_X}><cylinderGeometry args={[0.04, 0.04, 1.3, 8]} /><Steel /></mesh>
      <group ref={turbine}>
        <mesh rotation={ALONG_X}><cylinderGeometry args={[0.14, 0.14, 0.32, 16]} /><meshStandardMaterial color="#c9ced4" metalness={0.8} roughness={0.3} /></mesh>
        {Array.from({ length: 6 }, (_, i) => (
          <mesh key={i} rotation={[(i * Math.PI) / 3, 0, 0]} position={[0, 0, 0]}>
            <boxGeometry args={[0.34, 0.98, 0.05]} /><meshStandardMaterial color="#F0B53A" emissive="#F0B53A" emissiveIntensity={0.25} roughness={0.4} />
          </mesh>
        ))}
      </group>
      {/* hall-sensor cap: the part that counts the magnet passing by */}
      <mesh position={[0, 0.74, 0]} castShadow><cylinderGeometry args={[0.2, 0.26, 0.2, 16]} /><Black /></mesh>
      <RoundedBox args={[1, 0.46, 0.7]} radius={0.08} position={[0, 0.98, 0]} castShadow><Black /></RoundedBox>
      <mesh position={[0, 0.98, 0.355]}><planeGeometry args={[0.92, 0.41]} /><meshBasicMaterial map={sticker} /></mesh>
      <Stub from={[0.3, 1.2, 0]} to={[1.1, 1.4, -0.6]} color="#d94a4a" />
      <Stub from={[0.38, 1.2, 0]} to={[1.2, 1.35, -0.7]} color="#222" />
      <Stub from={[0.46, 1.2, 0]} to={[1.3, 1.3, -0.8]} color={COLORS.signal} />
    </group>
  )
}

/** H4 pressure transducer on a brass tee, with a dial gauge whose needle drops on a burst. */
export function PressureSensor({ node }: { node: Node }) {
  const needle = useRef<THREE.Group>(null!)
  const face = useMemo(() => canvasTex(512, 512, (c) => {
    c.fillStyle = '#fbfbf8'; c.beginPath(); c.arc(256, 256, 250, 0, Math.PI * 2); c.fill()
    const ang = (b: number) => (-210 + b * 60) * Math.PI / 180
    c.lineWidth = 22
    ;[[0, 0.5, '#e0a63a'], [0.5, 3.5, '#4cae6a'], [3.5, 4, '#d94a4a']].forEach(([a, z, col]) => { c.strokeStyle = col as string; c.beginPath(); c.arc(256, 256, 208, ang(a as number), ang(z as number)); c.stroke() })
    c.strokeStyle = '#1f2a36'; c.fillStyle = '#1f2a36'; c.lineWidth = 4; c.font = 'bold 40px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'
    for (let i = 0; i <= 20; i++) { const a = ang(i / 5), big = i % 5 === 0; c.lineWidth = big ? 5 : 2
      c.beginPath(); c.moveTo(256 + Math.cos(a) * (big ? 168 : 180), 256 + Math.sin(a) * (big ? 168 : 180)); c.lineTo(256 + Math.cos(a) * 192, 256 + Math.sin(a) * 192); c.stroke() }
    for (let b = 0; b <= 4; b++) c.fillText(String(b), 256 + Math.cos(ang(b)) * 130, 256 + Math.sin(ang(b)) * 130)
    c.font = 'bold 34px Arial'; c.fillText('bar', 256, 360); c.font = '24px Arial'; c.fillText('WATER PRESSURE', 256, 400)
  }), [])
  useFrame((_, dt) => {
    const pr = Math.min(4, val(node.pressure))
    const target = -(-210 + pr * 60 + 90) * Math.PI / 180
    needle.current.rotation.z += (target - needle.current.rotation.z) * Math.min(1, dt * 5)
  })
  return (
    <group position={[-1.8, PIPE_Y, PIPE_Z]}>
      {/* brass tee on the pipe, then the stainless transducer */}
      <Fitting x={0} r={0.46} len={0.8} /><Threads x={0} r={0.46} n={5} gap={0.13} />
      <mesh position={[0, 0.5, 0]} castShadow><cylinderGeometry args={[0.3, 0.3, 0.6, 24]} /><Brass /></mesh>
      <mesh position={[0, 0.88, 0]} castShadow><cylinderGeometry args={[0.36, 0.36, 0.22, 6]} /><Steel /></mesh>
      <mesh position={[0, 1.4, 0]} castShadow><cylinderGeometry args={[0.26, 0.26, 0.82, 28]} /><Steel /></mesh>
      {[1.15, 1.4, 1.65].map((y) => <mesh key={y} position={[0, y, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.26, 0.018, 6, 28]} /><Steel /></mesh>)}
      <mesh position={[0, 1.88, 0]} castShadow><sphereGeometry args={[0.26, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2]} /><Steel /></mesh>
      <mesh position={[0, 2.0, 0]} castShadow><cylinderGeometry args={[0.15, 0.2, 0.25, 16]} /><Black /></mesh>
      <Stub from={[0.1, 2.1, 0]} to={[0.8, 2.2, -0.5]} color="#d94a4a" /><Stub from={[0.04, 2.1, 0]} to={[0.8, 2.1, -0.6]} color="#222" /><Stub from={[-0.04, 2.1, 0]} to={[0.8, 2.0, -0.7]} color={COLORS.analog} />
      {/* dial gauge on the side, linked by a thin tube */}
      <mesh position={[0.9, 0.7, 0.3]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.06, 0.06, 1.3, 10]} /><Steel /></mesh>
      <group position={[1.5, 1.6, 0.3]}>
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -0.12]} castShadow><cylinderGeometry args={[0.92, 0.92, 0.3, 40]} /><Steel /></mesh>
        <mesh position={[0, 0, 0.04]}><torusGeometry args={[0.9, 0.07, 12, 48]} /><Steel /></mesh>
        <mesh position={[0, 0, 0.035]}><circleGeometry args={[0.84, 48]} /><meshStandardMaterial map={face} roughness={0.6} /></mesh>
        <group ref={needle} position={[0, 0, 0.05]}>
          <mesh position={[0, 0.3, 0]}><boxGeometry args={[0.045, 0.72, 0.015]} /><meshStandardMaterial color={COLORS.alert} /></mesh>
          <mesh position={[0, -0.14, 0]}><boxGeometry args={[0.07, 0.22, 0.015]} /><meshStandardMaterial color={COLORS.alert} /></mesh>
        </group>
        <mesh position={[0, 0, 0.07]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.07, 0.07, 0.05, 16]} /><Steel /></mesh>
        <mesh position={[0, 0, 0.1]}><circleGeometry args={[0.84, 48]} /><meshPhysicalMaterial color="#ffffff" transparent opacity={0.1} roughness={0} clearcoat={1} depthWrite={false} /></mesh>
      </group>
    </group>
  )
}

/** H6 normally-closed 12 V solenoid valve (same model as the water-quality station). */
export function Valve({ node }: { node: Node }) {
  const m = useLive(400)
  const closed = node.valve ? m?.valves[node.valve] === 'CLOSED' : m?.pump === 'OFF'
  return <group position={[3, 0.25, PIPE_Z]}><Solenoid closed={closed} running /></group>
}


/** H5 relay: green LED = valve open, red = closed. */
export function Relay({ node, at = [4.4, 0, 2.2], closedNow }: { node: Node; at?: V3; closedNow?: () => boolean }) {
  const relayLed = useRef<THREE.MeshStandardMaterial>(null!)
  useFrame(() => {
    const closed = closedNow ? closedNow() : node.valve ? live.msg?.valves[node.valve] === 'CLOSED' : live.msg?.pump === 'OFF'
    relayLed.current.color.set(closed ? COLORS.alert : COLORS.ok)
    relayLed.current.emissive.set(closed ? COLORS.alert : COLORS.ok)
  })
  return (
    <group position={at}>
      <SceneBoundary fallback={<Box at={[0, 0.1, 0]} size={[2.4, 0.2, 1.4]} color="#2c7be5" />}><Suspense fallback={null}><Model file="relay" size={2.4} /></Suspense></SceneBoundary>
      <mesh position={[0.8, 0.26, 0.4]}><sphereGeometry args={[0.07]} /><meshStandardMaterial ref={relayLed} color={COLORS.ok} emissive={COLORS.ok} emissiveIntensity={2} toneMapped={false} /></mesh>
    </group>
  )
}


/** H3 JSN-SR04T over a glass tank: sound rings go down and back; the water height is the live level. */
export function LevelSensor({ node }: { node: Node }) {
  const water = useRef<THREE.Mesh>(null!)
  const rings = useRef<THREE.Group>(null!)
  useFrame(({ clock }) => {
    const lvl = Math.max(0.03, val(node.level) / 100)
    water.current.scale.y = lvl
    water.current.position.y = 0.1 + (2.6 * lvl) / 2
    const surface = 0.1 + 2.6 * lvl
    rings.current.children.forEach((r, i) => {
      const t = (clock.elapsedTime * 0.9 + i / 3) % 1
      const down = t < 0.5 ? t * 2 : 2 - t * 2
      r.position.y = 3.3 - (3.3 - surface) * down
      r.scale.setScalar(0.3 + down * 0.9)
      ;((r as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - down * 0.6)
    })
  })
  return (
    <group position={[7, 0, 0.6]}>
      <mesh position={[0, 1.4, 0]}><cylinderGeometry args={[1.1, 1.1, 2.8, 32, 1, true]} /><meshStandardMaterial color="#dfe9f2" transparent opacity={0.3} side={THREE.DoubleSide} /></mesh>
      <mesh ref={water} position={[0, 1, 0]}><cylinderGeometry args={[1.02, 1.02, 2.6, 32]} /><meshStandardMaterial color={COLORS.water} transparent opacity={0.8} /></mesh>
      <group position={[0, 3.3, 0]}><Fitted file="jsn-sr04t" size={1.5} rot={FLIP} fallback={<mesh position={[0, 0.25, 0]} castShadow><cylinderGeometry args={[0.28, 0.28, 0.5, 24]} /><meshStandardMaterial color="#1b1b1b" /></mesh>} /></group>
      <group ref={rings}>
        {[0, 1, 2].map((i) => (
          <mesh key={i} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.45, 0.025, 6, 32]} /><meshBasicMaterial color="#8E6CEF" transparent /></mesh>
        ))}
      </group>
      <mesh position={[-1.6, 0.1, 1.2]}><boxGeometry args={[1, 0.1, 0.8]} /><meshStandardMaterial color="#2e8b57" /></mesh>
    </group>
  )
}

/** H8 OLED: shows the readings on site (texture redrawn each tick). */
export function Oled({ node, at = [-5, 0, 2.5], lines }: { node: Node; at?: V3; lines?: () => string[] }) {
  const cv = useMemo(() => { const c = document.createElement('canvas'); c.width = 256; c.height = 162; return c }, [])
  const tex = useMemo(() => new THREE.CanvasTexture(cv), [cv])
  const seen = useRef(-1)
  useFrame(() => {
    if (seen.current === live.tick) return
    seen.current = live.tick
    const c = cv.getContext('2d')!
    c.fillStyle = '#102023'; c.fillRect(0, 0, 256, 162); c.fillStyle = '#a7dfc5'
    const rows = lines ? lines() : [`${node.flow}  ${val(node.flow).toFixed(1)} L/min`, `${val(node.pressure).toFixed(2)} bar`, node.level ? `Tank ${val(node.level).toFixed(0)}%` : (live.msg?.pump === 'ON' ? 'Pump ON' : 'Pump OFF')]
    c.font = `bold ${rows.length > 3 ? 20 : 22}px Consolas`
    rows.forEach((t, i) => c.fillText(t, 10, (rows.length > 3 ? 30 : 44) + i * (rows.length > 3 ? 34 : 42)))
    tex.needsUpdate = true
  })
  return (
    <group position={at}>
      <Box at={[0, 0.1, 0]} size={[2.6, 0.14, 2]} color="#2d5e83" />
      <Box at={[0, 0.23, 0.1]} size={[2.2, 0.18, 1.45]} color="#162229" />
      <mesh position={[0, 0.327, 0.1]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[2.05, 1.3]} /><meshBasicMaterial map={tex} toneMapped={false} /></mesh>
      {[-1.1, 1.1].map((x) => [-0.8, 0.8].map((z) => <Cylinder key={`${x}${z}`} at={[x, 0.2, z]} r={0.065} h={0.025} color="#acb7b5" metal={0.8} />))}
    </group>
  )
}


/** A wire with a stream of glowing dots running along it, like the signal traces in the water-quality circuit.
 *  `reverse` = the signal flows towards the ESP32 (sensors); otherwise it flows out of it (relay, screen). */
export function Current({ points, color, reverse = false, phase = 0 }: { points: V3[]; color: string; reverse?: boolean; phase?: number }) {
  const key = JSON.stringify(points)
  const curve = useMemo(() => new THREE.CatmullRomCurve3((JSON.parse(key) as V3[]).map((q) => new THREE.Vector3(...q))), [key])
  const geo = useMemo(() => new THREE.TubeGeometry(curve, 48, 0.027, 7), [curve])
  const dots = useRef<THREE.InstancedMesh>(null!)
  const t = useRef(phase)
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() }), [])
  const N = 9
  useFrame((_, dt) => {
    t.current = (t.current + dt * 0.3) % 1
    for (let i = 0; i < N; i++) {
      const u = (i / N + t.current) % 1
      tmp.s.setScalar(0.25 + Math.sin(u * Math.PI))      // dots swell in the middle and fade at both ends
      dots.current.setMatrixAt(i, tmp.m.compose(curve.getPoint(reverse ? 1 - u : u), tmp.q, tmp.s))
    }
    dots.current.instanceMatrix.needsUpdate = true
  })
  return (
    <group>
      <mesh geometry={geo}><meshStandardMaterial color={color} roughness={0.5} /></mesh>
      <instancedMesh ref={dots} args={[undefined, undefined, N]} frustumCulled={false}>
        <sphereGeometry args={[0.055, 10, 10]} /><meshBasicMaterial color="#f2fff6" toneMapped={false} />
      </instancedMesh>
    </group>
  )
}

const HOME: [number, number, number, number, number, number] = [10, 14, 14, 0, 0.3, 0]  // same as CAMERA.hardware in App.tsx
const GRID = '#b7c5b6'

export function Hardware({ node }: { node: Node }) {
  const controls = useThree((st) => st.controls) as CameraControls | null
  const s = useHw()
  useEffect(() => {                              // fly to the selected part, or home when nothing is selected (also on first open: the canvas mounts after the tab click)
    if (!controls) return
    if (s.sel) { const p = info(s.sel); controls.setLookAt(p.at[0] + 4, p.at[1] + 6, p.at[2] + 6, ...p.at, true) }
    else controls.setLookAt(...HOME, true)
  }, [s.sel, controls])
  useEffect(() => () => { setHw({ sel: null, hover: null }); document.body.style.cursor = '' }, [])
  return (
    <group>
      <group onClick={() => setHw({ sel: null })}>
        <Box at={[1, -0.3, 0]} size={[21, 0.35, 12]} color="#d7dfd7" />
        {Array.from({ length: 21 }, (_, i) => <Box key={i} at={[-9.5 + i, -0.115, 0]} size={[0.008, 0.002, 11.8]} color={GRID} />)}
        {Array.from({ length: 12 }, (_, i) => <Box key={i} at={[1, -0.113, -5.5 + i]} size={[20.8, 0.002, 0.008]} color={GRID} />)}
      </group>
      <Part id="esp32"><Esp32 /></Part>
      <MiniPipe node={node} />
      <Part id="flow"><FlowSensor node={node} /></Part>
      <Part id="pressure"><PressureSensor node={node} /></Part>
      <Part id="valve"><Valve node={node} /></Part>
      <Part id="relay"><Relay node={node} /></Part>
      {node.level && <Part id="level"><LevelSensor node={node} /></Part>}
      <Part id="oled"><Oled node={node} /></Part>
      <Current points={[[-3, 0.2, 0.5], [-3.8, 1.6, -0.8], [-4.6, 1.7, -2.4]]} color="#b9a04c" reverse />
      <Current points={[[-1.7, 0.2, 0.4], [-1.7, 1.8, -1], [-1.5, 1.7, -2.4]]} color="#4b797b" phase={0.2} reverse />
      <Current points={[[0, 0.2, 1.6], [1.6, 1.1, 3], [3.4, 0.2, 2.4]]} color="#ae6b53" phase={0.3} />
      <Current points={[[5, 0.4, 2.2], [5.8, 1.3, 0], [3.4, 1.5, -2.2]]} color="#af604b" phase={0.5} />
      <Current points={[[-2.8, 0.2, 1.5], [-3.5, 0.9, 3.8], [-5, 0.2, 3.2]]} color="#887ba0" phase={0.7} />
      {node.level && <Current points={[[0.3, 0.2, 0.9], [3.5, 1.4, -0.2], [7.2, 3.2, 0.6]]} color="#6689a3" phase={0.4} reverse />}
    </group>
  )
}

const WIRING = [
  ['Flow sensor signal', 'GPIO 27', COLORS.signal, 'pulses ÷ 7.5 = L/min'],
  ['Pressure sensor', 'GPIO 34', COLORS.analog, 'ADC1 (ADC2 stops when Wi-Fi is on)'],
  ['Level TRIG / ECHO', 'GPIO 5 / 18', COLORS.signal, 'ECHO 5 V → divider to 3.3 V'],
  ['Relay IN → valve', 'GPIO 26', COLORS.i2c, 'switches 12 V to the solenoid'],
  ['Screen SDA / SCL', 'GPIO 21 / 22', COLORS.i2c, 'I2C'],
  ['Status LED', 'GPIO 2', COLORS.water, 'blinks on every publish'],
] as const

// in the combined circuit the pressure sensor moves to GPIO 32, because GPIO 34 now reads the TDS probe
const COMBINED_PINS: Record<string, string> = { pressure: 'Signal GPIO 32', qrelay: 'IN GPIO 25 · separate from the line valve relay (26)' }
const WIRING_Q = [
  ['TDS probe', 'GPIO 34', COLORS.analog, 'ADC1'],
  ['Turbidity sensor', 'GPIO 35', COLORS.analog, '10k / 20k divider to 3.3 V'],
  ['DS18B20 temperature', 'GPIO 4', COLORS.signal, '1-Wire, 4.7k pull-up'],
  ['Source valve relay', 'GPIO 25', COLORS.i2c, 'second relay, separate from the line valve'],
] as const

/** The same box as running firmware in the Wokwi simulator (saved project link in VITE_WOKWI_URL). */
const WOKWI_URL = (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_WOKWI_URL
function CircuitModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><b>🔌 Circuit: the ESP32 box as running firmware (Wokwi)</b><button onClick={onClose}>✕</button></div>
        {WOKWI_URL
          ? <iframe src={WOKWI_URL} title="Wokwi circuit" allow="clipboard-write" />
          : <p className="how" style={{ padding: 16 }}>Not linked yet. Save the Wokwi project (see <code>wokwi/README.md</code>), then set <code>VITE_WOKWI_URL</code> in <code>frontend/.env.local</code> to its link and restart the dev server.</p>}
      </div>
    </div>
  )
}

export function HardwareOverlay({ node, combined = false }: { node: Node; combined?: boolean }) {
  const m = useLive(400)
  const r = m?.readings ?? {}
  const packet = {
    sensor_id: node.flow, type: 'flow', node: node.label, ts: m?.sim_time, value: r[node.flow], unit: 'L/min',
    pressure_bar: r[node.pressure], ...(node.level ? { tank_pct: r[node.level] } : {}),
    valve: node.valve ? m?.valves[node.valve] : m?.pump,
    ...(combined && m?.quality ? { water_quality: { tds_ppm: m.quality.reading.tds_ppm, turbidity_ntu: m.quality.reading.turbidity_ntu, temperature_c: m.quality.reading.temperature_c, source_valve: m.quality.valve } } : {}),
  }
  const hs = useHw()
  const [drawer, setDrawer] = useState<'packet' | 'wiring' | 'circuit' | null>(null)
  const p = hs.sel ? info(hs.sel) : null
  const hover = hs.hover && !hs.sel ? info(hs.hover) : null
  const toggle = (d: 'packet' | 'wiring' | 'circuit') => setDrawer(drawer === d ? null : d)
  return (
    <div className="hw2">
      {drawer === 'circuit' && <CircuitModal onClose={() => setDrawer(null)} />}
      {hover && <div className="hw-hover">{hover.title}<span>Click to inspect</span></div>}
      {p && (
        <aside className="lab-inspector" aria-label="Component inspector">
          <button className="lab-dismiss" onClick={() => setHw({ sel: null })} aria-label="Close">×</button>
          <span className="lab-inspector-label">COMPONENT</span>
          <h2>{p.title}</h2>
          <code>{combined && COMBINED_PINS[p.id] ? COMBINED_PINS[p.id] : p.pin}</code>
          <p>{p.text}</p>
          <div className="lab-inspector-reading">{String(p.live(node))}</div>
        </aside>
      )}
      <div className="hw-tools lab-tools">
        <button className={drawer === 'packet' ? 'on' : ''} onClick={() => toggle('packet')}>Packet</button>
        <button className={drawer === 'wiring' ? 'on' : ''} onClick={() => toggle('wiring')}>Wiring</button>
        <button onClick={() => toggle('circuit')}>Circuit</button>
      </div>
      {(drawer === 'packet' || drawer === 'wiring') && (
        <section className="lab-drawer hw-drawer">
          <header><h2>{drawer === 'packet' ? `campus/water/${node.flow}` : 'ESP32 DevKit V1 wiring'}</h2><button aria-label="Close" onClick={() => setDrawer(null)}>×</button></header>
          {drawer === 'packet'
            ? <pre>{JSON.stringify(packet, null, 2)}</pre>
            : <ol>{(combined ? [...WIRING.map((r) => (r[0] === 'Pressure sensor' ? ([r[0], 'GPIO 32', r[2], r[3]] as const) : r)), ...WIRING_Q] : WIRING).map(([what, pin, , note]) => <li key={what}><time>{pin}</time>{what} · {note}</li>)}</ol>}
        </section>
      )}
    </div>
  )
}
