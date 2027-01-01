'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isDesktop: true,
  isMac: process.platform === 'darwin',
  openDatasheet: (url) => ipcRenderer.invoke('component:datasheet', url),
  exportFile: (args) => ipcRenderer.invoke('project:export', args),
  pcb: {
    available: () => ipcRenderer.invoke('pcb:available'),
    route: (args) => ipcRenderer.invoke('pcb:route', args),
    cancel: () => ipcRenderer.invoke('pcb:cancel'),
    open: (type) => ipcRenderer.invoke('pcb:open', type),
    save: (args) => ipcRenderer.invoke('pcb:save', args),
  },

  openCspDialog: () => ipcRenderer.invoke('dialog:open-csp'),
  saveCspDialog: (args) => ipcRenderer.invoke('dialog:save-csp', args),
  openCscDialog: () => ipcRenderer.invoke('dialog:open-csc'),
  saveCscDialog: (args) => ipcRenderer.invoke('dialog:save-csc', args),
  openHexDialog: () => ipcRenderer.invoke('dialog:open-hex'),
  openInoDialog: () => ipcRenderer.invoke('dialog:open-ino'),
  saveInoDialog: (args) => ipcRenderer.invoke('dialog:save-ino', args),
  openSketchFolderDialog: () => ipcRenderer.invoke('dialog:open-sketch-folder'),
  exportSketchFolderDialog: (files) => ipcRenderer.invoke('dialog:export-sketch-folder', files),
  sketchbook: {
    list: () => ipcRenderer.invoke('sketchbook:list'),
    open: (name) => ipcRenderer.invoke('sketchbook:open', name),
    save: (files) => ipcRenderer.invoke('sketchbook:save', files),
    choose: (reset) => ipcRenderer.invoke('sketchbook:choose', reset),
    show: () => ipcRenderer.invoke('sketchbook:show'),
  },
  rendererReady: () => ipcRenderer.send('app:renderer-ready'),

  setDirtyState: (dirty, projectName) => {
    ipcRenderer.send('app:set-dirty-state', {
      dirty: Boolean(dirty),
      projectName: typeof projectName === 'string' ? projectName : '',
    });
  },

  confirmClose: (saved) => ipcRenderer.send('app:confirm-close', saved),

  onOpenCspExternal: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('file:open-csp-external', listener);
    return () => ipcRenderer.removeListener('file:open-csp-external', listener);
  },

  onMenuAction: (callback) => {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('menu:action', listener);
    return () => ipcRenderer.removeListener('menu:action', listener);
  },

  // Arduino CLI IPC (executed strictly in main process)
  arduino: {
    getStatus: () => ipcRenderer.invoke('arduino:status'),
    listPorts: () => ipcRenderer.invoke('arduino:list-ports'),
    listBoards: () => ipcRenderer.invoke('arduino:list-boards'),
    boardDetails: (fqbn) => ipcRenderer.invoke('arduino:board-details', fqbn),
    compile: (args) => ipcRenderer.invoke('arduino:compile', args),
    debugSimulator: (args) => ipcRenderer.invoke('arduino:debug-simulator', args),
    debugCheck: (args) => ipcRenderer.invoke('arduino:debug-check', args),
    debugControl: (id, action, points) => ipcRenderer.invoke('arduino:debug-control', id, action, points),
    onDebugEvent: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('arduino:debug-event', listener);
      return () => ipcRenderer.removeListener('arduino:debug-event', listener);
    },
    exportBinaries: (args) => ipcRenderer.invoke('arduino:export', args),
    upload: (args) => ipcRenderer.invoke('arduino:upload', args),
    burnBootloader: (args) => ipcRenderer.invoke('arduino:burn-bootloader', args),
    cancelBuild: () => ipcRenderer.invoke('arduino:cancel-build'),
    startSerialMonitor: (args) => ipcRenderer.invoke('arduino:monitor-start', args),
    sendSerialMonitor: (text) => ipcRenderer.invoke('arduino:monitor-send', text),
    stopSerialMonitor: () => ipcRenderer.invoke('arduino:monitor-stop'),
    libList: () => ipcRenderer.invoke('arduino:lib-list'),
    libExamples: (fqbn) => ipcRenderer.invoke('arduino:lib-examples', fqbn),
    openLibraryExample: (fqbn, id) => ipcRenderer.invoke('arduino:open-example', fqbn, id),
    libUpdateIndex: () => ipcRenderer.invoke('arduino:lib-update-index'),
    libSearch: (query) => ipcRenderer.invoke('arduino:lib-search', query),
    libInstall: (name) => ipcRenderer.invoke('arduino:lib-install', name),
    libInstallZip: () => ipcRenderer.invoke('arduino:lib-install-zip'),
    libUninstall: (name) => ipcRenderer.invoke('arduino:lib-uninstall', name),
    coreList: () => ipcRenderer.invoke('arduino:core-list'),
    getBoardUrls: () => ipcRenderer.invoke('arduino:get-board-urls'),
    setBoardUrls: (urls) => ipcRenderer.invoke('arduino:set-board-urls', urls),
    coreUpdateIndex: () => ipcRenderer.invoke('arduino:core-update-index'),
    coreSearch: (query) => ipcRenderer.invoke('arduino:core-search', query),
    coreInstall: (id) => ipcRenderer.invoke('arduino:core-install', id),
    coreUninstall: (id) => ipcRenderer.invoke('arduino:core-uninstall', id),
    onLog: (callback) => {
      const listener = (_event, text) => callback(text);
      ipcRenderer.on('arduino:log', listener);
      return () => ipcRenderer.removeListener('arduino:log', listener);
    },
    onSerialData: (callback) => {
      const listener = (_event, text) => callback(text);
      ipcRenderer.on('arduino:serial-data', listener);
      return () => ipcRenderer.removeListener('arduino:serial-data', listener);
    },
    onSerialClosed: (callback) => {
      const listener = (_event, code) => callback(code);
      ipcRenderer.on('arduino:serial-closed', listener);
      return () => ipcRenderer.removeListener('arduino:serial-closed', listener);
    },
  },
});
