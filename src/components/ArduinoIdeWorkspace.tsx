import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import type * as MonacoNS from 'monaco-editor';
import {
  ARDUINO_EXAMPLES,
  BARE_MINIMUM_SKETCH,
  DEFAULT_BLINK_SKETCH,
} from '../data/arduinoExamples';
import { useCircuitStore } from '../store/useCircuitStore';
import type {
  ArduinoBoardInfo,
  ArduinoCoreInfo,
  ArduinoLibraryInfo,
  ArduinoPortInfo,
  CompilerDiagnostic,
} from '../types/electron';
import { downloadUint8Array } from '../utils/download';
import { ensureOfflineMonaco } from '../utils/monacoSetup';
import { parseSerialLogForPlotter } from '../utils/serialPlotter';

ensureOfflineMonaco();

const BAUD_RATES = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 250000];
const PLOTTER_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#a855f7', '#06b6d4'];

type BottomTab = 'output' | 'problems' | 'serial' | 'plotter';
type SidePanel = 'none' | 'libraries' | 'boards';
type SerialSource = 'simulator' | 'board';

function SerialPlotterChart({
  log,
  isLight,
}: {
  log: string;
  isLight: boolean;
}) {
  const { seriesNames, samples } = useMemo(
    () => parseSerialLogForPlotter(log, 160),
    [log]
  );

  if (samples.length === 0 || seriesNames.length === 0) {
    return (
      <div className="ide-plotter-empty">
        No numeric serial data yet. Print numbers (e.g. <code>sin:50.2,cos:49.8</code> or{' '}
        <code>42</code>) to plot in real time.
      </div>
    );
  }

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const s of samples) {
    for (const v of Object.values(s.values)) {
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
  }
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
    minVal = 0;
    maxVal = 100;
  }
  if (Math.abs(maxVal - minVal) < 0.001) {
    minVal -= 1;
    maxVal += 1;
  }
  const pad = (maxVal - minVal) * 0.08;
  const yMin = minVal - pad;
  const yMax = maxVal + pad;

  const W = 640;
  const H = 150;
  const padL = 42;
  const padR = 12;
  const padT = 10;
  const padB = 16;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xFor = (idx: number) =>
    samples.length <= 1
      ? padL + plotW / 2
      : padL + (idx / (samples.length - 1)) * plotW;
  const yFor = (val: number) => padT + (1 - (val - yMin) / (yMax - yMin)) * plotH;

  const gridStroke = isLight ? '#d4d4d8' : '#2e3238';
  const textFill = isLight ? '#52525b' : '#a1a1aa';

  return (
    <div className="ide-plotter-wrap">
      <div className="ide-plotter-legend">
        {seriesNames.map((name, idx) => {
          const latest = samples[samples.length - 1]?.values[name];
          return (
            <span key={name} className="ide-plotter-chip">
              <span
                className="ide-plotter-dot"
                style={{ background: PLOTTER_COLORS[idx % PLOTTER_COLORS.length] }}
              />
              <span>{name}</span>
              {latest !== undefined && <strong>{latest.toFixed(2)}</strong>}
            </span>
          );
        })}
      </div>
      <svg className="ide-plotter-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const y = padT + frac * plotH;
          const val = yMax - frac * (yMax - yMin);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={gridStroke} strokeWidth="0.8" />
              <text
                x={padL - 5}
                y={y + 3}
                textAnchor="end"
                fontSize="9"
                fontFamily="ui-monospace, monospace"
                fill={textFill}
              >
                {val.toFixed(1)}
              </text>
            </g>
          );
        })}
        {seriesNames.map((name, sIdx) => {
          const pts: string[] = [];
          for (let i = 0; i < samples.length; i++) {
            const val = samples[i].values[name];
            if (val === undefined) continue;
            pts.push(`${xFor(i).toFixed(1)},${yFor(val).toFixed(1)}`);
          }
          if (pts.length === 0) return null;
          return (
            <polyline
              key={name}
              points={pts.join(' ')}
              fill="none"
              stroke={PLOTTER_COLORS[sIdx % PLOTTER_COLORS.length]}
              strokeWidth="1.6"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          );
        })}
      </svg>
    </div>
  );
}

