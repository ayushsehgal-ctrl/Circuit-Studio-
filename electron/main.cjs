'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  protocol,
  shell,
} = require('electron');
const { createArduinoCliService } = require('./arduinoCli.cjs');
const { createRouter } = require('./freerouting.cjs');
const { createSketchbook } = require('./sketchbook.cjs');
const { readSketchSource, readSketchFolder, writeSketchFolder } = require('./sketchFiles.cjs');
const { sketchFilesError, sketchTextError } = require('../shared/arduinoSketch.mjs');

const APP_SCHEME = 'app';
const APP_HOST = 'circuit-studio';
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || '';
const isMac = process.platform === 'darwin';

// Register custom scheme BEFORE app.whenReady() so ES module workers,
// IndexedDB, and 3D model loading work identically offline without file:// CORS issues.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.hex': 'text/plain; charset=utf-8',
};

let mainWindow = null;
let desktopReady = false;
let rendererReady = false;
let pendingRequest = null;
let hasUnsavedChanges = false;
let currentProjectTitle = 'Circuit Studio';
let allowForceClose = false;
let closePending = false;
let quitRequested = false;
let arduinoCli = null;
const pcbRouter = createRouter();

function extractCspPathFromArgv(argv) {
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg || arg.startsWith('-')) continue;
    if (arg.toLowerCase().endsWith('.csp')) {
      const resolved = path.resolve(arg);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    }
  }
  return null;
}

function readCspFilePayload(filePath) {
  const bytes = fs.readFileSync(filePath);
  return {
    filePath,
    name: path.basename(filePath),
    data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
  };
}

function updateWindowTitle() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (isMac) mainWindow.setDocumentEdited(hasUnsavedChanges);
  const dirtyMark = hasUnsavedChanges && !isMac ? ' *' : '';
  mainWindow.setTitle(`${currentProjectTitle}${dirtyMark} — Circuit Studio`);
}

// Finder can open a document before app.ready, or while the app has no
// windows. Wait for the new renderer to hydrate and subscribe before sending.
function showWorkspace(request) {
  if (request) pendingRequest = request;
  if (!desktopReady) return;
  if (!mainWindow) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
  if (!rendererReady || !pendingRequest) return;
  const { filePath, action } = pendingRequest;
  pendingRequest = null;
  if (action) return mainWindow.webContents.send('menu:action', action);
  try {
    mainWindow.webContents.send('file:open-csp-external', readCspFilePayload(filePath));
  } catch (err) {
    dialog.showErrorBox(
      'Unable to Open Project',
      `Failed to read "${filePath}":\n${err instanceof Error ? err.message : String(err)}`
    );
  }
}

// Reuse the same workspace for Finder, Explorer and command-line launches.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  const filePath = extractCspPathFromArgv(process.argv);
  if (filePath) pendingRequest = { filePath };

  app.on('second-instance', (_event, commandLine) => {
    const cspPath = extractCspPathFromArgv(commandLine);
    showWorkspace(cspPath ? { filePath: cspPath } : undefined);
  });

  // macOS file-open support (harmless on Windows)
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (filePath.toLowerCase().endsWith('.csp')) {
      showWorkspace({ filePath });
    }
  });
}

function registerAppProtocol() {
  const distDir = path.resolve(__dirname, '..', 'dist');

  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const reqUrl = new URL(request.url);
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === '/' || relPath === '') {
        relPath = '/index.html';
      }

      // Prevent directory traversal outside dist/
      const fullPath = path.resolve(distDir, '.' + relPath);
      if (!fullPath.startsWith(distDir + path.sep) && fullPath !== distDir) {
        return new Response('Forbidden', { status: 403 });
      }

      const targetPath =
        fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()
          ? fullPath
          : path.join(distDir, 'index.html');

      const data = await fs.promises.readFile(targetPath);
      const ext = path.extname(targetPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'no-cache',
        },
      });
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  });
}

