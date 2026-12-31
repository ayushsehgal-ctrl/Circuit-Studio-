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
  consumePendingCsp: () => Promise<DesktopBinaryFile | null>;
  setDirtyState: (dirty: boolean, projectName: string) => void;
  confirmClose: () => void;
  onOpenCspExternal: (callback: (payload: DesktopBinaryFile) => void) => () => void;
  onMenuAction: (callback: (action: DesktopMenuAction) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronDesktopAPI;
  }
}

export {};
