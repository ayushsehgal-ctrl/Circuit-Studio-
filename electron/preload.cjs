'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isDesktop: true,

  openCspDialog: () => ipcRenderer.invoke('dialog:open-csp'),
  saveCspDialog: (args) => ipcRenderer.invoke('dialog:save-csp', args),
  openCscDialog: () => ipcRenderer.invoke('dialog:open-csc'),
  saveCscDialog: (args) => ipcRenderer.invoke('dialog:save-csc', args),
  openHexDialog: () => ipcRenderer.invoke('dialog:open-hex'),
  openInoDialog: () => ipcRenderer.invoke('dialog:open-ino'),
  saveInoDialog: (args) => ipcRenderer.invoke('dialog:save-ino', args),
  consumePendingCsp: () => ipcRenderer.invoke('file:consume-pending-csp'),

  setDirtyState: (dirty, projectName) => {
    ipcRenderer.send('app:set-dirty-state', {
      dirty: Boolean(dirty),
      projectName: typeof projectName === 'string' ? projectName : '',
    });
  },

  confirmClose: () => {
    ipcRenderer.send('app:confirm-close');
  },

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
    compile: (args) => ipcRenderer.invoke('arduino:compile', args),
    upload: (args) => ipcRenderer.invoke('arduino:upload', args),
    startSerialMonitor: (args) => ipcRenderer.invoke('arduino:monitor-start', args),
    sendSerialMonitor: (text) => ipcRenderer.invoke('arduino:monitor-send', text),
    stopSerialMonitor: () => ipcRenderer.invoke('arduino:monitor-stop'),
    libList: () => ipcRenderer.invoke('arduino:lib-list'),
    libSearch: (query) => ipcRenderer.invoke('arduino:lib-search', query),
    libInstall: (name) => ipcRenderer.invoke('arduino:lib-install', name),
    libUninstall: (name) => ipcRenderer.invoke('arduino:lib-uninstall', name),
    coreList: () => ipcRenderer.invoke('arduino:core-list'),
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