function buildAppMenu() {
  const sendAction = (action) => showWorkspace({ action });

  // File and CAD bindings live in the renderer so a user's overrides take
  // effect immediately. Keep native text editing, zoom and window shortcuts.
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'New Project',
          ...(isMac && !mainWindow ? { accelerator: 'Command+N' } : {}),
          click: () => sendAction('new'),
        },
        {
          label: 'Open Project (.csp)…',
          ...(isMac && !mainWindow ? { accelerator: 'Command+O' } : {}),
          click: () => sendAction('open'),
        },
        { type: 'separator' },
        {
          label: 'Save Project',
          click: () => sendAction('save'),
        },
        {
          label: 'Save Project As…',
          click: () => sendAction('save-as'),
        },
        { label: 'Version History…', click: () => sendAction('versions') },
        { label: 'Bill of Materials…', click: () => sendAction('bom') },
        { label: 'Export Drawing…', click: () => sendAction('export-drawing') },
        { type: 'separator' },
        { role: isMac ? 'close' : 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        ...(isMac ? [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }] : []),
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Command Palette…', click: () => sendAction('palette') },
        { label: 'Keyboard Shortcuts…', click: () => sendAction('shortcuts') },
        { label: 'New Component…', click: () => sendAction('component-editor') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'PCB Layout', click: () => sendAction('pcb') },
        { type: 'separator' },
        ...(DEV_SERVER_URL ? [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }] : []),
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    ...(isMac ? [{ role: 'windowMenu' }] : []),
    {
      role: 'help', label: 'Help',
      submenu: [{ label: 'Guided Tutorials and Example Projects…', click: () => sendAction('tutorials') }],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function finishClose(confirmed) {
  if (!closePending || !mainWindow) return;
  closePending = false;
  if (!confirmed) {
    quitRequested = false;
    return;
  }
  allowForceClose = true;
  if (quitRequested) app.quit();
  else mainWindow.close();
}

function createMainWindow() {
  const iconPath = path.resolve(__dirname, '..', 'build', 'icon.ico');
  const win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#070b14',
    show: false,
    title: 'Circuit Studio',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  mainWindow = win;
  hasUnsavedChanges = allowForceClose = closePending = quitRequested = rendererReady = false;
  currentProjectTitle = 'Circuit Studio';
  buildAppMenu();

  win.once('ready-to-show', () => {
    updateWindowTitle();
    win.show();
  });

  // Security: disallow popups and external navigations
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    const allowedPrefix = DEV_SERVER_URL
      ? DEV_SERVER_URL
      : `${APP_SCHEME}://${APP_HOST}`;
    if (!url.startsWith(allowedPrefix)) {
      event.preventDefault();
    }
  });

  // Warn before closing with unsaved changes
  win.on('close', (event) => {
    if (allowForceClose || (!hasUnsavedChanges && !closePending)) return;
    event.preventDefault();
    if (closePending) return;
    closePending = true;

    dialog
      .showMessageBox(win, {
        type: 'warning',
        buttons: ['Save', "Don't Save", 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
        title: 'Unsaved Changes',
        message: `Save changes to "${currentProjectTitle}" before closing?`,
        detail: 'Your unsaved circuit edits will be lost if you close without saving.',
      })
      .then(({ response }) => {
        if (win !== mainWindow) return;
        if (response === 0) {
          win.webContents.send('menu:action', 'save-and-close');
        } else finishClose(response === 1);
      })
      .catch(() => {
        if (win === mainWindow) finishClose(false);
      });
  });

  win.on('closed', () => {
    mainWindow = null;
    if (isMac && !quitRequested) buildAppMenu();
  });

  win.webContents.on('did-start-loading', () => { rendererReady = false; });
  win.webContents.on('render-process-gone', stopSessions);

  if (DEV_SERVER_URL) {
    void win.loadURL(DEV_SERVER_URL);
  } else {
    void win.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
  }
}

