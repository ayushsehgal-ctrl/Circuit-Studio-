import { SEGMENTS } from '../data/display';

type Triple = [number, number, number];

function SensorBoard({ color }: { color: string }) {
  return <group>
    <Box at={[0, 0.8, 0]} size={[24, 1.6, 16]} color={color} />
    <Box at={[-10, 2.65, 0]} size={[2.8, 2.1, 12]} color="#161d29" />
    <Box at={[10, 2.65, 0]} size={[2.8, 2.1, 4]} color="#161d29" />
  </group>;
}

export function RangefinderBoard() {
  return <group>
    <SensorBoard color="#9b393c" />
    <Box at={[0, 3.1, 0]} size={[15.2, 3, 8.6]} color="#141a26" />
    {[-3.7, 3.7].map((x) => <group key={x} position={[x, 4.6, 0]}>
      <Cylinder at={[0, 0.8, 0]} r={3.2} h={1.6} color={x < 0 ? '#9287a7' : '#677894'} />
      <mesh position={[0, 1.6, 0]} scale={[1, 0.28, 1]}>
        <sphereGeometry args={[2.75, 24, 12]} />
        <meshStandardMaterial color={x < 0 ? '#372e55' : '#182333'} roughness={0.15} />
      </mesh>
    </group>)}
  </group>;
}

export function LightBoard() {
  return <group>
    <SensorBoard color="#485192" />
    <Box at={[0, 2.8, 0]} size={[12, 2.4, 1.7]} color="#cdd8df" metal />
    <Cylinder at={[0, 4.8, 0]} r={5.5} h={2.2} color="#f1c991" />
    {[-3, -1, 1, 3].map((x) => <Box key={x} at={[x, 5.95, Math.abs(x) === 3 ? -1.25 : 0]}
      size={[1, 0.1, Math.abs(x) === 3 ? 3.5 : 6]} color="#92422c" />)}
    {[-2, 0, 2].map((x) => <Box key={x} at={[x, 5.95, x ? -2.5 : 2.5]} size={[1, 0.1, 1]} color="#92422c" />)}
    <Box at={[8, 2, 5]} size={[4, 0.8, 1.8]} color="#cdd8df" metal />
    <Box at={[8, 2, 5]} size={[2, 0.9, 1.8]} color="#272935" />
  </group>;
}

export function TemperatureBoard() {
  return <group>
    <SensorBoard color="#1f6074" />
    {[-3, 0, 3].map((x) => <Box key={x} at={[x, 2.7, 1]} size={[1, 2.2, 4]} color="#c8d3de" metal />)}
    <mesh position={[0, 5, 1]} castShadow>
      <cylinderGeometry args={[5, 5, 4, 24, 1, false, Math.PI / 2, Math.PI]} />
      <meshStandardMaterial color="#24272d" />
    </mesh>
    <Box at={[0, 5, 1]} size={[10, 4, 0.1]} color="#24272d" />
  </group>;
}

export function RotaryPot({ percent = 50 }: { percent?: number }) {
  return <group>
    <Box at={[0, 1, 0]} size={[20, 0.6, 1.6]} color="#b9c6ce" metal />
    <Box at={[-5, 1, 5]} size={[10, 0.6, 1.6]} color="#b9c6ce" metal />
    <Box at={[0, 3, 0]} size={[16, 6, 16]} color="#235d9a" />
    <Cylinder at={[0, 6.5, 0]} r={7.1} h={1} color="#c4ced9" />
    <Cylinder at={[0, 10, 0]} r={5.6} h={6} color="#202832" />
    <group rotation={[0, (50 - percent) * 2.7 * Math.PI / 180, 0]}>
      <Box at={[0, 13, -3.25]} size={[1.2, 0.1, 3.5]} color="#ffce74" />
    </group>
  </group>;
}

