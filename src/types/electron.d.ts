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

export type DesktopMenuAction = 'new' | 'open' | 'save' | 'save-as' | 'save-and-close';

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

export interface CompilerDiagnostic {
  file: string;
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface ArduinoCompileResult {
  ok: boolean;
  hex: string | null;
  stdout: string;
  stderr: string;
  diagnostics: CompilerDiagnostic[];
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

export interface ArduinoCoreInfo {
  id: string;
  name: string;
  latestVersion?: string;
  installedVersion?: string;
  installed: boolean;
}

export interface ArduinoDesktopAPI {
  getStatus: () => Promise<ArduinoCliStatus>;
  listPorts: () => Promise<ArduinoPortInfo[]>;
  listBoards: () => Promise<ArduinoBoardInfo[]>;
  compile: (args: {
    code: string;
    sketchName: string;
    fqbn: string;
  }) => Promise<ArduinoCompileResult>;
  upload: (args: {
    code: string;
    sketchName: string;
    fqbn: string;
    port: string;
  }) => Promise<ArduinoCompileResult>;
  startSerialMonitor: (args: {
    port: string;
    baud: number;
    fqbn?: string;
  }) => Promise<{ ok: boolean; port: string; baud: number }>;
  sendSerialMonitor: (text: string) => Promise<{ ok: boolean }>;
  stopSerialMonitor: () => Promise<{ ok: boolean }>;
  libList: () => Promise<ArduinoLibraryInfo[]>;
  libSearch: (query: string) => Promise<{ libraries: ArduinoLibraryInfo[]; error: string }>;
  libInstall: (name: string) => Promise<{ ok: boolean; output: string }>;
  libUninstall: (name: string) => Promise<{ ok: boolean; output: string }>;
  coreList: () => Promise<Array<{ id: string; installed: string; latest: string; name: string }>>;
  coreSearch: (query: string) => Promise<{ cores: ArduinoCoreInfo[]; error: string }>;
  coreInstall: (id: string) => Promise<{ ok: boolean; output: string }>;
  coreUninstall: (id: string) => Promise<{ ok: boolean; output: string }>;
  onLog: (callback: (text: string) => void) => () => void;
  onSerialData: (callback: (text: string) => void) => () => void;
  onSerialClosed: (callback: (code: number) => void) => () => void;
}

export interface ElectronDesktopAPI {
  isDesktop: boolean;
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
  consumePendingCsp: () => Promise<DesktopBinaryFile | null>;
  setDirtyState: (dirty: boolean, projectName: string) => void;
  confirmClose: () => void;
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