function registerIpcHandlers() {
  ipcMain.handle('component:datasheet', (_, value) => {
    if (typeof value !== 'string' || value.length > 2048) throw new Error('Invalid datasheet link.');
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS datasheet link.');
    return shell.openExternal(url.href);
  });

  ipcMain.handle('pcb:available', () => pcbRouter.available());
  ipcMain.handle('pcb:route', (_, args) => pcbRouter.route(args));
  ipcMain.handle('pcb:cancel', () => pcbRouter.cancel());
  ipcMain.handle('pcb:open', async (_, type) => {
    if (type !== 'kicad_pcb' && type !== 'ses') throw new Error('Unsupported board file.');
    const name = type === 'ses' ? 'Specctra session' : 'KiCad PCB';
    const res = await dialog.showOpenDialog(mainWindow, {
      title: `Import ${name}`, properties: ['openFile'], filters: [{ name, extensions: [type] }],
    });
    const filePath = res.filePaths[0];
    if (res.canceled || !filePath) return null;
    if (path.extname(filePath).toLowerCase() !== `.${type}`) throw new Error(`Choose a .${type} file.`);
    if ((await fs.promises.stat(filePath)).size > 16 * 1024 * 1024) throw new Error('Board file exceeds 16 MB.');
    return { filePath, name: path.basename(filePath), text: await fs.promises.readFile(filePath, 'utf8') };
  });
  async function saveExport({ suggestedName, data }, kind, extensions) {
    const file = path.basename(suggestedName);
    const ext = path.extname(file).slice(1).toLowerCase();
    if (!extensions.includes(ext) || !(data instanceof Uint8Array)) {
      throw new Error(`Unsupported ${kind} export.`);
    }
    const res = await dialog.showSaveDialog(mainWindow, {
      title: `Export ${kind}`, defaultPath: file, filters: [{ name: `${kind} ${ext.toUpperCase()}`, extensions: [ext] }],
    });
    if (res.canceled || !res.filePath) return null;
    const filePath = res.filePath.toLowerCase().endsWith(`.${ext}`) ? res.filePath : `${res.filePath}.${ext}`;
    await fs.promises.writeFile(filePath, data);
    return { filePath, name: path.basename(filePath) };
  }
  ipcMain.handle('pcb:save', (_, args) => saveExport(args, 'PCB', ['dsn', 'zip', 'glb', 'stl', 'drl']));
  ipcMain.handle('project:export', (_, args) => saveExport(args, 'project file', ['csv', 'svg', 'png', 'pdf']));

  ipcMain.handle('dialog:open-csp', async () => {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const res = await dialog.showOpenDialog(parent, {
      title: 'Open Circuit Studio Project',
      properties: ['openFile'],
      filters: [
        { name: 'Circuit Studio Project (*.csp)', extensions: ['csp'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return readCspFilePayload(res.filePaths[0]);
  });

  ipcMain.handle('dialog:save-csp', async (_event, args) => {
    const { filePath, suggestedName, data, forceDialog } = args || {};
    if (!(data instanceof Uint8Array)) {
      throw new Error('Invalid project payload.');
    }

    let targetPath = !forceDialog && typeof filePath === 'string' && filePath.length > 0 ? filePath : null;

    if (!targetPath) {
      const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const defaultName =
        typeof suggestedName === 'string' && suggestedName.trim().length > 0
          ? suggestedName.trim().endsWith('.csp')
            ? suggestedName.trim()
            : `${suggestedName.trim()}.csp`
          : 'circuit.csp';

      const res = await dialog.showSaveDialog(parent, {
        title: forceDialog ? 'Save Circuit Studio Project As' : 'Save Circuit Studio Project',
        defaultPath: defaultName,
        filters: [{ name: 'Circuit Studio Project (*.csp)', extensions: ['csp'] }],
      });
      if (res.canceled || !res.filePath) return null;
      targetPath = res.filePath.toLowerCase().endsWith('.csp')
        ? res.filePath
        : `${res.filePath}.csp`;
    }

    await fs.promises.writeFile(targetPath, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    return {
      filePath: targetPath,
      name: path.basename(targetPath),
    };
  });

  ipcMain.handle('dialog:open-csc', async () => {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const res = await dialog.showOpenDialog(parent, {
      title: 'Import Circuit Studio Component',
      properties: ['openFile'],
      filters: [
        { name: 'Circuit Studio Component (*.csc)', extensions: ['csc'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    const bytes = await fs.promises.readFile(filePath);
    return {
      filePath,
      name: path.basename(filePath),
      data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    };
  });

  ipcMain.handle('dialog:save-csc', async (_event, args) => {
    const { suggestedName, data } = args || {};
    if (!(data instanceof Uint8Array)) {
      throw new Error('Invalid component payload.');
    }
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const defaultName =
      typeof suggestedName === 'string' && suggestedName.trim().length > 0
        ? suggestedName.trim().endsWith('.csc')
          ? suggestedName.trim()
          : `${suggestedName.trim()}.csc`
        : 'component.csc';

    const res = await dialog.showSaveDialog(parent, {
      title: 'Export Circuit Studio Component',
      defaultPath: defaultName,
      filters: [{ name: 'Circuit Studio Component (*.csc)', extensions: ['csc'] }],
    });
    if (res.canceled || !res.filePath) return null;
    const targetPath = res.filePath.toLowerCase().endsWith('.csc')
      ? res.filePath
      : `${res.filePath}.csc`;

    await fs.promises.writeFile(targetPath, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    return {
      filePath: targetPath,
      name: path.basename(targetPath),
    };
  });

  ipcMain.handle('dialog:open-hex', async () => {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const res = await dialog.showOpenDialog(parent, {
      title: 'Load Arduino Firmware (.hex)',
      properties: ['openFile'],
      filters: [
        { name: 'Intel HEX Firmware (*.hex)', extensions: ['hex'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    const text = await fs.promises.readFile(filePath, 'utf8');
    return {
      filePath,
      name: path.basename(filePath),
      text,
    };
  });

  ipcMain.handle('dialog:open-ino', async () => {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const res = await dialog.showOpenDialog(parent, {
      title: 'Open Arduino Sketch (.ino)',
      properties: ['openFile'],
      filters: [{ name: 'Arduino Sketch (*.ino)', extensions: ['ino'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    if (!/\.ino$/i.test(filePath)) throw new Error('Select an .ino sketch.');
    const text = await readSketchSource(filePath);
    return {
      filePath,
      name: path.basename(filePath),
      text,
    };
  });

  ipcMain.handle('dialog:save-ino', async (_event, args) => {
    const { suggestedName, text } = args || {};
    const name = typeof suggestedName === 'string' ? path.basename(suggestedName.trim()) : '';
    const error = sketchTextError(name, text);
    if (error) throw new Error(error);
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const defaultName = /\.ino$/i.test(name) ? name : `${name || 'Sketch'}.ino`;

    const res = await dialog.showSaveDialog(parent, {
      title: 'Save Arduino Sketch (.ino)',
      defaultPath: defaultName,
      filters: [{ name: 'Arduino Sketch (*.ino)', extensions: ['ino'] }],
    });
    if (res.canceled || !res.filePath) return null;
    const targetPath = res.filePath.toLowerCase().endsWith('.ino')
      ? res.filePath
      : `${res.filePath}.ino`;
    await fs.promises.writeFile(targetPath, text, 'utf8');
    return {
      filePath: targetPath,
      name: path.basename(targetPath),
    };
  });

  ipcMain.handle('dialog:open-sketch-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Open Arduino sketch folder',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return readSketchFolder(res.filePaths[0]);
  });

  ipcMain.handle('dialog:export-sketch-folder', async (_event, files) => {
    const error = sketchFilesError(files);
    if (error) throw new Error(error);
    const name = files[0].name.slice(0, -4);
    const res = await dialog.showOpenDialog(mainWindow, {
      title: `Choose where to create the “${name}” sketch folder`,
      buttonLabel: 'Export here',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const filePath = await writeSketchFolder(res.filePaths[0], files);
    return { filePath, name };
  });

  const sketchbook = createSketchbook(app.getPath('userData'));
  ipcMain.handle('sketchbook:list', () => sketchbook.list());
  ipcMain.handle('sketchbook:open', (_event, name) => sketchbook.open(name));
  ipcMain.handle('sketchbook:save', (_event, files) => sketchbook.save(files));
  ipcMain.handle('sketchbook:choose', async (_event, reset) => {
    if (reset === true) {
      await sketchbook.select(null);
    } else {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose sketchbook folder',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (res.canceled || !res.filePaths[0]) return null;
      await sketchbook.select(res.filePaths[0]);
    }
    return sketchbook.list();
  });
  ipcMain.handle('sketchbook:show', async () => {
    const dir = await sketchbook.directory();
    if (!(await fs.promises.stat(dir)).isDirectory()) throw new Error('Sketchbook folder unavailable.');
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
  });

  // ==================== Arduino CLI (Main Process Only) ====================
  const sendIdeLog = (text) => {
    if (mainWindow && !mainWindow.isDestroyed() && text) {
      mainWindow.webContents.send('arduino:log', String(text));
    }
  };

  ipcMain.handle('arduino:status', async () => arduinoCli.getStatus());
  ipcMain.handle('arduino:list-ports', async () => arduinoCli.listPorts());
  ipcMain.handle('arduino:list-boards', async () => arduinoCli.listBoards());
  ipcMain.handle('arduino:board-details', (_event, fqbn) => arduinoCli.boardDetails(fqbn));
  ipcMain.handle('arduino:compile', async (_event, args) =>
    arduinoCli.compileSketch(args || {}, sendIdeLog)
  );
  ipcMain.handle('arduino:debug-simulator', (_event, args) => arduinoCli.debugSimulator(args || {}, sendIdeLog));
  ipcMain.handle('arduino:debug-check', (_event, args) => arduinoCli.debugCheck(args || {}));
  ipcMain.handle('arduino:debug-control', (_event, id, action, points) => arduinoCli.debugControl(id, action, points));
  ipcMain.handle('arduino:export', (_event, args) =>
    arduinoCli.exportSketch(args || {}, sendIdeLog, async () => {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Export compiled binaries to a new build folder',
        buttonLabel: 'Export binaries',
        properties: ['openDirectory', 'createDirectory'],
      });
      return res.canceled ? null : res.filePaths[0];
    })
  );
  ipcMain.handle('arduino:upload', ({ sender }, args) =>
    arduinoCli.uploadSketch(args || {}, sendIdeLog, (event) => {
      if (!sender.isDestroyed()) sender.send('arduino:debug-event', event);
    })
  );
  ipcMain.handle('arduino:burn-bootloader', (_event, args) => arduinoCli.burnBootloader(args || {}, sendIdeLog));
  ipcMain.handle('arduino:cancel-build', () => arduinoCli.cancelBuild());

  ipcMain.handle('arduino:monitor-start', async (_event, args) =>
    arduinoCli.startSerialMonitor(args || {}, {
      onData: (chunk) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('arduino:serial-data', chunk);
        }
      },
      onClosed: (code) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('arduino:serial-closed', code);
        }
      },
    })
  );
  ipcMain.handle('arduino:monitor-send', async (_event, text) =>
    arduinoCli.sendSerialMonitor(text)
  );
  ipcMain.handle('arduino:monitor-stop', async () => arduinoCli.stopSerialMonitor());

  ipcMain.handle('arduino:lib-list', async () => arduinoCli.libList());
  ipcMain.handle('arduino:lib-examples', (_event, fqbn) => arduinoCli.libExamples(fqbn));
  ipcMain.handle('arduino:open-example', (_event, fqbn, id) => arduinoCli.openLibraryExample(fqbn, id));
  ipcMain.handle('arduino:lib-update-index', () => arduinoCli.libUpdateIndex(sendIdeLog));
  ipcMain.handle('arduino:lib-search', async (_event, query) =>
    arduinoCli.libSearch(query)
  );
  ipcMain.handle('arduino:lib-install', async (_event, name) =>
    arduinoCli.libInstall(name, sendIdeLog)
  );
  ipcMain.handle('arduino:lib-install-zip', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Install Arduino library from ZIP',
      filters: [{ name: 'Arduino library ZIP', extensions: ['zip'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return arduinoCli.libInstallZip(res.filePaths[0], sendIdeLog);
  });
  ipcMain.handle('arduino:lib-uninstall', async (_event, name) =>
    arduinoCli.libUninstall(name, sendIdeLog)
  );

  ipcMain.handle('arduino:core-list', async () => arduinoCli.listInstalledCores());
  ipcMain.handle('arduino:get-board-urls', () => arduinoCli.getBoardUrls());
  ipcMain.handle('arduino:set-board-urls', (_event, urls) => arduinoCli.setBoardUrls(urls));
  ipcMain.handle('arduino:core-update-index', () => arduinoCli.coreUpdateIndex(sendIdeLog));
  ipcMain.handle('arduino:core-search', async (_event, query) =>
    arduinoCli.coreSearch(query)
  );
  ipcMain.handle('arduino:core-install', async (_event, id) =>
    arduinoCli.coreInstall(id, sendIdeLog)
  );
  ipcMain.handle('arduino:core-uninstall', async (_event, id) =>
    arduinoCli.coreUninstall(id, sendIdeLog)
  );

  ipcMain.on('app:renderer-ready', ({ sender }) => {
    if (sender !== mainWindow?.webContents) return;
    rendererReady = true;
    if (pendingRequest) showWorkspace();
  });

  ipcMain.on('app:set-dirty-state', ({ sender }, payload) => {
    if (sender !== mainWindow?.webContents) return;
    hasUnsavedChanges = Boolean(payload?.dirty);
    if (typeof payload?.projectName === 'string' && payload.projectName.trim()) {
      currentProjectTitle = payload.projectName.trim();
    }
    updateWindowTitle();
  });

  ipcMain.on('app:confirm-close', ({ sender }, saved) => {
    if (sender === mainWindow?.webContents) finishClose(saved === true);
  });
}

function stopSessions() {
  pcbRouter.cancel();
  arduinoCli?.cancelBuild();
  arduinoCli?.stopDebugger();
  arduinoCli?.stopSerialMonitor();
}

if (gotLock) {
  app.whenReady().then(() => {
    arduinoCli = createArduinoCliService(app);
    if (!DEV_SERVER_URL) {
      registerAppProtocol();
    }
    registerIpcHandlers();
    desktopReady = true;
    showWorkspace();

    app.on('activate', () => showWorkspace());
  });

  app.on('before-quit', () => { quitRequested = true; });
  app.on('will-quit', stopSessions);

  app.on('window-all-closed', () => {
    stopSessions();
    if (!isMac) {
      app.quit();
    }
  });
}
