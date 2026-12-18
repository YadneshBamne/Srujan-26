// View 4: both circuits on one board. One ESP32 reads the pipe sensors (flow, pressure, tank level, line valve)
// and the water-quality probes (TDS, turbidity, temperature, source valve). Built from the same parts as the
// Hardware view and the Water quality workbench, so both of those stay as they are.
import { useThree } from '@react-three/fiber'
import type { CameraControls } from '@react-three/drei'
import { useEffect } from 'react'
import { Box, Module, Solenoid, WaterTank } from './QualityScene'
import { Current, Esp32, FlowSensor, LevelSensor, MiniPipe, Oled, Part, PressureSensor, Relay, Valve, setHw, useHw, val } from './Hardware'
import type { Node, V3 } from './layout'
import { live, useLive } from './live'
import type { QualityState } from './qualityTypes'

const AT: Record<string, V3> = {
  esp32: [0, 0.3, 1.5], oled: [0, 0.2, 5], flow: [-12.5, 0.6, -2.6], pressure: [-9.3, 1, -2.6], valve: [-4.5, 0.8, -2.6],
  relay: [-5, 0.3, 3.5], level: [-11, 1.5, 3.5], tds: [5.5, 0.2, -4.2], turbidity: [9.5, 0.2, -4.2],
  temperature: [13.5, 1, -3.5], qvalve: [9.5, 0.5, 0.5], qrelay: [14, 0.3, 3.5],
}
export const COMBINED_CAMERA: [number, number, number, number, number, number] = [16, 22, 24, 0, 0.3, 0]
const GRID = '#b7c5b6'

export function Combined({ node }: { node: Node }) {
  const controls = useThree((st) => st.controls) as CameraControls | null
  const s = useHw()
  const m = useLive(400)
  const q = m?.quality as QualityState | undefined
  useEffect(() => {
    if (!controls) return
    if (s.sel && AT[s.sel]) { const p = AT[s.sel]; controls.setLookAt(p[0] + 4, p[1] + 6, p[2] + 6, ...p, true) }
    else controls.setLookAt(...COMBINED_CAMERA, true)
  }, [s.sel, controls])
  useEffect(() => () => { setHw({ sel: null, hover: null }); document.body.style.cursor = '' }, [])
  return (
    <group>
      <group onClick={() => setHw({ sel: null })}>
        <Box at={[0, -0.3, 0]} size={[35, 0.35, 15]} color="#d7dfd7" />
        {Array.from({ length: 36 }, (_, i) => <Box key={i} at={[-17.5 + i, -0.115, 0]} size={[0.008, 0.002, 14.8]} color={GRID} />)}
        {Array.from({ length: 15 }, (_, i) => <Box key={i} at={[0, -0.113, -7 + i]} size={[34.8, 0.002, 0.008]} color={GRID} />)}
      </group>
      <Part id="esp32"><Esp32 at={[0, 0, 1.5]} /></Part>
      <Part id="oled"><Oled node={node} at={[0, 0, 5]} lines={() => [
        `${node.flow} ${val(node.flow).toFixed(1)} L/min`, `${val(node.pressure).toFixed(2)} bar`,
        `TDS ${live.msg?.quality?.reading.tds_ppm ?? '-'} NTU ${live.msg?.quality?.reading.turbidity_ntu ?? '-'}`, `V-Q ${live.msg?.quality?.valve ?? '-'}`]} /></Part>

      {/* pipe side: the Hardware view's parts, shifted left */}
      <group position={[-7.5, 0, 0]}>
        <MiniPipe node={node} />
        <Part id="flow"><FlowSensor node={node} /></Part>
        <Part id="pressure"><PressureSensor node={node} /></Part>
        <Part id="valve"><Valve node={node} /></Part>
      </group>
      <Part id="relay"><Relay node={node} at={[-5, 0, 3.5]} /></Part>
      {node.level && <group position={[-18, 0, 2.9]}><Part id="level"><LevelSensor node={node} /></Part></group>}

      {/* water-quality side: the Water quality workbench's parts */}
      <Part id="tds"><Module at={[5.5, 0, -4.2]} title="TDS METER V1.0" /></Part>
      <Part id="turbidity"><Module at={[9.5, 0, -4.2]} title="TURBIDITY INTERFACE" turbidity /></Part>
      {q && <Part id="temperature"><group position={[13.5, 0, -3.5]}><WaterTank q={q} running /></group></Part>}
      <Part id="qvalve"><group position={[9.5, 0, 0.5]}><Solenoid closed={q?.valve === 'CLOSED'} running /></group></Part>
      <Part id="qrelay"><Relay node={node} at={[14, 0, 3.5]} closedNow={() => live.msg?.quality?.valve === 'CLOSED'} /></Part>

      <Current points={[[-1.6, 0.2, 1.2], [-7, 2.2, -0.5], [-12, 1.8, -2.4]]} color="#b9a04c" reverse />
      <Current points={[[-0.8, 0.2, 1], [-5, 2.6, -1], [-9, 1.8, -2.4]]} color="#4b797b" phase={0.2} reverse />
      <Current points={[[-1.7, 0.2, 2], [-3.5, 1, 3], [-5.3, 0.3, 3.4]]} color="#ae6b53" phase={0.3} />
      <Current points={[[-4.2, 0.4, 3.3], [-3, 1.4, 0], [-4.5, 1.6, -2.3]]} color="#af604b" phase={0.5} />
      {node.level && <Current points={[[-1.9, 0.2, 1.6], [-8, 1.2, 3.2], [-10.8, 3.2, 3.5]]} color="#6689a3" phase={0.4} reverse />}
      <Current points={[[0, 0.2, 2.4], [0, 0.8, 3.5], [0, 0.2, 4.4]]} color="#887ba0" phase={0.7} />
      <Current points={[[1, 0.2, 1], [3, 1.5, -1], [5, 0.3, -3.6]]} color="#b9a04c" phase={0.1} reverse />
      <Current points={[[1.6, 0.2, 1.2], [5.5, 2.4, -0.5], [9.2, 0.3, -3.6]]} color="#4b797b" phase={0.6} reverse />
      <Current points={[[1.9, 0.2, 1.5], [8, 3.4, -1.5], [13, 2.9, -3.2]]} color="#6689a3" phase={0.35} reverse />
      <Current points={[[1.9, 0.2, 2.2], [7, 1.2, 3.2], [12.8, 0.3, 3.5]]} color="#ae6b53" phase={0.8} />
      <Current points={[[14.2, 0.4, 3.4], [12, 1.4, 1.5], [10, 1.6, 0.9]]} color="#af604b" phase={0.9} />
    </group>
  )
}
