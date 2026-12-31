'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isDesktop: true,

  openCspDialog: () => ipcRenderer.invoke('dialog:open-csp'),
  saveCspDialog: (args) => ipcRenderer.invoke('dialog:save-csp', args),
  openCscDialog: () => ipcRenderer.invoke('dialog:open-csc'),
  saveCscDialog: (args) => ipcRenderer.invoke('dialog:save-csc', args),
  openHexDialog: () => ipcRenderer.invoke('dialog:open-hex'),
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
});
