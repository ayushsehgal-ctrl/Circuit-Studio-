import type { ComponentDefinition } from '../types/circuit';
import { BREADBOARD } from './breadboard';
import { LAB_PARTS } from './labParts';
import { MODULES } from './modules';

const ARDUINO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-34.3 -26.65 68.6 53.3" width="68.6" height="53.3">
  <!-- Arduino Uno R3 PCB outline with iconic right-edge notches -->
  <path d="M -34.3 -26.65 L 31.7 -26.65 L 34.3 -24.05 L 34.3 11.35 L 31.7 13.95 L 31.7 24.05 L 29.1 26.65 L -34.3 26.65 Z" fill="#0d5b68" stroke="#64748b" stroke-width="0.6"/>
  <!-- Silkscreen outline -->
  <path d="M -33.1 -25.45 L 31.1 -25.45 L 33.1 -23.45 L 33.1 10.85 L 30.5 13.45 L 30.5 23.45 L 28.5 25.45 L -33.1 25.45 Z" fill="none" stroke="#94c5ce" stroke-width="0.28" opacity="0.6"/>
  <!-- Mounting holes (4x M3) -->
  <circle cx="-20.3" cy="-24.1" r="1.6" fill="#0a0d12" stroke="#c9a84c" stroke-width="0.45"/>
  <circle cx="31.8" cy="-11.4" r="1.6" fill="#0a0d12" stroke="#c9a84c" stroke-width="0.45"/>
  <circle cx="-19.0" cy="24.1" r="1.6" fill="#0a0d12" stroke="#c9a84c" stroke-width="0.45"/>
  <circle cx="31.8" cy="16.5" r="1.6" fill="#0a0d12" stroke="#c9a84c" stroke-width="0.45"/>
  <!-- USB-B receptacle -->
  <rect x="-34.3" y="-17.5" width="15.8" height="12.0" rx="0.6" fill="#b8c0cc" stroke="#475569" stroke-width="0.5"/>
  <rect x="-34.3" y="-15.5" width="2.2" height="8.0" fill="#64748b"/>
  <!-- DC Barrel Jack -->
  <rect x="-34.3" y="10.2" width="13.8" height="9.0" rx="0.5" fill="#1c2026" stroke="#4b5563" stroke-width="0.5"/>
  <rect x="-34.3" y="12.2" width="2.8" height="5.0" fill="#0f1216"/>
  <!-- Reset tactile switch -->
  <rect x="-27.2" y="-24.0" width="5.4" height="5.4" rx="0.5" fill="#9ca3af" stroke="#4b5563" stroke-width="0.4"/>
  <circle cx="-24.5" cy="-21.3" r="1.6" fill="#dc2626"/>
  <!-- ATmega16U2 USB-Serial QFN -->
  <rect x="-14.5" y="-14.5" width="5.2" height="5.2" rx="0.3" fill="#181c22" stroke="#4b5563" stroke-width="0.35"/>
  <!-- Voltage regulator + filter capacitors -->
  <rect x="-17.5" y="11.5" width="5.5" height="4.2" rx="0.3" fill="#181c22" stroke="#4b5563" stroke-width="0.35"/>
  <circle cx="-15.0" cy="6.2" r="2.3" fill="#cbd5e1" stroke="#475569" stroke-width="0.4"/>
  <circle cx="-9.5" cy="6.2" r="2.3" fill="#cbd5e1" stroke="#475569" stroke-width="0.4"/>
  <!-- 16 MHz crystal -->
  <rect x="-11.5" y="-4.5" width="8.5" height="3.2" rx="1.4" fill="#cbd5e1" stroke="#475569" stroke-width="0.35"/>
  <!-- ATmega328P DIP-28 -->
  <rect x="-5.5" y="2.0" width="33.0" height="9.2" rx="0.6" fill="#15181e" stroke="#4b5563" stroke-width="0.45"/>
  <path d="M -5.5 5.1 A 1.5 1.5 0 0 1 -5.5 8.1" fill="none" stroke="#64748b" stroke-width="0.45"/>
  <!-- ICSP 2x3 header -->
  <rect x="27.2" y="-1.5" width="4.8" height="7.4" rx="0.3" fill="#15181e" stroke="#64748b" stroke-width="0.35"/>
  <!-- Top female headers: 10-pin (SCL..D8) + 8-pin (D7..D0) -->
  <rect x="-16.5" y="-25.5" width="25.6" height="2.6" rx="0.3" fill="#14171c" stroke="#3f4652" stroke-width="0.3"/>
  <rect x="10.7" y="-25.5" width="20.6" height="2.6" rx="0.3" fill="#14171c" stroke="#3f4652" stroke-width="0.3"/>
  <!-- Bottom female headers: 7-pin Power (IOREF..VIN) + 6-pin Analog (A0..A5) -->
  <rect x="-2.6" y="22.9" width="17.8" height="2.6" rx="0.3" fill="#14171c" stroke="#3f4652" stroke-width="0.3"/>
  <rect x="17.7" y="22.9" width="15.3" height="2.6" rx="0.3" fill="#14171c" stroke="#3f4652" stroke-width="0.3"/>
  <!-- Board typography -->
  <text x="8.5" y="-7.5" text-anchor="middle" font-family="ui-monospace, monospace" font-size="3.9" font-weight="700" fill="#d8eff3" letter-spacing="0.3">ARDUINO UNO R3</text>
  <text x="11.0" y="7.7" text-anchor="middle" font-family="ui-monospace, monospace" font-size="2.2" fill="#9ca3af">ATMEGA328P</text>
