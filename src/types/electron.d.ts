import type { SketchFile } from '../../shared/arduinoSketch.mjs';
import type { AvrDebugInfo, DebugStep, SourceLine } from '../simulation/avrDebugger';

export interface DesktopBinaryFile {
  filePath: string;
  name: string;
  data: Uint8Array;
}

export interface DesktopTextFile {
  filePath: string;
  name: string;
  text: string;
}

export interface DesktopSaveResult {
  filePath: string;
  name: string;
}

export type DesktopMenuAction = 'new' | 'open' | 'save' | 'save-as' | 'save-and-close' | 'palette' | 'shortcuts' | 'pcb'
  | 'component-editor' | 'bom' | 'export-drawing' | 'versions' | 'tutorials';

export interface ArduinoCliStatus {
  available: boolean;
  version: string;
  avrInstalled: boolean;
}

export interface ArduinoPortInfo {
  address: string;
  label: string;
  protocol: string;
  protocolLabel: string;
  boardName: string;
  fqbn: string;
}

export interface ArduinoBoardInfo {
  name: string;
  fqbn: string;
}

export interface ArduinoBoardDetails {
  name: string;
  version: string;
  options: Array<{
    key: string;
    label: string;
    values: Array<{ id: string; label: string }>;
    defaultValue: string;
  }>;
  programmers: Array<{ id: string; name: string }>;
}

