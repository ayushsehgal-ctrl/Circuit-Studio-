import type { BuiltinComponentType, ComponentDefinition, PinType } from '../types/circuit';

type Part = Pick<ComponentDefinition, 'name' | 'description' | 'category' | 'electricalLimits'> & {
  size: [width: number, height: number, depth: number];
  terminals: [id: string, name: string, x: number, z: number, y: number, type?: PinType][];
  drawing: string;
};

/** Physical drawings use the same millimetre coordinates as the terminals. */
export function part(kind: BuiltinComponentType, { size: [width, height, depth], terminals, drawing, ...info }: Part): ComponentDefinition {
  return {
    ...info, schemaVersion: '1.0.0', id: `builtin-${kind}`, isBuiltin: true,
    dimensions: { width, height, depth },
    pins: terminals.map(([id, name, x, z, y, type = 'passive']) => ({
      id, name, type, position2D: { x, y: z }, position3D: { x, y, z },
    })),
    symbol2D: {
      kind: 'builtin', builtinType: kind, fileName: 'symbol.svg',
      svgContent: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-width / 2} ${-depth / 2} ${width} ${depth}">${drawing}</svg>`,
    },
    model3D: { kind: 'builtin', builtinType: kind, scale: 1, rotation: { x: 0, y: 0, z: 0 }, offset: { x: 0, y: 0, z: 0 } },
  };
}

function instrumentFace(symbol: string) {
  return `<rect x="-20" y="-12" width="40" height="24" rx="2" fill="#657287" stroke="#97a5b7" stroke-width=".5"/>
    <rect x="-18" y="-10" width="23" height="12" rx=".8" fill="#0f2225"/>
    <path d="${symbol}" fill="none" stroke="#5eead4" stroke-width=".8"/>
    <circle cx="12" cy="-4" r="4.4" fill="#253044" stroke="#becadd"/>
    <path d="M12 -8V-5" stroke="white" stroke-width=".75"/>
    <circle cx="-12" cy="7" r="3" fill="#be2535"/><circle cx="12" cy="7" r="3" fill="#222833"/>
    <text x="0" y="8" text-anchor="middle" font-size="3" font-weight="bold" fill="white">+ OUT −</text>`;
}

export const LAB_PARTS = [
  part('bench-supply', {
    name: 'Bench supply', category: 'power', size: [41, 14, 25],
    description: 'Adjustable DC power supply. Holds voltage (CV) until it reaches the current limit (CC).',
    electricalLimits: { maxVoltageV: 30, maxCurrentMa: 5000 },
    terminals: [['pos', '+', -12, 7, 12, 'power'], ['neg', '−', 12, 7, 12, 'ground']],
    drawing: instrumentFace('M-16 -6H3 M-16 -2H-11M-9 -2H-4M-2 -2H3'),
  }),
  part('signal-generator', {
    name: 'Signal generator', category: 'power', size: [41, 14, 25],
    description: 'Function generator with 50 Ω output. Sine, square or triangle. Amplitude is peak above the DC offset.',
    electricalLimits: { maxVoltageV: 20, maxCurrentMa: 100 },
    terminals: [['pos', 'OUT', -12, 7, 12, 'analog'], ['neg', 'COM', 12, 7, 12, 'ground']],
    drawing: instrumentFace('M-16 -4Q-11 -12 -6 -4T3 -4'),
  }),
  part('transistor', {
    name: 'Transistor (NPN / PNP)', category: 'control', size: [14, 12, 10],
    description: 'Bipolar transistor (BJT). Adjust polarity and current gain. Use a resistor to limit base current.',
    electricalLimits: { maxVoltageV: 40, maxCurrentMa: 600, powerRatingMw: 625 },
    terminals: [['collector', 'Collector', -5, 3, 0.65], ['base', 'Base', 0, 3, 0.65], ['emitter', 'Emitter', 5, 3, 0.65]],
    drawing: `<path d="M-5 3L-2 0M0 3V0M5 3L2 0" stroke="#b4c1d3" stroke-width=".8"/>
      <path d="M-5 1A5 5 0 0 1 5 1Z" fill="#24272d" stroke="#737a88" stroke-width=".45"/>
      <text x="0" y="0" font-size="2.5" text-anchor="middle" fill="#dae1e8">BJT</text>`,
  }),
  part('diode', {
    name: 'Diode (rectifier)', category: 'passive', size: [24, 6, 8],
    description: 'Silicon rectifier. The silver band marks the cathode. Adjustable forward voltage.',
    electricalLimits: { maxVoltageV: 50, maxCurrentMa: 1000 },
    terminals: [['anode', 'Anode (A)', -11, 0, 2.5], ['cathode', 'Cathode (K)', 11, 0, 2.5]],
    drawing: `<path d="M-11 0H11" stroke="#adbbc8" stroke-width="1"/>
      <rect x="-5" y="-2.5" width="10" height="5" rx=".7" fill="#20252d" stroke="#667386" stroke-width=".35"/>
      <path d="M-4 -1.4H4" stroke="#495363" stroke-width=".6"/><rect x="2" y="-2.5" width="1.45" height="5" fill="#e4e9f1"/>`,
  }),
  part('capacitor', {
    name: 'Capacitor', category: 'passive', size: [18, 11, 9],
    description: 'Non-polar capacitor. Set capacitance in µF. Starts discharged on Run or Reset.',
    electricalLimits: { maxVoltageV: 50 },
    terminals: [['p1', 'Lead 1', -7.5, 0, 1], ['p2', 'Lead 2', 7.5, 0, 1]],
    drawing: `<path d="M-7.5 0H7.5" stroke="#acbfd3" stroke-width="1"/>
      <rect x="-5.5" y="-3.5" width="11" height="7" rx="1.1" fill="#1464a3" stroke="#639bc5" stroke-width=".45"/>
      <path d="M-4 0H-1M-1 -2V2M1 -2V2M1 0H4" stroke="#d5f0ff" stroke-width=".6"/>`,
  }),
];
