import type { SketchFile } from '../../shared/arduinoSketch.mjs';

export type PinType =
  | 'power'
  | 'ground'
  | 'digital'
  | 'analog'
  | 'passive'
  | 'pwm'
  | 'communication';

export type ComponentCategory =
  | 'microcontroller'
  | 'passive'
  | 'actuator'
  | 'sensor'
  | 'indicator'
  | 'power'
  | 'control'
  | 'custom';

export type BuiltinComponentType =
  | 'breadboard'
  | 'arduino-uno'
  | 'led'
  | 'resistor'
  | 'dc-motor'
  | 'battery'
  | 'switch';

export type ModelFormat = 'glb' | 'gltf' | 'obj' | 'stl';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PinDefinition {
  id: string;
  name: string;
  type: PinType;
  /** Physical layout (mm from component center). Schematic pads are projected by pin ID. */
  position2D: Vec2;
  /** Local position in 3D view (mm from component origin; x=right, y=up, z=depth) */
  position3D: Vec3;
}

export interface ComponentDimensions {
  /** Width along X axis (mm) */
  width: number;
  /** Height along vertical Y axis in 3D (mm) */
  height: number;
  /** Depth along Z axis in 3D / Y axis in 2D (mm) */
  depth: number;
}

export interface ElectricalLimits {
  maxVoltageV?: number;
  maxCurrentMa?: number;
  powerRatingMw?: number;
  resistanceOhm?: number;
  notes?: string;
}

export interface Symbol2DDefinition {
  kind: 'builtin' | 'svg';
  builtinType?: BuiltinComponentType;
  /** File name inside .csc/.csp package */
  fileName?: string;
  /** Inline sanitized SVG markup */
  svgContent?: string;
}

export interface Model3DDefinition {
  kind: 'builtin' | 'mesh';
  builtinType?: BuiltinComponentType;
  format?: ModelFormat;
  /** File name inside .csc/.csp package */
  fileName?: string;
  /** Optional map of normalized glTF relative URI -> packaged ZIP path for companion .bin / texture files */
  companionFiles?: Record<string, string>;
  /** Reference into runtime AssetStore */
  assetId?: string;
  /** Uniform scale multiplier applied to the raw mesh */
  scale: number;
  /** Euler orientation correction in degrees */
  rotation: Vec3;
  /** Offset in mm applied after scaling/rotating */
  offset: Vec3;
}

export interface ComponentDefinition {
  schemaVersion: '1.0.0';
  id: string;
  name: string;
  category: ComponentCategory;
  description?: string;
  dimensions: ComponentDimensions;
  electricalLimits: ElectricalLimits;
  pins: PinDefinition[];
  symbol2D: Symbol2DDefinition;
  model3D: Model3DDefinition;
  isBuiltin?: boolean;
}

export interface AssetBinary {
  id: string;
  fileName: string;
  mimeType: string;
  data: Uint8Array;
  /** Optional companion binary files (e.g. .bin buffers and textures referenced by a .gltf) keyed by normalized relative URI */
  companionFiles?: Record<string, Uint8Array>;
}

export interface AutosaveSnapshot {
  schemaVersion: '1.0.0';
  projectName: string;
  createdAt: string;
  savedAt: string;
  circuit: CircuitData;
  components: ComponentDefinition[];
  assets: AssetBinary[];
}

export interface ComponentInstanceProperties {
  /** Override voltage in volts (for battery) */
  voltageV?: number;
  /** Override resistance in ohms (for resistor) */
  resistanceOhm?: number;
  /** Switch state: true = closed (conducting), false = open */
  closed?: boolean;
  /** Loaded Intel HEX firmware content (for Arduino Uno) */
  firmwareHex?: string;
  /** Original filename of loaded firmware (e.g. "blink.ino.hex") */
  firmwareFileName?: string;
  /** Saved Arduino C++ sketch source (.ino) for this Arduino instance */
  sketchCode?: string;
  /** Display filename for the sketch (e.g. "Blink.ino") */
  sketchFileName?: string;
  /** Additional source tabs, in display order. The main .ino stays in the legacy fields. */
  sketchFiles?: SketchFile[];
  /** Selected board FQBN (e.g. "arduino:avr:uno") */
  boardFqbn?: string;
}

export interface ComponentInstance {
  id: string;
  componentId: string;
  label: string;
  /** World coordinates in mm: x, y are ground-plane coordinates; z is elevation */
  position: Vec3;
  /** Clockwise rotation in 2D degrees (= -rotation around 3D Y axis) */
  rotationDeg: number;
  /** Optional per-instance simulation parameters (backward compatible with Stage 1 .csp) */
  properties?: ComponentInstanceProperties;
}

export interface PinRef {
  instanceId: string;
  pinId: string;
}

export interface Wire {
  id: string;
  /** Stable human-readable wire number (e.g. "W1", "W2") — optional for backward compatibility */
  label?: string;
  from: PinRef;
  to: PinRef;
  color: string;
  waypoints?: Vec2[];
}

/** A label follows its pin, or the stable wire ID through reconnections. */
export type NetTarget = PinRef | { wireId: string };

export interface NetLabel {
  name: string;
  target: NetTarget;
}

/** Indexed signals NAME[0] through NAME[width - 1] are separate electrical nets. */
export interface SignalBus {
  name: string;
  width: number;
}

export interface CircuitData {
  instances: ComponentInstance[];
  wires: Wire[];
  netLabels?: NetLabel[];
  buses?: SignalBus[];
  /** Monotonic counter for stable wire numbering across deletes & undo/redo */
  nextWireNumber?: number;
}

export interface ProjectManifest {
  format: 'circuit-studio-project';
  schemaVersion: '1.0.0';
  name: string;
  createdAt: string;
  updatedAt: string;
  appVersion: string;
  componentIds: string[];
  assetFiles: string[];
}

export type EditorTool = 'select' | 'wire';
export type ViewMode = 'split' | '2d' | '3d';
export type DrawingMode = 'breadboard' | 'schematic';
