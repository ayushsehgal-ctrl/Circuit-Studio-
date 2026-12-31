import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

const exePath = path.resolve(process.cwd(), 'release', 'win-unpacked', 'Circuit Studio.exe');
const port = 9235;

async function waitForTarget(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Timed out waiting for Electron CDP target');
}

function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          ws.close();
        },
      });
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
    ws.addEventListener('error', reject);
  });
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.text || 'Evaluation failed');
  }
  return res.result?.value;
}

// 1. Run Electron desktop app on starter circuit & test UI interactions
const proc1 = spawn(exePath, [`--remote-debugging-port=${port}`], {
  stdio: 'ignore',
});

try {
  const target = await waitForTarget();
  const cdp = await createCdpClient(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  for (let i = 0; i < 40; i++) {
    const ready = await evalJs(cdp, `Boolean(document.querySelector('svg path'))`);
    if (ready) break;
    await new Promise((r) => setTimeout(r, 200));
  }

  // Click the first wire in 2D SVG to inspect it (uses onPointerDown)
  await evalJs(
    cdp,
    `(() => {
      const wires = Array.from(document.querySelectorAll('svg g.wire-2d'));
      if (!wires.length) throw new Error('No wire elements found');
      wires[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      return true;
    })()`
  );
  await new Promise((r) => setTimeout(r, 150));

  const wireInspectorText = await evalJs(
    cdp,
    `document.querySelector('.wire-endpoints-label')?.textContent?.trim() || ''`
  );

  // Trigger duplicate wire (U1 D13 -> R1 Lead 1 already exists as wire-1; try reversed direction R1 Lead 1 -> U1 D13)
  await evalJs(
    cdp,
    `(() => {
      const pinGroups = Array.from(document.querySelectorAll('svg g[style*="crosshair"]'));
      // U1 has 18 pins (0..17), R1 has 2 pins (18, 19); wire-1 connects U1 d13 (0) -> R1 p1 (18)
      pinGroups[18].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      pinGroups[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      return true;
    })()`
  );
  await new Promise((r) => setTimeout(r, 150));
  const duplicateWireStatus = await evalJs(
    cdp,
    `({
      cls: document.querySelector('.status-bar')?.className || '',
      text: document.querySelector('.status-bar span')?.textContent?.trim() || ''
    })`
  );

  // Trigger self-wire click on first pin circle
  await evalJs(
    cdp,
    `(() => {
      const pinGroups = Array.from(document.querySelectorAll('svg g[style*="crosshair"]'));
      if (pinGroups.length < 2) throw new Error('Not enough pin groups found');
      pinGroups[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      pinGroups[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      return true;
    })()`
  );
  await new Promise((r) => setTimeout(r, 150));
  const selfWireStatus = await evalJs(
    cdp,
    `({
      cls: document.querySelector('.status-bar')?.className || '',
      text: document.querySelector('.status-bar span')?.textContent?.trim() || ''
    })`
  );

  // Trigger Arduino 1-wire limit by clicking U1 D13 (first pin of U1) then R2 p1
  await evalJs(
    cdp,
    `(() => {
      const pinGroups = Array.from(document.querySelectorAll('svg g[style*="crosshair"]'));
      // pinGroups[0] is U1 D13 (already wired to R1 p1), pinGroups[20] is R1/D1/R2
      pinGroups[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      pinGroups[pinGroups.length - 1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      return true;
    })()`
  );
  await new Promise((r) => setTimeout(r, 150));
  const arduinoLimitStatus = await evalJs(
    cdp,
    `({
      cls: document.querySelector('.status-bar')?.className || '',
      text: document.querySelector('.status-bar span')?.textContent?.trim() || ''
    })`
  );

  // Verify Blink simulation still works with daisy-chained GND
  await evalJs(cdp, `document.querySelector('.sim-cta')?.click(); true`);
  let blinkLit = false;
  let serialOut = '';
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const snap = await evalJs(
      cdp,
      `({
        serial: document.querySelector('.serial-output')?.textContent?.trim() || '',
        texts: Array.from(document.querySelectorAll('svg text')).map(t => t.textContent?.trim()).filter(Boolean)
      })`
    );
    serialOut = snap.serial;
    if (snap.texts.some((t) => t.startsWith('ON ('))) blinkLit = true;
    if (blinkLit && serialOut.includes('Circuit Studio Ready')) break;
  }

  cdp.close();
  console.log(
    JSON.stringify(
      {
        wireInspectorText,
        duplicateWireStatus,
        selfWireStatus,
        arduinoLimitStatus,
        blinkLit,
        serialOut,
      },
      null,
      2
    )
  );

  if (!wireInspectorText.includes('→') || wireInspectorText.includes('inst-')) {
    throw new Error(`Unexpected wire inspector text: ${wireInspectorText}`);
  }
  if (!duplicateWireStatus.cls.includes('warning') || !duplicateWireStatus.text.includes('already exists')) {
    throw new Error(`Unexpected duplicate wire status: ${JSON.stringify(duplicateWireStatus)}`);
  }
  if (!selfWireStatus.cls.includes('warning') || !selfWireStatus.text.includes('itself')) {
    throw new Error(`Unexpected self-wire status: ${JSON.stringify(selfWireStatus)}`);
  }
  if (!arduinoLimitStatus.cls.includes('warning') || !arduinoLimitStatus.text.includes('1 wire max')) {
    throw new Error(`Unexpected Arduino limit status: ${JSON.stringify(arduinoLimitStatus)}`);
  }
  if (!blinkLit || !serialOut.includes('Circuit Studio Ready')) {
    throw new Error('Starter demo simulation failed after GND daisy-chain update');
  }
} finally {
  proc1.kill();
}