</svg>`;

const LED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -5 10 10" width="10" height="10">
  <!-- 5mm LED outer flange (5.9mm) with flat cathode side on right -->
  <path d="M 2.55 -1.48 A 2.95 2.95 0 1 0 2.55 1.48 Z" fill="#991b1b" stroke="#cbd5e1" stroke-width="0.45"/>
  <!-- 5mm LED lens body -->
  <circle cx="0" cy="0" r="2.35" fill="#dc2626" stroke="#fca5a5" stroke-width="0.35"/>
  <!-- Specular highlight -->
  <circle cx="-0.75" cy="-0.75" r="0.65" fill="#fee2e2" fill-opacity="0.65"/>
  <!-- Anode (+) and Cathode (-) lead markers -->
  <text x="-3.7" y="-2.5" text-anchor="middle" font-family="ui-monospace, monospace" font-size="2.1" font-weight="700" fill="#e5e7eb">+</text>
  <text x="3.7" y="-2.5" text-anchor="middle" font-family="ui-monospace, monospace" font-size="2.1" font-weight="700" fill="#e5e7eb">−</text>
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
  BREADBOARD,
  {
    schemaVersion: '1.0.0',
    id: 'builtin-arduino-uno',
    name: 'Arduino Uno R3',
    manufacturer: 'Arduino', partNumber: 'A000066',
    datasheetUrl: 'https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf',
    category: 'microcontroller',
    description: 'ATmega328P microcontroller board (68.6 × 53.3 mm) with full digital, PWM, analog, and power headers at 2.54 mm pitch.',
    dimensions: { width: 68.6, height: 14, depth: 53.3 },
    electricalLimits: {
      maxVoltageV: 12,
      maxCurrentMa: 500,
      notes: 'Recommended input 7–12V; logic level 5V (20 mA per I/O pin).',
    },
    pins: [
      // Top header J3 (10-pin, 2.54 mm pitch): SCL, SDA, AREF, GND, D13..D8
      { id: 'scl', name: 'SCL', type: 'communication', position2D: { x: -15.16, y: -24.2 }, position3D: { x: -15.16, y: 10.6, z: -24.2 } },
      { id: 'sda', name: 'SDA', type: 'communication', position2D: { x: -12.62, y: -24.2 }, position3D: { x: -12.62, y: 10.6, z: -24.2 } },
      { id: 'aref', name: 'AREF', type: 'analog', position2D: { x: -10.08, y: -24.2 }, position3D: { x: -10.08, y: 10.6, z: -24.2 } },
      { id: 'gnd3', name: 'GND', type: 'ground', position2D: { x: -7.54, y: -24.2 }, position3D: { x: -7.54, y: 10.6, z: -24.2 } },
      { id: 'd13', name: 'D13', type: 'digital', position2D: { x: -5.0, y: -24.2 }, position3D: { x: -5.0, y: 10.6, z: -24.2 } },
      { id: 'd12', name: 'D12', type: 'digital', position2D: { x: -2.46, y: -24.2 }, position3D: { x: -2.46, y: 10.6, z: -24.2 } },
      { id: 'd11', name: 'D11~', type: 'pwm', position2D: { x: 0.08, y: -24.2 }, position3D: { x: 0.08, y: 10.6, z: -24.2 } },
      { id: 'd10', name: 'D10~', type: 'pwm', position2D: { x: 2.62, y: -24.2 }, position3D: { x: 2.62, y: 10.6, z: -24.2 } },
      { id: 'd9', name: 'D9~', type: 'pwm', position2D: { x: 5.16, y: -24.2 }, position3D: { x: 5.16, y: 10.6, z: -24.2 } },
      { id: 'd8', name: 'D8', type: 'digital', position2D: { x: 7.7, y: -24.2 }, position3D: { x: 7.7, y: 10.6, z: -24.2 } },
      // Top header J1 (8-pin, 2.54 mm pitch after 4.06 mm Uno gap): D7..D0
      { id: 'd7', name: 'D7', type: 'digital', position2D: { x: 11.76, y: -24.2 }, position3D: { x: 11.76, y: 10.6, z: -24.2 } },
      { id: 'd6', name: 'D6~', type: 'pwm', position2D: { x: 14.3, y: -24.2 }, position3D: { x: 14.3, y: 10.6, z: -24.2 } },
      { id: 'd5', name: 'D5~', type: 'pwm', position2D: { x: 16.84, y: -24.2 }, position3D: { x: 16.84, y: 10.6, z: -24.2 } },
      { id: 'd4', name: 'D4', type: 'digital', position2D: { x: 19.38, y: -24.2 }, position3D: { x: 19.38, y: 10.6, z: -24.2 } },
      { id: 'd3', name: 'D3~', type: 'pwm', position2D: { x: 21.92, y: -24.2 }, position3D: { x: 21.92, y: 10.6, z: -24.2 } },
      { id: 'd2', name: 'D2', type: 'digital', position2D: { x: 24.46, y: -24.2 }, position3D: { x: 24.46, y: 10.6, z: -24.2 } },
      { id: 'd1', name: 'D1/TX', type: 'communication', position2D: { x: 27.0, y: -24.2 }, position3D: { x: 27.0, y: 10.6, z: -24.2 } },
      { id: 'd0', name: 'D0/RX', type: 'communication', position2D: { x: 29.54, y: -24.2 }, position3D: { x: 29.54, y: 10.6, z: -24.2 } },
      // Bottom Power header (7 active pins, 2.54 mm pitch): IOREF, RESET, 3.3V, 5V, GND, GND, VIN
      { id: 'ioref', name: 'IOREF', type: 'power', position2D: { x: -1.28, y: 24.2 }, position3D: { x: -1.28, y: 10.6, z: 24.2 } },
      { id: 'reset', name: 'RESET', type: 'digital', position2D: { x: 1.26, y: 24.2 }, position3D: { x: 1.26, y: 10.6, z: 24.2 } },
      { id: '3v3', name: '3.3V', type: 'power', position2D: { x: 3.8, y: 24.2 }, position3D: { x: 3.8, y: 10.6, z: 24.2 } },
      { id: '5v', name: '5V', type: 'power', position2D: { x: 6.34, y: 24.2 }, position3D: { x: 6.34, y: 10.6, z: 24.2 } },
      { id: 'gnd1', name: 'GND', type: 'ground', position2D: { x: 8.88, y: 24.2 }, position3D: { x: 8.88, y: 10.6, z: 24.2 } },
      { id: 'gnd2', name: 'GND', type: 'ground', position2D: { x: 11.42, y: 24.2 }, position3D: { x: 11.42, y: 10.6, z: 24.2 } },
      { id: 'vin', name: 'VIN', type: 'power', position2D: { x: 13.96, y: 24.2 }, position3D: { x: 13.96, y: 10.6, z: 24.2 } },
      // Bottom Analog header (6-pin, 2.54 mm pitch after 5.08 mm gap): A0..A5
      { id: 'a0', name: 'A0', type: 'analog', position2D: { x: 19.04, y: 24.2 }, position3D: { x: 19.04, y: 10.6, z: 24.2 } },
      { id: 'a1', name: 'A1', type: 'analog', position2D: { x: 21.58, y: 24.2 }, position3D: { x: 21.58, y: 10.6, z: 24.2 } },
      { id: 'a2', name: 'A2', type: 'analog', position2D: { x: 24.12, y: 24.2 }, position3D: { x: 24.12, y: 10.6, z: 24.2 } },
      { id: 'a3', name: 'A3', type: 'analog', position2D: { x: 26.66, y: 24.2 }, position3D: { x: 26.66, y: 10.6, z: 24.2 } },
      { id: 'a4', name: 'A4', type: 'analog', position2D: { x: 29.2, y: 24.2 }, position3D: { x: 29.2, y: 10.6, z: 24.2 } },
      { id: 'a5', name: 'A5', type: 'analog', position2D: { x: 31.74, y: 24.2 }, position3D: { x: 31.74, y: 10.6, z: 24.2 } },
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
    description: 'Standard T-1 3/4 (5mm) through-hole red LED with 2.54 mm lead pitch and flat cathode edge.',
    dimensions: { width: 10, height: 15.5, depth: 10 },
    electricalLimits: {
      maxVoltageV: 2.2,
      maxCurrentMa: 20,
      powerRatingMw: 45,
      notes: 'Requires a current-limiting resistor when driven from 5V.',
    },
    pins: [
      { id: 'anode', name: 'Anode (+)', type: 'passive', position2D: { x: -1.27, y: 0 }, position3D: { x: -1.27, y: 0.4, z: 0 } },
      { id: 'cathode', name: 'Cathode (-)', type: 'passive', position2D: { x: 1.27, y: 0 }, position3D: { x: 1.27, y: 0.4, z: 0 } },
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
    description: 'Single-pole single-throw toggle switch. Double-click the switch or use the Switch button in Properties to open or close it.',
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
  ...LAB_PARTS,
  ...MODULES,
];