export interface CompilerDiagnostic {
  file: string;
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface HardwarePause {
  id: number;
  status: 'paused';
  reason: string;
  frames: Array<{ fn: string; file: string; line: number; pc?: string; location?: SourceLine }>;
  variables: Array<{ name: string; type?: string; value?: string }>;
}

export type HardwareDebugSession = HardwarePause | { id: number; status: 'running' };
export type HardwareDebugAction = DebugStep | 'pause' | 'stop';
type HardwareDebugEvent = HardwareDebugSession | { id: number; status: 'closed'; error?: string };

export interface ArduinoCompileResult {
  ok: boolean;
  hex: string | null;
  stdout: string;
  stderr: string;
  diagnostics: CompilerDiagnostic[];
  debug?: AvrDebugInfo;
  hardwareDebug?: HardwarePause;
  summary: string;
}

export interface ArduinoLibraryInfo {
  name: string;
  version: string;
  installedVersion?: string;
  author: string;
  sentence: string;
  installed: boolean;
}

export interface ArduinoLibraryExample {
  id: string;
  name: string;
  library: string;
}

export interface ArduinoCoreInfo {
  id: string;
  name: string;
  latestVersion?: string;
  installedVersion?: string;
  installed: boolean;
}

export interface ArduinoCommandResult {
  ok: boolean;
  output: string;
}

export interface ArduinoProgrammer {
  programmer: string;
  directUsb: boolean;
}

export interface ArduinoSketchBuild {
  code: string;
  sketchName: string;
  sketchFiles?: SketchFile[];
  fqbn: string;
  warnings?: 'none' | 'default' | 'more' | 'all';
  verbose?: boolean;
}

export interface ArduinoDesktopAPI {
  getStatus: () => Promise<ArduinoCliStatus>;
  listPorts: () => Promise<ArduinoPortInfo[]>;
  listBoards: () => Promise<ArduinoBoardInfo[]>;
  boardDetails: (fqbn: string) => Promise<ArduinoBoardDetails>;
  compile: (args: ArduinoSketchBuild) => Promise<ArduinoCompileResult>;
  debugSimulator: (args: ArduinoSketchBuild) => Promise<ArduinoCompileResult>;
  debugCheck: (args: { fqbn: string; port: string; programmer?: string }) => Promise<boolean>;
  debugControl: (id: number, action: HardwareDebugAction, points?: SourceLine[]) => Promise<void>;
  onDebugEvent: (callback: (state: HardwareDebugEvent) => void) => () => void;
  exportBinaries: (args: ArduinoSketchBuild) => Promise<ArduinoCompileResult>;
  upload: (args: ArduinoSketchBuild & { port: string; debug?: boolean } & Partial<ArduinoProgrammer>) => Promise<ArduinoCompileResult>;
  burnBootloader: (args: ArduinoProgrammer & { fqbn: string; port: string; verbose: boolean }) => Promise<ArduinoCommandResult>;
  cancelBuild: () => Promise<void>;
  startSerialMonitor: (args: {
    port: string;
    baud: number;
    fqbn?: string;
  }) => Promise<{ ok: boolean; port: string; baud: number }>;
  sendSerialMonitor: (text: string) => Promise<{ ok: boolean }>;
  stopSerialMonitor: () => Promise<{ ok: boolean }>;
  libList: () => Promise<ArduinoLibraryInfo[]>;
  libExamples: (fqbn: string) => Promise<ArduinoLibraryExample[]>;
  openLibraryExample: (fqbn: string, id: string) => Promise<SketchFile[]>;
  libUpdateIndex: () => Promise<ArduinoCommandResult>;
  libSearch: (query: string) => Promise<{ libraries: ArduinoLibraryInfo[]; error: string }>;
  libInstall: (name: string) => Promise<ArduinoCommandResult>;
  libInstallZip: () => Promise<ArduinoCommandResult | null>;
  libUninstall: (name: string) => Promise<ArduinoCommandResult>;
  coreList: () => Promise<Array<{ id: string; installed: string; latest: string; name: string }>>;
  coreSearch: (query: string) => Promise<{ cores: ArduinoCoreInfo[]; error: string }>;
  coreInstall: (id: string) => Promise<ArduinoCommandResult>;
  coreUninstall: (id: string) => Promise<ArduinoCommandResult>;
  getBoardUrls: () => Promise<string[]>;
  setBoardUrls: (urls: string[]) => Promise<string[]>;
  coreUpdateIndex: () => Promise<ArduinoCommandResult>;
  onLog: (callback: (text: string) => void) => () => void;
  onSerialData: (callback: (text: string) => void) => () => void;
  onSerialClosed: (callback: (code: number) => void) => () => void;
}

export interface SketchbookContents {
  dir: string;
  isDefault: boolean;
  names: string[];
}

export interface ElectronDesktopAPI {
  isDesktop: boolean;
  isMac: boolean;
  pcb: {
    available: () => Promise<boolean>;
    route: (args: { dsn: string; edge: number; width: number; clearance: number }) => Promise<string | null>;
    cancel: () => Promise<void>;
    open: (type: 'kicad_pcb' | 'ses') => Promise<DesktopTextFile | null>;
    save: (args: { suggestedName: string; data: Uint8Array }) => Promise<DesktopSaveResult | null>;
  };
  openDatasheet: (url: string) => Promise<void>;
  exportFile: (args: { suggestedName: string; data: Uint8Array }) => Promise<DesktopSaveResult | null>;
  openCspDialog: () => Promise<DesktopBinaryFile | null>;
  saveCspDialog: (args: {
    filePath?: string | null;
    suggestedName: string;
    data: Uint8Array;
    forceDialog?: boolean;
  }) => Promise<DesktopSaveResult | null>;
  openCscDialog: () => Promise<DesktopBinaryFile | null>;
  saveCscDialog: (args: {
    suggestedName: string;
    data: Uint8Array;
  }) => Promise<DesktopSaveResult | null>;
  openHexDialog: () => Promise<DesktopTextFile | null>;
  openInoDialog: () => Promise<DesktopTextFile | null>;
  saveInoDialog: (args: {
    suggestedName: string;
    text: string;
  }) => Promise<DesktopSaveResult | null>;
  openSketchFolderDialog: () => Promise<SketchFile[] | null>;
  exportSketchFolderDialog: (files: SketchFile[]) => Promise<DesktopSaveResult | null>;
  sketchbook: {
    list: () => Promise<SketchbookContents>;
    open: (name: string) => Promise<SketchFile[]>;
    save: (files: SketchFile[]) => Promise<string>;
    choose: (reset?: boolean) => Promise<SketchbookContents | null>;
    show: () => Promise<void>;
  };
  rendererReady: () => void;
  setDirtyState: (dirty: boolean, projectName: string) => void;
  confirmClose: (saved: boolean) => void;
  onOpenCspExternal: (callback: (payload: DesktopBinaryFile) => void) => () => void;
  onMenuAction: (callback: (action: DesktopMenuAction) => void) => () => void;
  arduino: ArduinoDesktopAPI;
}

declare global {
  interface Window {
    electronAPI?: ElectronDesktopAPI;
  }
}

export {};