// 2. Open an older over-limit .csp project via CLI arg and verify warning + wires preserved
const now = new Date().toISOString();
const zip = new JSZip();
zip.file(
  'manifest.json',
  JSON.stringify({
    format: 'circuit-studio-project',
    schemaVersion: '1.0.0',
    name: 'Legacy Over-Limit Check',
    createdAt: now,
    updatedAt: now,
    appVersion: '1.0.0',
    componentIds: [],
    assetFiles: [],
  })
);
zip.file(
  'circuit.json',
  JSON.stringify({
    instances: [
      {
        id: 'inst-uno-old',
        componentId: 'builtin-arduino-uno',
        label: 'U1',
        position: { x: -40, y: 0, z: 0 },
        rotationDeg: 0,
      },
      {
        id: 'inst-led-1',
        componentId: 'builtin-led',
        label: 'D1',
        position: { x: 25, y: -15, z: 0 },
        rotationDeg: 0,
      },
      {
        id: 'inst-led-2',
        componentId: 'builtin-led',
        label: 'D2',
        position: { x: 25, y: 15, z: 0 },
        rotationDeg: 0,
      },
    ],
    wires: [
      {
        id: 'old-w1',
        from: { instanceId: 'inst-led-1', pinId: 'cathode' },
        to: { instanceId: 'inst-uno-old', pinId: 'gnd1' },
        color: '#64748b',
      },
      {
        id: 'old-w2',
        from: { instanceId: 'inst-led-2', pinId: 'cathode' },
        to: { instanceId: 'inst-uno-old', pinId: 'gnd1' },
        color: '#64748b',
      },
    ],
  })
);

const tmpCsp = path.join(os.tmpdir(), 'circuit-studio-legacy-overlimit.csp');
fs.writeFileSync(tmpCsp, await zip.generateAsync({ type: 'uint8array' }));

const port2 = 9236;
const proc2 = spawn(exePath, [`--remote-debugging-port=${port2}`, tmpCsp], {
  stdio: 'ignore',
});

try {
  const start2 = Date.now();
  let target = null;
  while (Date.now() - start2 < 20000) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port2}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) {
        target = page;
        break;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!target) throw new Error('Timed out waiting for second Electron CDP target');
  const cdp = await createCdpClient(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  let legacyStatus = { cls: '', text: '' };
  let wireCount = 0;
  let lastSnap = null;
  for (let i = 0; i < 40; i++) {
    const snap = await evalJs(
      cdp,
      `({
        name: document.querySelector('.project-name-input')?.value || '',
        cls: document.querySelector('.status-bar')?.className || '',
        text: document.querySelector('.status-bar span')?.textContent?.trim() || '',
        wires: document.querySelectorAll('svg g.wire-2d').length
      })`
    );
    lastSnap = snap;
    if (snap.name === 'Legacy Over-Limit Check') {
      legacyStatus = { cls: snap.cls, text: snap.text };
      wireCount = snap.wires;
      break;
    }
    await new Promise((r) => setTime