export function PushButtonBody({ pressed }: { pressed?: boolean }) {
  return <group>
    <Box at={[0, 1, 0]} size={[16, 0.6, 1.6]} color="#b9c6ce" metal />
    <Box at={[0, 2.2, 0]} size={[12, 4.4, 12]} color="#202935" />
    <Box at={[0, 4.6, 0]} size={[11, 0.4, 11]} color="#b2beca" metal />
    {[-4, 4].flatMap((x) => [-4, 4].map((z) => <Cylinder key={`${x}:${z}`} at={[x, 4.9, z]} r={0.8} h={0.2} color="#263040" />))}
    <Cylinder at={[0, 4.9, 0]} r={4} h={0.2} color="#222c3c" />
    <Cylinder at={[0, pressed ? 4 : 6.5, 0]} r={3.4} h={3} color={pressed ? '#ef925b' : '#d5413a'} />
  </group>;
}

export function DigitBoard({ mask = 0 }: { mask?: number }) {
  return <group>
    <Box at={[0, 0.8, 0]} size={[28, 1.6, 28]} color="#174a46" />
    <Box at={[0, 4.7, 0]} size={[20, 6.2, 24]} color="#131821" />
    {[-12, 12].map((x) => <Box key={x} at={[x, 2.65, 0]} size={[2.8, 2.1, x < 0 ? 23 : 18]} color="#171c26" />)}
    {SEGMENTS.map(({ id, x, y, vertical }, i) => <mesh key={id} position={[x, 7.9, y]}>
      {id === 'dp' ? <cylinderGeometry args={[1.05, 1.05, 0.2, 16]} />
        : <boxGeometry args={vertical ? [1.8, 0.2, 5.8] : [5.8, 0.2, 1.8]} />}
      <meshBasicMaterial toneMapped={false} color={mask & (1 << i) ? '#ff5247' : '#3f2a32'} />
    </mesh>)}
  </group>;
}

function Cylinder({ at, r, h, color }: { at: Triple; r: number; h: number; color: string }) {
  return <mesh position={at} castShadow>
    <cylinderGeometry args={[r, r, h, 28]} />
    <meshStandardMaterial color={color} roughness={0.5} />
  </mesh>;
}

export function ServoBody({ angle = 0 }: { angle?: number }) {
  return <group>
    {['#8d5138', '#dc2626', '#fbb037'].map((color, i) => <group key={color} position={[-12.25, 3, (i - 1) * 3]} rotation={[0, (i - 1) * 0.49, 0]}>
      <Box at={[0, 0, 0]} size={[8.6, 1, 1]} color={color} />
    </group>)}
    <Box at={[3, 10, 0]} size={[23, 20, 12.8]} color="#25599b" />
    <Box at={[3, 15, 0]} size={[28, 1.7, 10]} color="#3574c1" />
    <Cylinder at={[0, 21, 0]} r={3.8} h={2} color="#184180" />
    <Cylinder at={[8, 21, 0]} r={5.8} h={2} color="#183e81" />
    <group position={[8, 24, 0]} rotation={[0, (90 - angle) * Math.PI / 180, 0]}>
      <Cylinder at={[0, 0, 0]} r={2.6} h={4} color="#f6f6f4" />
      <Box at={[0, 1, -5]} size={[3, 1.6, 10]} color="#e6eaf2" />
      {[0, -4, -6, -8].map((z) => <Cylinder key={z} at={[0, 1.88, z]} r={z ? 0.45 : 1} h={0.3} color="#667689" />)}
    </group>
  </group>;
}

