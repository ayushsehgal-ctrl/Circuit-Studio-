import type { PinType } from '../types/circuit';
import { part } from './labParts';
import { SEGMENTS } from './display';

// 30-pin DevKit V1, viewed from above with USB to the left. Expose IO
// numbers even for pins whose board silkscreen uses only the UART alias.
function espHeader(z: number, pins: [string, string, PinType?][]) {
  return pins.map(([id, name, type = 'digital'], i): [string, string, number, number, number, PinType] =>
    [id, name, (7 - i) * 2.54, z, 4, type]);
}

const sensorPins: Parameters<typeof part>[1]['terminals'] = [
  ['vcc', 'VCC', -10, -5, 4, 'power'], ['gnd', 'GND', -10, 5, 4, 'ground'], ['out', 'OUT', 10, 0, 4, 'analog'],
];
function sensorBoard(color: string) {
  return `<rect x="-12" y="-8" width="24" height="16" rx="1.4" fill="${color}"/>
    <path d="M-10 -6V6M10 -2V2" stroke="#161d29" stroke-width="2.8"/>`;
}

export const MODULES = [
  part('distance-sensor', {
    name: 'Distance sensor (analog)', category: 'sensor', size: [24, 7, 16],
    description: 'Linear rangefinder. Supply 3.3–5.5 V and read OUT on an ADC. Each centimetre adds 10 mV, so 100 cm gives 1 V.',
    electricalLimits: { maxVoltageV: 5.5, maxCurrentMa: 1, notes: '1 mA output · 2–300 cm.' },
    terminals: sensorPins,
    drawing: `${sensorBoard('#9b393c')}
      <rect x="-7.6" y="-4.3" width="15.2" height="8.6" rx="1.5" fill="#141a26"/>
      <circle cx="-3.7" r="3" fill="#372e55" stroke="#9287a7" stroke-width=".6"/>
      <circle cx="3.7" r="3" fill="#182333" stroke="#677894" stroke-width=".6"/>
      <path d="M-5.3 0Q-5.3 -1.6 -3.7 -1.6M2.1 0Q2.1 -1.6 3.7 -1.6" fill="none" stroke="#b4e2fa" stroke-width=".75"/>
      <text y="7.1" fill="#ffe2d6" font-size="2.4" text-anchor="middle">10mV/cm</text>`,
  }),
  part('light-sensor', {
    name: 'Light sensor (LDR)', category: 'sensor', size: [24, 6, 16],
    description: 'Photoresistor from VCC to OUT with a 10 kΩ pull-down to GND. Connect OUT to an analog input. Brighter light raises the voltage.',
    electricalLimits: { maxVoltageV: 5.5, notes: '10 kΩ at 100 lx · 1 MΩ in darkness.' },
    terminals: sensorPins,
    drawing: `${sensorBoard('#485192')}
      <path d="M-6 0H6" stroke="#cdd8df" stroke-width="1.7"/>
      <circle r="5.4" fill="#f1c991" stroke="#f8d9b0" stroke-width=".6"/>
      <path d="M-4 0H-3V-2.5H-1V3H1V-3H3V0H4" fill="none" stroke="#92422c" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M6 5H10" stroke="#cdd8df" stroke-width="1.8"/><path d="M7 5H9" stroke="#272935" stroke-width="1.8"/>`,
  }),
  part('temperature-sensor', {
    name: 'Temperature sensor (TMP36)', category: 'sensor', size: [24, 7, 16],
    description: 'Analog thermometer. Supply 2.7–5.5 V and connect OUT to an ADC. Output is 0.5 V at 0 °C, plus 10 mV per °C.',
    electricalLimits: { maxVoltageV: 5.5, maxCurrentMa: 1, notes: '1 mA output · −40 to 125 °C.' },
    terminals: sensorPins,
    drawing: `${sensorBoard('#1f6074')}
      <path d="M-3 3V0M0 3V0M3 3V0" stroke="#c8d3de" stroke-width="1"/>
      <path d="M-5 1A5 5 0 0 1 5 1Z" fill="#24272d" stroke="#657283" stroke-width=".5"/>
      <text y="6" fill="#e5f5ff" font-size="2.6" font-weight="bold" text-anchor="middle">TMP36</text>`,
  }),
  part('potentiometer', {
    name: 'Potentiometer', category: 'passive', size: [22, 13, 18],
    description: 'Linear divider. Connect A to GND, B to the positive rail and the W wiper to an analog input. Turn from A (0%) to B (100%).',
    electricalLimits: { powerRatingMw: 250, notes: '250 mW track · 10 kΩ by default.' },
    terminals: [['a', 'A', -10, 0, 1], ['w', 'W', -10, 5, 1], ['b', 'B', 10, 0, 1]],
    drawing: `<path d="M-10 0H10M-10 5H0" stroke="#b9c6ce" stroke-width="1.6"/>
      <rect x="-8" y="-8" width="16" height="16" rx="1.5" fill="#235d9a"/>
      <circle r="7.1" fill="#c4ced9"/><circle r="5.6" fill="#202832" stroke="#546170" stroke-width=".75"/>
      <path d="M-4.7 4.7L-4.1 4.1M-6.6 0H-5.8M0 -6.6V-5.8M6.6 0H5.8M4.7 4.7L4.1 4.1" stroke="#202832" stroke-width=".6"/>`,
  }),
  part('button', {
    name: 'Push button (momentary)', category: 'control', size: [18, 8, 13],
    description: 'Normally open. Hold the button while running, or use the control below. For INPUT_PULLUP, connect between the input and GND.',
    electricalLimits: { maxVoltageV: 12, maxCurrentMa: 50 },
    terminals: [['p1', '1', -8, 0, 1], ['p2', '2', 8, 0, 1]],
    drawing: `<path d="M-8 0H8" stroke="#b9c6ce" stroke-width="1.6"/>
      <rect x="-6" y="-6" width="12" height="12" rx="1.5" fill="#202935"/>
      <rect x="-5.5" y="-5.5" width="11" height="11" rx="1.5" fill="#b2beca"/>
      <path d="M-4 -4H-3.9M4 -4H3.9M-4 4H-3.9M4 4H3.9" stroke="#2a3343" stroke-width="1.6" stroke-linecap="round"/>
      <circle r="4" fill="#222c3c"/><circle r="3.4" fill="#d5413a"/><circle r="2.8" fill="none" stroke="#f57e6a" stroke-width=".4"/>`,
  }),
  part('display', {
    name: 'Display (7-segment)', category: 'indicator', size: [28, 8, 28],
    description: 'Common-cathode LED digit. Connect COM to GND, drive A–G and DP high to light them. Includes a 330 Ω resistor per segment.',
    electricalLimits: { maxVoltageV: 5.5, maxCurrentMa: 20, notes: '20 mA per segment.' },
    terminals: [
      ...SEGMENTS.map(({ id }, i): [string, string, number, number, number] =>
        [id, id.toUpperCase(), i < 5 ? -12 : 12, (i < 5 ? i - 2 : i - 6.5) * 5, 4]),
      ['com', 'COM', 12, 7.5, 4, 'ground'],
    ],
    drawing: `<rect x="-14" y="-14" width="28" height="28" rx="1.5" fill="#174a46"/>
      <rect x="-10" y="-12" width="20" height="24" rx="1.3" fill="#131821" stroke="#57616e" stroke-width=".6"/>`,
  }),
  part('motor-driver', {
    name: 'Motor driver (H-bridge)', category: 'control', size: [36, 8, 27],
    description: 'VM powers a DC motor on OUT1/2. Tie GND to the controller. Enable with EN high or PWM. IN1/2: 10 forward, 01 reverse, equal to brake.',
    electricalLimits: { maxVoltageV: 12, maxCurrentMa: 1500, notes: '2.5–12 V motor rail · 2.0 V logic threshold · inputs pulled low.' },
    terminals: [['vm', 'VM', -15, -9, 5, 'power'], ['gnd', 'GND', -15, -3, 5, 'ground'],
      ['en', 'EN', -15, 3, 5, 'pwm'], ['in1', 'IN1', -15, 9, 5, 'digital'], ['in2', 'IN2', 15, 9, 5, 'digital'],
      ['out1', 'OUT1', 15, -7, 7], ['out2', 'OUT2', 15, 0, 7]],
    drawing: `<rect x="-18" y="-13.5" width="36" height="27" rx="1.8" fill="#953534"/>
      <path d="M-15 -11V11M13 9H17" stroke="#171c26" stroke-width="3"/>
      <rect x="12" y="-10.5" width="6" height="14" fill="#3579be"/>
      <rect x="-5" y="-9" width="12" height="15" rx="1" fill="#222831"/>
      <path d="M-3 -8V5M0 -8V5M3 -8V5M6 -8V5" stroke="#566477" stroke-width="1.2"/>
      <circle cx="-9" cy="-6" r="2.7" fill="#bacae0"/><circle cx="-9" cy="1" r="2.7" fill="#bacae0"/>
      <text x="0" y="11" text-anchor="middle" font-size="3" fill="white">H-BRIDGE</text>`,
  }),
  part('relay', {
    name: 'Relay module', category: 'control', size: [40, 16, 22],
    description: '5 V active-high relay. IN switches COM from NC to NO. The SPDT contacts are isolated from the input side.',
    electricalLimits: { maxVoltageV: 5.5, maxCurrentMa: 2000, notes: '5 V coil · 2 A contacts at up to 30 V DC.' },
    terminals: [['vcc', 'VCC', -18, -5, 4, 'power'], ['gnd', 'GND', -18, 0, 4, 'ground'], ['in', 'IN', -18, 5, 4, 'digital'],
      ['nc', 'NC', 17, -6, 7], ['com', 'COM', 17, 0, 7], ['no', 'NO', 17, 6, 7]],
    drawing: `<rect x="-20" y="-11" width="40" height="22" rx="1.5" fill="#17544e"/>
      <rect x="-10" y="-9" width="22" height="18" rx="1" fill="#235eae" stroke="#85baff" stroke-width=".5"/>
      <rect x="14" y="-9" width="6" height="18" fill="#50a880"/>
      <path d="M7 0H2L-3 -4H-6 M-3 4H-6" stroke="white" fill="none" stroke-width=".6"/>
      <text x="1" y="7" fill="#e4f2ff" font-size="2.5" text-anchor="middle">5V SPDT</text>
      <circle cx="-13" cy="-6" r="1.3" fill="#182d26"/>`,
  }),
  part('servo', {
    name: 'Servo (180°)', category: 'actuator', size: [35, 26, 24],
    description: 'Position servo. Connect 4.5–6 V, common GND and an Arduino Servo signal. The horn follows 0–180° commands.',
    electricalLimits: { maxVoltageV: 6, notes: 'Ideal pulse receiver · no load or motor current.' },
    terminals: [['gnd', 'GND', -16, -5, 3, 'ground'], ['vcc', 'V+', -16, 0, 3, 'power'], ['sig', 'SIG', -16, 5, 3, 'pwm']],
    drawing: `<path d="M-16 -5L-9 -1" stroke="#8d5138" stroke-width="1.3"/><path d="M-16 0H-9" stroke="#dc2626" stroke-width="1.3"/>
      <path d="M-16 5L-9 1" stroke="#fbb037" stroke-width="1.3"/>
      <rect x="-11" y="-5" width="28" height="10" rx="1" fill="#2565ad"/>
      <rect x="-8.5" y="-6.4" width="23" height="12.8" rx="1" stroke="#6ba3de" stroke-width=".4" fill="#25599b"/>
      <circle cx="8" r="5.8" fill="#183e81"/><circle cx="0" r="3.8" fill="#173c7b"/>`,
  }),
  part('esp32', {
    name: 'ESP32 DevKit V1', category: 'microcontroller', size: [52, 6, 28],
    description: 'Wiring only · 30 pins, 3.3 V logic. Both GND pins are connected internally. No simulated power, GPIO or firmware.',
    electricalLimits: { notes: 'GPIO34–39 are input only.' },
    terminals: [
      ...espHeader(-12, [
        ['en', 'EN'], ['gpio36', 'VP 36', 'analog'], ['gpio39', 'VN 39', 'analog'], ['gpio34', 'IO34', 'analog'],
        ['gpio35', 'IO35', 'analog'], ['gpio32', 'IO32'], ['gpio33', 'IO33'], ['gpio25', 'IO25'], ['gpio26', 'IO26'],
        ['gpio27', 'IO27'], ['gpio14', 'IO14'], ['gpio12', 'IO12'], ['gpio13', 'IO13'], ['gnd1', 'GND', 'ground'], ['vin', 'VIN', 'power'],
      ]),
      ...espHeader(12, [
        ['gpio23', 'IO23'], ['gpio22', 'IO22'], ['gpio1', 'TX0 1', 'communication'], ['gpio3', 'RX0 3', 'communication'],
        ['gpio21', 'IO21'], ['gpio19', 'IO19'], ['gpio18', 'IO18'], ['gpio5', 'IO5'], ['gpio17', 'TX2 17', 'communication'],
        ['gpio16', 'RX2 16', 'communication'], ['gpio4', 'IO4'], ['gpio2', 'IO2'], ['gpio15', 'IO15'], ['gnd2', 'GND', 'ground'], ['3v3', '3V3', 'power'],
      ]),
    ],
    drawing: `<rect x="-24.5" y="-13.8" width="49" height="27.6" rx="2" fill="#202935" stroke="#8895a5" stroke-width=".35"/>
      <path d="M-19 -12H19M-19 12H19" stroke="#11151a" stroke-width="2.5"/>
      <rect x="-26" y="-4" width="7" height="8" rx=".6" fill="#aebac7"/>
      <path d="M-25 -3V3" stroke="#414954"/>
      <rect x="-14" y="-3" width="6" height="6" fill="#111820" stroke="#445064" stroke-width=".4"/>
      <path d="M-21 -9H-17M-21 9H-17" stroke="#a7b3bf" stroke-width="3"/>
      <rect x="-3" y="-9" width="28" height="18" fill="#103c39"/>
      <rect x="-2.5" y="-8.5" width="19" height="17" rx="1" fill="#b5bbc3"/>
      <text x="7" y="1" font-size="3.4" font-weight="bold" text-anchor="middle" fill="#202935">ESP32</text>
      <path d="M17 -7H23V-4H19V-1H23V2H19V5H23V7H17" fill="none" stroke="#dbc18b" stroke-width=".8"/>`,
  }),
];
