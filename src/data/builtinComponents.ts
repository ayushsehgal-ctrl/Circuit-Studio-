import type { ComponentDefinition } from '../types/circuit';

const ARDUINO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-34 -26.5 68 53" width="68" height="53">
  <rect x="-34" y="-26.5" width="68" height="53" rx="2.5" fill="#0f5f78" stroke="#38bdf8" stroke-width="1"/>
  <rect x="-36" y="-18" width="12" height="12" rx="1" fill="#94a3b8" stroke="#cbd5e1" stroke-width="0.6"/>
  <rect x="-35" y="10" width="13" height="9" rx="1" fill="#1e293b" stroke="#475569" stroke-width="0.6"/>
  <rect x="-6" y="-6" width="28" height="10" rx="1" fill="#0f172a" stroke="#64748b" stroke-width="0.6"/>
  <rect x="-15" y="-25" width="47" height="4" rx="0.5" fill="#0f172a"/>
  <rect x="-12" y="21" width="42" height="4" rx="0.5" fill="#0f172a"/>
  <text x="6" y="10" text-anchor="middle" font-family="sans-serif" font-size="4.5" font-weight="bold" fill="#e0f2fe">ARDUINO UNO</text>
</svg>`;

const LED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-7 -7 14 14" width="14" height="14">
  <circle cx="0" cy="0" r="5.5" fill="#dc2626" fill-opacity="0.85" stroke="#fca5a5" stroke-width="0.9"/>
  <circle cx="-1.4" cy="-1.4" r="1.5" fill="#fee2e2" fill-opacity="0.7"/>
  <text x="-3.5" y="1.2" text-anchor="middle" font-family="sans-serif" font-size="3" fill="#fff">+</text>
  <text x="3.5" y="1.2" text-anchor="middle" font-family="sans-serif" font-size="3" fill="#fff">-</text>
</svg>`;

const RESISTOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -5 24 10" width="24" height="10">
  <line x1="-11" y1="0" x2="-6" y2="0" stroke="#cbd5e1" stroke-width="1.2"/>
  <line x1="6" y1="0" x2="11" y2="0" stroke="#cbd5e1" stroke-width="1.2"/>
  <rect x="-6.5" y="-3.2" width="13" height="6.4" rx="2" fill="#d6b27c" stroke="#92400e" stroke-width="0.7"/>
  <rect x="-4" y="-3.2" width="1.4" height="6.4" fill="#dc2626"/>
  <rect x="-1" y="-3.2" width="1.4" height="6.4" fill="#dc2626"/>
  <rect x="2" y="-3.2" width="1.4" height="6.4" fill="#78350f"/>
  <rect x="4.4" y="-3.2" width="1" height="6.4" fill="#f59e0b"/>
</svg>`;

const DC_MOTOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -15 30 30" width="30" height="30">
  <circle cx="0" cy="0" r="12" fill="#475569" stroke="#cbd5e1" stroke-width="1.2"/>
  <circle cx="0" cy="0" r="3.5" fill="#94a3b8" stroke="#e2e8f0" stroke-width="0.8"/>
  <text x="0" y="9" text-anchor="middle" font-family="sans-serif" font-size="5" font-weight="bold" fill="#f8fafc">M</text>
</svg>`;

const BATTERY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-14 -20 28 40" width="28" height="40">
  <rect x="-13" y="-17" width="26" height="34" rx="2.5" fill="#1e293b" stroke="#f59e0b" stroke-width="1.1"/>
  <rect x="-13" y="-17" width="26" height="10" rx="2" fill="#b45309"/>
  <text x="-6" y="-10" text-anchor="middle" font-family="sans-serif" font-size="5.5" font-weight="bold" fill="#fef3c7">+</text>
  <text x="6" y="-10" text-anchor="middle" font-family="sans-serif" font-size="6" font-weight="bold" fill="#e2e8f0">-</text>
  <text x="0" y="5" text-anchor="middle" font-family="sans-serif" font-size="5.5" font-weight="bold" fill="#fde68a">9V</text>
  <text x="0" y="12" text-anchor="middle" font-family="sans-serif" font-size="3.6" fill="#94a3b8">BATTERY</text>
</svg>`;

const SWITCH_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-13 -7 26 14" width="26" height="14">
  <rect x="-12" y="-6" width="24" height="12" rx="2" fill="#1e293b" stroke="#64748b" stroke-width="0.9"/>
  <circle cx="-8" cy="0" r="1.6" fill="#cbd5e1"/>
  <circle cx="8" cy="0" r="1.6" fill="#cbd5e1"/>
  <text x="0" y="4.8" text-anchor="middle" font-family="sans-serif" font-size="3" fill="#94a3b8">SW</text>
</svg>`;