export function ArduinoIdeWorkspace({
  instanceId,
  onSendSimSerial,
}: {
  instanceId: string;
  onSendSimSerial?: (instanceId: string, text: string) => void;
}) {
  const circuit = useCircuitStore((s) => s.circuit);
  const theme = useCircuitStore((s) => s.theme);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simSerialLog = useCircuitStore((s) => s.serialLog);
  const clearSimSerialLog = useCircuitStore((s) => s.clearSerialLog);

  const closeArduinoIde = useCircuitStore((s) => s.closeArduinoIde);
  const updateArduinoSketch = useCircuitStore((s) => s.updateArduinoSketch);
  const loadArduinoFirmware = useCircuitStore((s) => s.loadArduinoFirmware);
  const startSimulation = useCircuitStore((s) => s.startSimulation);
  const resetSimulation = useCircuitStore((s) => s.resetSimulation);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const instance = circuit.instances.find((i) => i.id === instanceId);
  const code = instance?.properties?.sketchCode ?? DEFAULT_BLINK_SKETCH;
  const sketchFileName = instance?.properties?.sketchFileName ?? 'Blink.ino';
  const boardFqbn = instance?.properties?.boardFqbn ?? 'arduino:avr:uno';

  const api = window.electronAPI?.arduino;
  const isDesktop = Boolean(api);

  const [boards, setBoards] = useState<ArduinoBoardInfo[]>([
    { name: 'Arduino Uno', fqbn: 'arduino:avr:uno' },
    { name: 'Arduino Nano', fqbn: 'arduino:avr:nano' },
    { name: 'Arduino Mega or Mega 2560', fqbn: 'arduino:avr:mega' },
    { name: 'Arduino Leonardo', fqbn: 'arduino:avr:leonardo' },
  ]);
  const [ports, setPorts] = useState<ArduinoPortInfo[]>([]);
  const [selectedPort, setSelectedPort] = useState<string>('');
  const [cliVersion, setCliVersion] = useState<string>('');
  const [avrInstalled, setAvrInstalled] = useState<boolean | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [outputLog, setOutputLog] = useState<string>('');
  const [diagnostics, setDiagnostics] = useState<CompilerDiagnostic[]>([]);
  const [bottomTab, setBottomTab] = useState<BottomTab>('output');
  const [sidePanel, setSidePanel] = useState<SidePanel>('none');

  // Serial monitor & plotter state
  const [serialSource, setSerialSource] = useState<SerialSource>('simulator');
  const [baudRate, setBaudRate] = useState<number>(9600);
  const [boardSerialConnected, setBoardSerialConnected] = useState<boolean>(false);
  const [boardSerialLog, setBoardSerialLog] = useState<string>('');
  const [serialInput, setSerialInput] = useState<string>('');

  // Library Manager state
  const [libQuery, setLibQuery] = useState<string>('');
  const [libResults, setLibResults] = useState<ArduinoLibraryInfo[]>([]);
  const [libBusy, setLibBusy] = useState<boolean>(false);
  const [libError, setLibError] = useState<string>('');

  // Boards Manager state
  const [coreQuery, setCoreQuery] = useState<string>('');
  const [coreResults, setCoreResults] = useState<ArduinoCoreInfo[]>([]);
  const [coreBusy, setCoreBusy] = useState<boolean>(false);
  const [coreError, setCoreError] = useState<string>('');

  const editorRef = useRef<MonacoNS.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoNS | null>(null);
  const inoInputRef = useRef<HTMLInputElement | null>(null);
  const outputPreRef = useRef<HTMLPreElement | null>(null);
  const serialPreRef = useRef<HTMLPreElement | null>(null);

  const activeSerialLog = serialSource === 'simulator' ? simSerialLog : boardSerialLog;

  // Auto-scroll output & serial panes
  useEffect(() => {
    if (outputPreRef.current) {
      outputPreRef.current.scrollTop = outputPreRef.current.scrollHeight;
    }
  }, [outputLog, bottomTab]);

  useEffect(() => {
    if (serialPreRef.current) {
      serialPreRef.current.scrollTop = serialPreRef.current.scrollHeight;
    }
  }, [activeSerialLog, bottomTab]);

  const refreshBoardsAndPorts = useCallback(async () => {
    if (!api) return;
    try {
      const [status, detectedPorts, allBoards] = await Promise.all([
        api.getStatus(),
        api.listPorts(),
        api.listBoards(),
      ]);
      setCliVersion(status.version);
      setAvrInstalled(status.avrInstalled);
      setPorts(detectedPorts);
      if (allBoards.length > 0) {
        setBoards(allBoards);
      }
      setSelectedPort((prev) => {
        if (prev && detectedPorts.some((p) => p.address === prev)) return prev;
        const unoPort = detectedPorts.find((p) => p.fqbn.includes('uno'));
        return unoPort?.address ?? detectedPorts[0]?.address ?? '';
      });
    } catch (err) {
      setOutputLog((prev) =>
        `${prev}\n[Refresh error: ${err instanceof Error ? err.message : String(err)}]\n`
      );
    }
  }, [api]);

  // Load boards/ports & subscribe to CLI streams when workspace opens (never auto-compiles!)
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    void Promise.all([api.getStatus(), api.listPorts(), api.listBoards()])
      .then(([status, detectedPorts, allBoards]) => {
        if (cancelled) return;
        setCliVersion(status.version);
        setAvrInstalled(status.avrInstalled);
        setPorts(detectedPorts);
        if (allBoards.length > 0) {
          setBoards(allBoards);
        }
        setSelectedPort((prev) => {
          if (prev && detectedPorts.some((p) => p.address === prev)) return prev;
          const unoPort = detectedPorts.find((p) => p.fqbn.includes('uno'));
          return unoPort?.address ?? detectedPorts[0]?.address ?? '';
        });
      })
      .catch(() => {
        // ignore initial probe errors
      });
    const unsubLog = api.onLog((chunk) => {
      setOutputLog((prev) => {
        const next = prev + chunk;
        return next.length > 64000 ? next.slice(next.length - 64000) : next;
      });
    });
    const unsubSerial = api.onSerialData((chunk) => {
      setBoardSerialLog((prev) => {
        const next = prev + chunk;
        return next.length > 32000 ? next.slice(next.length - 32000) : next;
      });
    });
    const unsubClosed = api.onSerialClosed(() => {
      setBoardSerialConnected(false);
    });
    return () => {
      cancelled = true;
      unsubLog();
      unsubSerial();
      unsubClosed();
      void api.stopSerialMonitor();
    };
  }, [api]);

  // Sync compiler diagnostics to Monaco editor squiggly markers
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const model = editor.getModel();
    if (!model) return;

    const markers: MonacoNS.editor.IMarkerData[] = diagnostics.map((d) => ({
      startLineNumber: d.line,
      startColumn: d.column,
      endLineNumber: d.line,
      endColumn: Math.max(d.column + 1, model.getLineMaxColumn(Math.min(d.line, model.getLineCount()))),
      message: d.message,
      severity:
        d.severity === 'error'
          ? monaco.MarkerSeverity.Error
          : d.severity === 'warning'
            ? monaco.MarkerSeverity.Warning
            : monaco.MarkerSeverity.Info,
    }));
    monaco.editor.setModelMarkers(model, 'arduino-cli', markers);
  }, [diagnostics]);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
  };

  function jumpToLine(line: number, column = 1) {
    const editor = editorRef.current;
    if (!editor) return;
    editor.revealLineInCenter(line);
    editor.setPosition({ lineNumber: line, column });
    editor.focus();
  }

  function handleNewSketch() {
    updateArduinoSketch(instanceId, {
      sketchCode: BARE_MINIMUM_SKETCH,
      sketchFileName: 'Sketch.ino',
    });
    setDiagnostics([]);
    setStatus({ type: 'info', text: 'Created new empty sketch.' });
  }

  function handleLoadExample(exampleId: string) {
    const ex = ARDUINO_EXAMPLES.find((e) => e.id === exampleId);
    if (!ex) return;
    updateArduinoSketch(instanceId, {
      sketchCode: ex.code,
      sketchFileName: ex.fileName,
    });
    setDiagnostics([]);
    setStatus({ type: 'info', text: `Loaded example "${ex.name}".` });
  }

  async function handleOpenIno() {
    if (window.electronAPI?.openInoDialog) {
      try {
        const file = await window.electronAPI.openInoDialog();
        if (!file) return;
        updateArduinoSketch(instanceId, {
          sketchCode: file.text,
          sketchFileName: file.name,
        });
        setDiagnostics([]);
        setStatus({ type: 'success', text: `Opened "${file.name}".` });
      } catch (err) {
        setStatus({
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }
    inoInputRef.current?.click();
  }

  async function handleInoFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    updateArduinoSketch(instanceId, {
      sketchCode: text,
      sketchFileName: file.name,
    });
    setDiagnostics([]);
    setStatus({ type: 'success', text: `Opened "${file.name}".` });
  }

  async function handleSaveIno() {
    if (window.electronAPI?.saveInoDialog) {
      try {
        const saved = await window.electronAPI.saveInoDialog({
          suggestedName: sketchFileName,
          text: code,
        });
        if (!saved) return;
        updateArduinoSketch(instanceId, { sketchFileName: saved.name });
        setStatus({ type: 'success', text: `Saved "${saved.name}".` });
      } catch (err) {
        setStatus({
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }
    const bytes = new TextEncoder().encode(code);
    downloadUint8Array(bytes, sketchFileName);
    setStatus({ type: 'success', text: `Downloaded "${sketchFileName}".` });
  }

  async function handleVerify(runInSimulatorAfter = false) {
    if (!api) {
      setStatus({
        type: 'warning',
        text: 'Arduino CLI compilation is available in the Circuit Studio desktop app.',
      });
      return;
    }
    setBusyAction(runInSimulatorAfter ? 'sim' : 'verify');
    setOutputLog('');
    setDiagnostics([]);
    setBottomTab('output');

    try {
      const res = await api.compile({
        code,
        sketchName: sketchFileName,
        fqbn: boardFqbn,
      });
      setDiagnostics(res.diagnostics);
      if (!res.ok) {
        setBottomTab(res.diagnostics.length > 0 ? 'problems' : 'output');
        setStatus({ type: 'error', text: res.summary });
        return;
      }

      setAvrInstalled(true);
      if (runInSimulatorAfter) {
        if (!res.hex) {
          setStatus({
            type: 'warning',
            text: `Compiled successfully, but no Intel HEX was produced for ${boardFqbn}. Select Arduino Uno to simulate.`,
          });
          return;
        }
        const hexName = `${sketchFileName.replace(/\.ino$/i, '')}.ino.hex`;
        loadArduinoFirmware(instanceId, res.hex, hexName);
        resetSimulation();
        startSimulation();
        closeArduinoIde();
        setStatus({
          type: 'success',
          text: `Compiled "${sketchFileName}" and started simulation on ${instance?.label ?? 'Arduino'}.`,
        });
      } else {
        setStatus({ type: 'success', text: res.summary });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setOutputLog((prev) => `${prev}\nError: ${msg}\n`);
      setStatus({ type: 'error', text: msg });
    } finally {
      setBusyAction(null);
      void refreshBoardsAndPorts();
    }
  }

  async function handleUpload() {
    if (!api) {
      setStatus({
        type: 'warning',
        text: 'Uploading to a real board requires the Circuit Studio desktop app.',
      });
      return;
    }
    if (!selectedPort) {
      setStatus({
        type: 'warning',
        text: 'Select a serial port before uploading. Click Refresh if you just plugged in a board.',
      });
      return;
    }
    setBusyAction('upload');
    setOutputLog('');
    setDiagnostics([]);
    setBottomTab('output');
    setBoardSerialConnected(false);

    try {
      const res = await api.upload({
        code,
        sketchName: sketchFileName,
        fqbn: boardFqbn,
        port: selectedPort,
      });
      setDiagnostics(res.diagnostics);
      if (!res.ok) {
        setBottomTab(res.diagnostics.length > 0 ? 'problems' : 'output');
        setStatus({ type: 'error', text: res.summary });
      } else {
        if (res.hex) {
          const hexName = `${sketchFileName.replace(/\.ino$/i, '')}.ino.hex`;
          loadArduinoFirmware(instanceId, res.hex, hexName);
        }
        setStatus({ type: 'success', text: res.summary });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setOutputLog((prev) => `${prev}\nUpload error: ${msg}\n`);
      setStatus({ type: 'error', text: msg });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleBoardSerial() {
    if (!api) return;
    if (boardSerialConnected) {
      await api.stopSerialMonitor();
      setBoardSerialConnected(false);
      return;
    }
    if (!selectedPort) {
      setStatus({ type: 'warning', text: 'Select a serial port first.' });
      return;
    }
    try {
      await api.startSerialMonitor({
        port: selectedPort,
        baud: baudRate,
        fqbn: boardFqbn,
      });
      setBoardSerialConnected(true);
      setSerialSource('board');
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function handleSendSerial() {
    const text = serialInput;
    if (!text.trim()) return;
    if (serialSource === 'simulator') {
      if (onSendSimSerial) {
        onSendSimSerial(instanceId, `${text}\n`);
      }
    } else if (api && boardSerialConnected) {
      await api.sendSerialMonitor(`${text}\n`);
    }
    setSerialInput('');
  }

  // Library Manager handlers
  async function loadLibraries(query: string) {
    if (!api) return;
    setLibBusy(true);
    setLibError('');
    try {
      if (!query.trim()) {
        const installed = await api.libList();
        setLibResults(installed);
      } else {
        const res = await api.libSearch(query);
        setLibResults(res.libraries);
        if (res.error) setLibError(res.error);
      }
    } catch (err) {
      setLibError(err instanceof Error ? err.message : String(err));
    } finally {
      setLibBusy(false);
    }
  }

  async function handleLibAction(lib: ArduinoLibraryInfo) {
    if (!api) return;
    setLibBusy(true);
    setBottomTab('output');
    try {
      const res = lib.installed
        ? await api.libUninstall(lib.name)
        : await api.libInstall(lib.name);
      setStatus({
        type: res.ok ? 'success' : 'error',
        text: res.ok
          ? `${lib.installed ? 'Removed' : 'Installed'} library "${lib.name}".`
          : `Failed to ${lib.installed ? 'remove' : 'install'} "${lib.name}".`,
      });
      await loadLibraries(libQuery);
    } finally {
      setLibBusy(false);
    }
  }

  // Boards Manager handlers
  async function loadCores(query: string) {
    if (!api) return;
    setCoreBusy(true);
    setCoreError('');
    try {
      if (!query.trim()) {
        const installed = await api.coreList();
        setCoreResults(
          installed.map((c) => ({
            id: c.id,
            name: c.name || c.id,
            installedVersion: c.installed,
            latestVersion: c.latest,
            installed: Boolean(c.installed),
          }))
        );
      } else {
        const res = await api.coreSearch(query);
        setCoreResults(res.cores);
        if (res.error) setCoreError(res.error);
      }
    } catch (err) {
      setCoreError(err instanceof Error ? err.message : String(err));
    } finally {
      setCoreBusy(false);
    }
  }

  async function handleCoreAction(core: ArduinoCoreInfo) {
    if (!api) return;
    setCoreBusy(true);
    setBottomTab('output');
    try {
      const res = core.installed
        ? await api.coreUninstall(core.id)
        : await api.coreInstall(core.id);
      setStatus({
        type: res.ok ? 'success' : 'error',
        text: res.ok
          ? `${core.installed ? 'Removed' : 'Installed'} board package "${core.id}".`
          : `Failed to ${core.installed ? 'remove' : 'install'} "${core.id}".`,
      });
      await Promise.all([loadCores(coreQuery), refreshBoardsAndPorts()]);
    } finally {
      setCoreBusy(false);
    }
  }

  function toggleSidePanel(panel: SidePanel) {
    const next = sidePanel === panel ? 'none' : panel;
    setSidePanel(next);
    if (next === 'libraries') void loadLibraries(libQuery);
    if (next === 'boards') void loadCores(coreQuery);
  }

  if (!instance) return null;

  const isLight = theme === 'light';
  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warnCount = diagnostics.filter((d) => d.severity === 'warning').length;

  return (
    <section className="ide-workspace" aria-label="Arduino IDE Workspace">
      {/* Top IDE Toolbar */}
      <div className="ide-toolbar">
        <div className="ide-toolbar-group">
          <button
            className="btn small secondary"
            onClick={closeArduinoIde}
            title="Return to 2D/3D Circuit Editor"
          >
            ← Circuit
          </button>
          <span className="ide-target-badge">
            {instance.label} · {sketchFileName}
          </span>
        </div>

        <div className="toolbar-divider" />

        {/* Sketch file & examples */}
        <div className="ide-toolbar-group">
          <button className="btn small secondary" onClick={handleNewSketch} title="New empty sketch">
            New
          </button>
          <button className="btn small secondary" onClick={() => void handleOpenIno()} title="Open .ino file">
            Open .ino
          </button>
          <button className="btn small secondary" onClick={() => void handleSaveIno()} title="Save .ino file to disk">
            Save .ino
          </button>
          <input
            ref={inoInputRef}
            type="file"
            accept=".ino,.cpp,.c,.h,text/plain"
            style={{ display: 'none' }}
            onChange={handleInoFileInput}
          />
          <select
            className="ide-select"
            aria-label="Load Arduino example"
            value=""
            onChange={(e) => {
              if (e.target.value) handleLoadExample(e.target.value);
            }}
          >
            <option value="">Examples…</option>
            {ARDUINO_EXAMPLES.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.name}
              </option>
            ))}
          </select>
        </div>

        <div className="toolbar-divider" />

        {/* Verify / Run in Simulator / Upload */}
        <div className="ide-toolbar-group">
          <button
            className="btn small secondary"
            onClick={() => void handleVerify(false)}
            disabled={busyAction !== null || !isDesktop}
            title="Compile and check for errors (arduino-cli compile)"
          >
            {busyAction === 'verify' ? 'Verifying…' : 'Verify'}
          </button>
          <button
            className="btn small primary"
            onClick={() => void handleVerify(true)}
            disabled={busyAction !== null || !isDesktop}
            title="Compile to .hex, load onto this Arduino, and run the Circuit Studio simulator"
          >
            {busyAction === 'sim' ? 'Building…' : 'Run in Simulator'}
          </button>
          <button
            className="btn small secondary"
            onClick={() => void handleUpload()}
            disabled={busyAction !== null || !isDesktop || !selectedPort}
            title={
              selectedPort
                ? `Compile and upload to ${selectedPort}`
                : 'Select a serial port to upload to a physical board'
            }
          >
            {busyAction === 'upload' ? 'Uploading…' : 'Upload'}
          </button>
        </div>

        <div className="toolbar-divider" />

        {/* Board & Port selection */}
        <div className="ide-toolbar-group">
          <select
            className="ide-select board-select"
            aria-label="Select Arduino board"
            value={boardFqbn}
            onChange={(e) => updateArduinoSketch(instanceId, { boardFqbn: e.target.value })}
          >
            {boards.map((b) => (
              <option key={b.fqbn} value={b.fqbn}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            className="ide-select port-select"
            aria-label="Select serial port"
            value={selectedPort}
            onChange={(e) => setSelectedPort(e.target.value)}
          >
            {ports.length === 0 ? (
              <option value="">No ports detected</option>
            ) : (
              ports.map((p) => (
                <option key={p.address} value={p.address}>
                  {p.address}
                  {p.boardName ? ` (${p.boardName})` : ''}
                </option>
              ))
            )}
          </select>

          <button
            className="btn small secondary"
            onClick={() => void refreshBoardsAndPorts()}
            disabled={!isDesktop}
            title="Refresh connected boards and serial ports"
          >
            Refresh
          </button>
        </div>

        <div className="toolbar-spacer" />

        {/* Managers */}
        <div className="ide-toolbar-group">
          <button
            className={`btn small ${sidePanel === 'libraries' ? 'primary' : 'secondary'}`}
            onClick={() => toggleSidePanel('libraries')}
            disabled={!isDesktop}
          >
            Libraries
          </button>
          <button
            className={`btn small ${sidePanel === 'boards' ? 'primary' : 'secondary'}`}
            onClick={() => toggleSidePanel('boards')}
            disabled={!isDesktop}
          >
            Boards
          </button>
        </div>
      </div>

      {/* Main Split: Side Manager (optional) + Monaco Editor */}
      <div className="ide-main">
        {sidePanel !== 'none' && (
          <aside className="ide-side-panel">
            {sidePanel === 'libraries' ? (
              <>
                <div className="ide-side-header">
                  <span>Library Manager</span>
                  <button className="icon-btn" onClick={() => setSidePanel('none')}>
                    ×
                  </button>
                </div>
                <form
                  className="ide-side-search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadLibraries(libQuery);
                  }}
                >
                  <input
                    value={libQuery}
                    onChange={(e) => setLibQuery(e.target.value)}
                    placeholder="Search libraries (blank = installed)"
                  />
                  <button className="btn tiny primary" type="submit" disabled={libBusy}>
                    Go
                  </button>
                </form>
                <div className="ide-side-list">
                  {libError && <div className="ide-side-error">{libError}</div>}
                  {libBusy && <div className="muted">Loading libraries…</div>}
                  {!libBusy && libResults.length === 0 && !libError && (
                    <div className="muted">
                      {libQuery.trim()
                        ? 'No matching libraries found.'
                        : 'No libraries installed yet. Search above to install.'}
                    </div>
                  )}
                  {libResults.map((lib) => (
                    <div key={lib.name} className="ide-pkg-item">
                      <div className="ide-pkg-head">
                        <strong>{lib.name}</strong>
                        <span className="ide-pkg-ver">
                          {lib.installedVersion || lib.version}
                        </span>
                      </div>
                      {lib.sentence && <div className="ide-pkg-desc">{lib.sentence}</div>}
                      <div className="ide-pkg-foot">
                        <span className="muted">{lib.author}</span>
                        <button
                          className={`btn tiny ${lib.installed ? 'danger' : 'primary'}`}
                          disabled={libBusy}
                          onClick={() => void handleLibAction(lib)}
                        >
                          {lib.installed ? 'Remove' : 'Install'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="ide-side-header">
                  <span>Boards Manager</span>
                  <button className="icon-btn" onClick={() => setSidePanel('none')}>
                    ×
                  </button>
                </div>
                <form
                  className="ide-side-search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadCores(coreQuery);
                  }}
                >
                  <input
                    value={coreQuery}
                    onChange={(e) => setCoreQuery(e.target.value)}
                    placeholder="Search cores (e.g. avr, esp32)"
                  />
                  <button className="btn tiny primary" type="submit" disabled={coreBusy}>
                    Go
                  </button>
                </form>
                <div className="ide-side-list">
                  {coreError && <div className="ide-side-error">{coreError}</div>}
                  {coreBusy && <div className="muted">Loading board packages…</div>}
                  {!coreBusy && coreResults.length === 0 && !coreError && (
                    <div className="muted">
                      No cores installed yet. Search &ldquo;arduino:avr&rdquo; or click Verify to install automatically.
                    </div>
                  )}
                  {coreResults.map((core) => (
                    <div key={core.id} className="ide-pkg-item">
                      <div className="ide-pkg-head">
                        <strong>{core.name}</strong>
                        <span className="ide-pkg-ver">
                          {core.installedVersion || core.latestVersion}
                        </span>
                      </div>
                      <div className="ide-pkg-desc">{core.id}</div>
                      <div className="ide-pkg-foot">
                        <span className="muted">
                          {core.installed ? 'Installed' : 'Not installed'}
                        </span>
                        <button
                          className={`btn tiny ${core.installed ? 'danger' : 'primary'}`}
                          disabled={coreBusy}
                          onClick={() => void handleCoreAction(core)}
                        >
                          {core.installed ? 'Remove' : 'Install'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </aside>
        )}

        {/* Monaco Code Editor */}
        <div className="ide-editor-host">
          <Editor
            height="100%"
            language="cpp"
            theme={isLight ? 'vs' : 'vs-dark'}
            value={code}
            onChange={(val) =>
              updateArduinoSketch(instanceId, { sketchCode: val ?? '' })
            }
            onMount={handleEditorMount}
            options={{
              minimap: { enabled: false },
              fontSize: 13,
              lineNumbers: 'on',
              tabSize: 2,
              automaticLayout: true,
              scrollBeyondLastLine: false,
              wordWrap: 'off',
              renderWhitespace: 'selection',
            }}
          />
        </div>
      </div>

      {/* Bottom Output / Problems / Serial Monitor / Serial Plotter Panel */}
      <div className="ide-bottom-panel">
        <div className="ide-bottom-tabs">
          <div className="ide-tab-buttons">
            <button
              className={`ide-tab-btn ${bottomTab === 'output' ? 'active' : ''}`}
              onClick={() => setBottomTab('output')}
            >
              Output
            </button>
            <button
              className={`ide-tab-btn ${bottomTab === 'problems' ? 'active' : ''}`}
              onClick={() => setBottomTab('problems')}
            >
              Problems
              {(errorCount > 0 || warnCount > 0) && (
                <span className={`ide-tab-count ${errorCount > 0 ? 'err' : 'warn'}`}>
                  {errorCount + warnCount}
                </span>
              )}
            </button>
            <button
              className={`ide-tab-btn ${bottomTab === 'serial' ? 'active' : ''}`}
              onClick={() => setBottomTab('serial')}
            >
              Serial Monitor
            </button>
            <button
              className={`ide-tab-btn ${bottomTab === 'plotter' ? 'active' : ''}`}
              onClick={() => setBottomTab('plotter')}
            >
              Serial Plotter
            </button>
          </div>

          <div className="ide-bottom-meta">
            {(bottomTab === 'serial' || bottomTab === 'plotter') && (
              <>
                <select
                  className="ide-select compact"
                  aria-label="Serial source"
                  value={serialSource}
                  onChange={(e) => setSerialSource(e.target.value as SerialSource)}
                >
                  <option value="simulator">Simulator UART</option>
                  <option value="board">Board Port ({selectedPort || 'none'})</option>
                </select>
                <select
                  className="ide-select compact"
                  aria-label="Baud rate"
                  value={baudRate}
                  onChange={(e) => setBaudRate(Number(e.target.value))}
                >
                  {BAUD_RATES.map((b) => (
                    <option key={b} value={b}>
                      {b} baud
                    </option>
                  ))}
                </select>
                {serialSource === 'board' && (
                  <button
                    className={`btn tiny ${boardSerialConnected ? 'danger' : 'primary'}`}
                    onClick={() => void handleToggleBoardSerial()}
                    disabled={!isDesktop || !selectedPort}
                  >
                    {boardSerialConnected ? 'Disconnect' : 'Connect'}
                  </button>
                )}
                <button
                  className="btn tiny secondary"
                  onClick={() =>
                    serialSource === 'simulator'
                      ? clearSimSerialLog()
                      : setBoardSerialLog('')
                  }
                >
                  Clear
                </button>
              </>
            )}
            {bottomTab === 'output' && (
              <>
                {cliVersion && <span className="ide-cli-ver">{cliVersion.split('\n')[0]}</span>}
                {avrInstalled === false && (
                  <span className="ide-cli-ver">arduino:avr installs on first Verify</span>
                )}
                <button
                  className="btn tiny secondary"
                  onClick={() => setOutputLog('')}
                  disabled={!outputLog}
                >
                  Clear
                </button>
              </>
            )}
          </div>
        </div>

        <div className="ide-bottom-body">
          {bottomTab === 'output' && (
            <pre ref={outputPreRef} className="ide-console">
              {outputLog ||
                (isDesktop
                  ? 'Ready. Click Verify to compile, Run in Simulator to test in Circuit Studio, or Upload to flash a connected board.'
                  : 'Open Circuit Studio in the desktop app to compile and upload with bundled arduino-cli.')}
            </pre>
          )}

          {bottomTab === 'problems' && (
            <div className="ide-problems-list">
              {diagnostics.length === 0 ? (
                <div className="muted">No compiler errors or warnings.</div>
              ) : (
                diagnostics.map((d, idx) => (
                  <button
                    key={`${d.line}-${d.column}-${idx}`}
                    type="button"
                    className={`ide-problem-row ${d.severity}`}
                    onClick={() => jumpToLine(d.line, d.column)}
                  >
                    <span className="ide-problem-sev">{d.severity.toUpperCase()}</span>
                    <span className="ide-problem-loc">
                      {d.file || sketchFileName}:{d.line}:{d.column}
                    </span>
                    <span className="ide-problem-msg">{d.message}</span>
                  </button>
                ))
              )}
            </div>
          )}

          {bottomTab === 'serial' && (
            <div className="ide-serial-wrap">
              <pre ref={serialPreRef} className="ide-console">
                {activeSerialLog ||
                  (serialSource === 'simulator'
                    ? simulationRunning
                      ? 'Waiting for simulated Serial output…'
                      : 'Click "Run in Simulator" to stream Serial output from the simulated Uno.'
                    : boardSerialConnected
                      ? `Connected to ${selectedPort} at ${baudRate} baud…`
                      : 'Select a board port and click Connect to monitor serial output.')}
              </pre>
              <div className="serial-input-row">
                <input
                  value={serialInput}
                  onChange={(e) => setSerialInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSendSerial();
                  }}
                  placeholder={
                    serialSource === 'simulator'
                      ? 'Send line to simulated Arduino Serial RX…'
                      : 'Send line to physical Arduino Serial RX…'
                  }
                  disabled={
                    serialSource === 'simulator'
                      ? !simulationRunning
                      : !boardSerialConnected
                  }
                />
                <button
                  className="btn tiny primary"
                  onClick={() => void handleSendSerial()}
                  disabled={
                    !serialInput.trim() ||
                    (serialSource === 'simulator'
                      ? !simulationRunning
                      : !boardSerialConnected)
                  }
                >
                  Send
                </button>
              </div>
            </div>
          )}

          {bottomTab === 'plotter' && (
            <SerialPlotterChart log={activeSerialLog} isLight={isLight} />
          )}
        </div>
      </div>
    </section>
  );
}