export function RelayBoard({ on }: { on?: boolean }) {
  return <group>
    <Box at={[0, 0.8, 0]} size={[40, 1.6, 22]} color="#17544e" />
    <Box at={[-18, 2.65, 0]} size={[3, 2.1, 13]} color="#161922" />
    <Box at={[1, 8.8, 0]} size={[22, 14.4, 18]} color="#235eae" />
    <Box at={[17, 4.1, 0]} size={[6, 5, 18]} color="#50a880" />
    {[-6, 0, 6].map((z) => <Cylinder key={z} at={[17, 6.7, z]} h={0.4} r={1.85} color="#c6ccd4" />)}
    <Cylinder at={[-13, 2.15, -6]} r={1.3} h={1.1} color={on ? '#58ffa3' : '#182d26'} />
    <Box at={[4.5, 16.05, 0]} size={[5, 0.1, 0.6]} color="white" />
    <group rotation={[0, on ? 0.675 : -0.675, 0]} position={[2, 16.05, 0]}>
      <Box at={[-3.2, 0, 0]} size={[6.4, 0.1, 0.6]} color="white" />
    </group>
    {[-4, 4].map((z) => <Box key={z} at={[-4.5, 16.05, z]} size={[3, 0.1, 0.6]} color="white" />)}
  </group>;
}

export function MotorDriverBoard() {
  return <group>
    <Box at={[0, 0.8, 0]} size={[36, 1.6, 27]} color="#953534" />
    <Box at={[-15, 3, 0]} size={[3, 3, 22]} color="#171c26" />
    <Box at={[15, 3, 9]} size={[4, 3, 3]} color="#171c26" />
    <Box at={[15, 4, -3.5]} size={[6, 5, 14]} color="#3579be" />
    {[-7, 0].map((z) => <Cylinder key={z} at={[15, 6.7, z]} h={0.4} r={1.9} color="#d4dbe3" />)}
    {[-6, 1].map((z) => <group key={z}>
      <Cylinder at={[-9, 4.5, z]} h={6} r={2.7} color="#272936" />
      <Cylinder at={[-9, 7.55, z]} h={0.1} r={2.5} color="#bacbe0" />
    </group>)}
    <Box at={[1, 2.6, -1.5]} size={[12, 2, 15]} color="#222831" />
    {[-3, 0, 3, 6].map((x) => <Box key={x} at={[x, 5.8, -1.5]} size={[1.2, 4.4, 13]} color="#566477" metal />)}
  </group>;
}

function Box({ at, size, color, metal = false }: { at: Triple; size: Triple; color: string; metal?: boolean }) {
  return <mesh position={at} castShadow receiveShadow>
    <boxGeometry args={size} />
    <meshStandardMaterial color={color} metalness={metal ? 0.62 : 0.08} roughness={metal ? 0.38 : 0.65} />
  </mesh>;
}

export function Esp32Board() {
  return <group>
    <Box at={[0, 0.8, 0]} size={[49, 1.6, 27.6]} color="#202935" />
    <Box at={[-22.5, 3.1, 0]} size={[7, 3, 8]} color="#c1cbd4" metal />
    <Box at={[-26, 3.1, 0]} size={[0.1, 1.9, 6.5]} color="#202935" />
    <Box at={[-11, 2.4, 0]} size={[6, 1.6, 6]} color="#16181d" />
    <Box at={[11, 2.2, 0]} size={[28, 1.2, 18]} color="#103c39" />
    <Box at={[7, 4.3, 0]} size={[19, 3, 17]} color="#c0c8d1" metal />
    {[-1, 1].map((s) => <group key={s}>
      <Box at={[0, 2.65, 12 * s]} size={[38, 2.1, 2.5]} color="#15171c" />
      <Box at={[-19, 2.6, 9 * s]} size={[4, 2, 3]} color="#c2cad5" metal />
      <Box at={[-19, 3.9, 9 * s]} size={[2, 0.6, 2]} color="#14181f" />
    </group>)}
    {[-6, -3, 0, 3, 6].map((z, i) => <group key={z}>
      <Box at={[21, 2.87, z]} size={[5, 0.12, 0.7]} color="#e3bc71" metal />
      {i < 4 && <Box at={[i % 2 ? 18.85 : 23.15, 2.87, z + 1.5]} size={[0.7, 0.12, 3]} color="#e3bc71" metal />}
    </group>)}
  </group>;
}