export const BUILTIN_COMPONENTS: ComponentDefinition[] = [
  {
    schemaVersion: '1.0.0',
    id: 'builtin-arduino-uno',
    name: 'Arduino Uno',
    category: 'microcontroller',
    description: 'ATmega328P microcontroller development board with digital, PWM, analog, and power headers.',
    dimensions: { width: 68, height: 14, depth: 53 },
    electricalLimits: {
      maxVoltageV: 12,
      maxCurrentMa: 500,
      notes: 'Recommended input 7–12V; logic level 5V (20 mA per I/O pin).',
    },
    pins: [
      { id: 'd13', name: 'D13', type: 'digital', position2D: { x: -13, y: -23 }, position3D: { x: -13, y: 11, z: -23 } },
      { id: 'd12', name: 'D12', type: 'digital', position2D: { x: -9, y: -23 }, position3D: { x: -9, y: 11, z: -23 } },
      { id: 'd11', name: 'D11~', type: 'pwm', position2D: { x: -5, y: -23 }, position3D: { x: -5, y: 11, z: -23 } },
      { id: 'd10', name: 'D10~', type: 'pwm', position2D: { x: -1, y: -23 }, position3D: { x: -1, y: 11, z: -23 } },
      { id: 'd9', name: 'D9~', type: 'pwm', position2D: { x: 3, y: -23 }, position3D: { x: 3, y: 11, z: -23 } },
      { id: 'd8', name: 'D8', type: 'digital', position2D: { x: 7, y: -23 }, position3D: { x: 7, y: 11, z: -23 } },
      { id: 'd7', name: 'D7', type: 'digital', position2D: { x: 11, y: -23 }, position3D: { x: 11, y: 11, z: -23 } },
      { id: 'd6', name: 'D6~', type: 'pwm', position2D: { x: 15, y: -23 }, position3D: { x: 15, y: 11, z: -23 } },
      { id: 'd5', name: 'D5~', type: 'pwm', position2D: { x: 19, y: -23 }, position3D: { x: 19, y: 11, z: -23 } },
      { id: 'd4', name: 'D4', type: 'digital', position2D: { x: 23, y: -23 }, position3D: { x: 23, y: 11, z: -23 } },
      { id: 'd3', name: 'D3~', type: 'pwm', position2D: { x: 27, y: -23 }, position3D: { x: 27, y: 11, z: -23 } },
      { id: 'd2', name: 'D2', type: 'digital', position2D: { x: 31, y: -23 }, position3D: { x: 31, y: 11, z: -23 } },
      { id: '5v', name: '5V', type: 'power', position2D: { x: -8, y: 23 }, position3D: { x: -8, y: 11, z: 23 } },
      { id: 'gnd1', name: 'GND', type: 'ground', position2D: { x: -2, y: 23 }, position3D: { x: -2, y: 11, z: 23 } },
      { id: '3v3', name: '3.3V', type: 'power', position2D: { x: 4, y: 23 }, position3D: { x: 4, y: 11, z: 23 } },
      { id: 'a0', name: 'A0', type: 'analog', position2D: { x: 12, y: 23 }, position3D: { x: 12, y: 11, z: 23 } },
      { id: 'a1', name: 'A1', type: 'analog', position2D: { x: 18, y: 23 }, position3D: { x: 18, y: 11, z: 23 } },
      { id: 'a2', name: 'A2', type: 'analog', position2D: { x: 24, y: 23 }, position3D: { x: 24, y: 11, z: 23 } },
    ],
    symbol2D: {
      kind: 'builtin',
      builtinType: 'arduino-uno',
      fileName: 'symbol.svg',
      svgContent: ARDUINO_SVG,
    },
    model3D: {
      kind: 'builtin',
      builtinType: 'arduino-uno',
      scale: 1,
      rotation: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
    },
    isBuiltin: true,
  },
  {
    schemaVersion: '1.0.0',
    id: 'builtin-led',
    name: 'LED (5mm Red)',
    category: 'indicator',
    description: 'Standard 5mm through-hole red light-emitting diode.',
    dimensions: { width: 14, height: 14, depth: 14 },
    electricalLimits: {
      maxVoltageV: 2.2,
      maxCurrentMa: 20,
      powerRatingMw: 45,
      notes: 'Requires a current-limiting resistor when driven from 5V.',
    },
    pins: [
      { id: 'anode', name: 'Anode (+)', type: 'passive', position2D: { x: -4, y: 6 }, position3D: { x: -2.5, y: 1, z: 0 } },
      { id: 'cathode', name: 'Cathode (-)', type: 'passive', position2D: { x: 4, y: 6 }, position3D: { x: 2.5, y: 1, z: 0 } },
    ],
    symbol2D: {
      kind: 'builtin',
      builtinType: 'led',
      fileName: 'symbol.svg',
      svgContent: LED_SVG,
    },
    model3D: {
      kind: 'builtin',
      builtinType: 'led',
      scale: 1,
      rotation: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
    },
    isBuiltin: true,
  },
  {
    schemaVersion: '1.0.0',
    id: 'builtin-resistor',
    name: 'Resistor (220Ω)',
    category: 'passive',
    description: '1/4W axial carbon-film 220 Ohm resistor.',
    dimensions: { width: 24, height: 6, depth: 10 },
    electricalLimits: {
      maxVoltageV: 250,
      powerRatingMw: 250,
      resistanceOhm: 220,
      notes: '±5% tolerance.',
    },
    pins: [
      { id: 'p1', name: 'Lead 1', type: 'passive', position2D: { x: -11, y: 0 }, position3D: { x: -11, y: 2.5, z: 0 } },
      { id: 'p2', name: 'Lead 2', type: 'passive', position2D: { x: 11, y: 0 }, position3D: { x: 11, y: 2.5, z: 0 } },
    ],
    symbol2D: {
      kind: 'builtin',
      builtinType: 'resistor',
      fileName: 'symbol.svg',
      svgContent: RESISTOR_SVG,
    },
    model3D: {
      kind: 'builtin',
      builtinType: 'resistor',
      scale: 1,
      rotation: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
    },
    isBuiltin: true,
  },
  {
    schemaVersion: '1.0.0',
    id: 'builtin-dc-motor',
    name: 'DC Motor (6V)',
    category: 'actuator',
    description: 'Brushed hobby DC motor with dual rear terminals.',
    dimensions: { width: 30, height: 24, depth: 30 },
    electricalLimits: {
      maxVoltageV: 6,
      maxCurrentMa: 800,
      powerRatingMw: 4800,
      resistanceOhm: 15,
      notes: '15Ω steady-state DC load model. Use a driver/transistor for MCU I/O control.',
    },
    pins: [
      { id: 'pos', name: 'M+', type: 'power', position2D: { x: -5, y: 14 }, position3D: { x: -5, y: 8, z: 13 } },
      { id: 'neg', name: 'M-', type: 'ground', position2D: { x: 5, y: 14 }, position3D: { x: 5, y: 8, z: 13 } },
    ],
    symbol2D: {
      kind: 'builtin',
      builtinType: 'dc-motor',
      fileName: 'symbol.svg',
      svgContent: DC_MOTOR_SVG,
    },
    model3D: {
      kind: 'builtin',
      builtinType: 'dc-motor',
      scale: 1,
      rotation: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
    },
    isBuiltin: true,
  },
  {
    schemaVersion: '1.0.0',
    id: 'builtin-battery',
    name: 'Battery (9V)',
    category: 'power',
    description: '9V DC battery source (voltage adjustable per instance in Inspector).',
    dimensions: { width: 28, height: 18, depth: 40 },
    electricalLimits: {
      maxVoltageV: 9,
      maxCurrentMa: 1000,
      notes: 'Default 9V DC supply. Avoid shorting + directly to -.',
    },
    pins: [
      { id: 'pos', name: '+', type: 'power', position2D: { x: -6, y: -19 }, position3D: { x: -6, y: 18, z: -15 } },
      { id: 'neg', name: '-', type: 'ground', position2D: { x: 6, y: -19 }, position3D: { x: 6, y: 18, z: -15 } },
    ],
    symbol2D: {
      kind: 'builtin',
      builtinType: 'battery',
      fileName: 'symbol.svg',
      svgContent: BATTERY_SVG,
    },
    model3D: {
      kind: 'builtin',
      builtinType: 'battery',
      scale: 1,
      rotation: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
    },
    isBuiltin: true,
  },
  {
    schemaVersion: '1.0.0',
    id: 'builtin-switch',
    name: 'Switch (SPST)',
    category: 'control',
    description: 'Single-pole single-throw toggle switch. Click in Inspector or canvas to open/close.',
    dimensions: { width: 26, height: 10, depth: 14 },
    electricalLimits: {
      maxVoltageV: 30,
      maxCurrentMa: 2000,
      notes: 'Toggle open/closed to break or complete a DC circuit.',
    },
    pins: [
      { id: 'p1', name: 'T1', type: 'passive', position2D: { x: -11, y: 0 }, position3D: { x: -10, y: 2, z: 0 } },
      { id: 'p2', name: 'T2', type: 'passive', position2D: { x: 11, y: 0 }, position3D: { x: 10, y: 2, z: 0 } },
    ],
    symbol2D: {
      kind: 'builtin',
      builtinType: 'switch',
      fileName: 'symbol.svg',
      svgContent: SWITCH_SVG,
    },
    model3D: {
      kind: 'builtin',
      builtinType: 'switch',
      scale: 1,
      rotation: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
    },
    isBuiltin: true,
  },
];
