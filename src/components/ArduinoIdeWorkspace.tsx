import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SketchFile } from '../../shared/arduinoSketch.mjs';
import { boardId } from '../../shared/arduinoBoard.mjs';
import { DEFAULT_ARDUINO_SKETCH } from '../data/arduinoExamples';
import { sameLine, type SourceLine } from '../simulation/avrDebugger';
import { useCircuitStore } from '../store/useCircuitStore';
import type {
  ArduinoBoardInfo,
  ArduinoCommandResult,
  ArduinoPortInfo,
  ArduinoProgrammer,
  CompilerDiagnostic,
} from '../types/electron';
import { parseSerialLogForPlotter } from '../utils/serialPlotter';
import { emptyReadings, receiveReadings } from '../utils/boardReadings';
import { BoardLiveView } from './BoardLiveView';
import { LINE_ENDINGS, readIdePreferences } from '../utils/idePreferences';
import { useHardwareDebugger } from '../utils/useHardwareDebugger';
import { SlidersIcon } from './Icons';
import { ArduinoPreferences } from './ArduinoPreferences';
import { ArduinoBoardTools } from './ArduinoBoardTools';
import { ArduinoDebugPanel, ArduinoHardwareDebugPanel, type WatchList } from './ArduinoDebugPanel';
import { ArduinoPackageManager } from './ArduinoPackageManager';
import { ArduinoLibraryExamples } from './ArduinoLibraryExamples';
import { desktopError } from '../utils/desktopError';
import { ArduinoSketchActions } from './ArduinoSketchActions';
import { ArduinoSketchEditor, type SketchSelection } from './ArduinoSketchEditor';
import { useTutorialHint } from './tutorialHint';

const BAUD_RATES = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 250000];
const PLOTTER_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#a855f7', '#06b6d4'];
const NO_DIAGNOSTICS: CompilerDiagnostic[] = [];
const NO_BREAKPOINTS: SourceLine[] = [];

type BuildAction = 'verify' | 'sim' | 'upload' | 'export' | 'debug' | 'debug-upload';
type SidePanel = 'none' | 'libraries' | 'boards' | 'tools';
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
  const { highlight } = useTutorialHint();
  const circuit = useCircuitStore((s) => s.circuit);
  const theme = useCircuitStore((s) => s.theme);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const debug = useCircuitStore((s) => s.simulationDebug?.instanceId === instanceId ? s.simulationDebug : null);
  const simSerialLog = useCircuitStore((s) => s.serialLogs.get(instanceId) ?? '');
  const clearSimSerialLog = useCircuitStore((s) => s.clearSerialLog);

  const closeArduinoIde = useCircuitStore((s) => s.closeArduinoIde);
  const updateArduinoSketch = useCircuitStore((s) => s.updateArduinoSketch);
  const loadArduinoFirmware = useCircuitStore((s) => s.loadArduinoFirmware);
  const startSimulation = useCircuitStore((s) => s.startSimulation);
  const resetSimulation = useCircuitStore((s) => s.resetSimulation);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const instance = circuit.instances.find((i) => i.id === instanceId);
  const code = instance?.properties?.sketchCode ?? DEFAULT_ARDUINO_SKETCH.sketchCode;
  const sketchFileName = instance?.properties?.sketchFileName ?? DEFAULT_ARDUINO_SKETCH.sketchFileName;
  const boardFqbn = instance?.properties?.boardFqbn ?? DEFAULT_ARDUINO_SKETCH.boardFqbn;
  const baseBoard = boardId(boardFqbn);
  const sketchFiles = instance?.properties?.sketchFiles;
  const files = useMemo(() => [
    { name: sketchFileName, text: code }, ...(sketchFiles ?? []),
  ], [code, sketchFileName, sketchFiles]);
  const [selection, setSelection] = useState<SketchSelection>({ name: sketchFileName });
  const [sketchSession, setSketchSession] = useState(0);
  const mounted = useRef(true);

  const api = window.electronAPI?.arduino;
  const isDesktop = Boolean(api);
  const hardware = useHardwareDebugger(api, instanceId, setSelection);
  const debugging = !!debug || !!hardware.session;
  const hardwareLocation = hardware.session?.status === 'paused' ? hardware.session.frames[0]?.location : undefined;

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
  const [discoveryRevision, setDiscoveryRevision] = useState(0);

  const [busyAction, setBusyAction] = useState<BuildAction | 'manager' | null>(null);
  const [outputLog, setOutputLog] = useState<string>('');
  const [problems, setProblems] = useState<{
    files: SketchFile[];
    boardFqbn: string;
    items: CompilerDiagnostic[];
  } | null>(null);
  const diagnostics = problems?.files === files && problems.boardFqbn === boardFqbn
    ? problems.items : NO_DIAGNOSTICS;
  const bottomTab = useCircuitStore((s) => s.arduinoIdeTab);
  const setBottomTab = useCircuitStore((s) => s.setArduinoIdeTab);
  const [sidePanel, setSidePanel] = useState<SidePanel>('none');
  const [preferences, setPreferences] = useState(readIdePreferences);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [points, setPoints] = useState<{ files: SketchFile[]; items: SourceLine[] }>();
  const [watchItems, setWatchItems] = useState<WatchList['items']>([]);
  const watches = { items: watchItems, onChange: setWatchItems };
  const breakpoints = points?.files === files ? points.items : NO_BREAKPOINTS;
  const toggleBreakpoint = useCallback((point: SourceLine) => {
    const next = breakpoints.some((p) => sameLine(p, point))
      ? breakpoints.filter((p) => !sameLine(p, point)) : [...breakpoints, point];
    setPoints({ files, items: next });
    if (useCircuitStore.getState().simulationDebug) useCircuitStore.getState().setDebugBreakpoints(next);
  }, [files, breakpoints]);

  useEffect(() => useCircuitStore.subscribe((state, previous) => {
    const paused = state.simulationDebug?.paused;
    if (state.simulationDebug?.instanceId === instanceId && paused?.location && paused !== previous.simulationDebug?.paused) {
      setSelection(paused.location);
    }
  }), [instanceId]);

  // Serial monitor & plotter state
  const [serialSource, setSerialSource] = useState<SerialSource>('simulator');
  const [baudRate, setBaudRate] = useState<number>(9600);
  const [boardSerialConnected, setBoardSerialConnected] = useState<boolean>(false);
  const [changingConnection, setChangingConnection] = useState(false);
  const portInUse = boardSerialConnected || changingConnection;
  const [boardSerialLog, setBoardSerialLog] = useState<string>('');
  const [boardReadings, setBoardReadings] = useState(emptyReadings);
  const [readingSession, setReadingSession] = useState(0);
  function clearPort() {
    setBoardSerialLog('');
    setBoardReadings(emptyReadings());
    setReadingSession((n) => n + 1);
  }
  const [serialInput, setSerialInput] = useState<string>('');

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

  function refreshBoardsAndPorts() {
    setDiscoveryRevision((revision) => revision + 1);
  }

  // Starting a newer scan or switching Arduinos invalidates the previous scan.
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    void Promise.all([api.getStatus(), api.listPorts(), api.listBoards()])
      .then(([status, detectedPorts, allBoards]) => {
        if (cancelled) return;
        setCliVersion(status.version);
        setAvrInstalled(status.avrInstalled);
        setPorts(detectedPorts);
        if (allBoards.length) setBoards(allBoards);
        setSelectedPort((prev) => detectedPorts.some((p) => p.address === prev) ? prev : '');
      })
      .catch((err) => {
        if (cancelled) return;
        setOutputLog((prev) =>
          `${prev}\n[Refresh error: ${err instanceof Error ? err.message : String(err)}]\n`
        );
      });
    return () => { cancelled = true; };
  }, [api, discoveryRevision]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Opening the workspace only discovers boards/ports and subscribes to streams.
  useEffect(() => {
    if (!api) return;
    const unsubLog = api.onLog((chunk) => {
      setOutputLog((prev) => {
        const next = prev + chunk;
        return next.length > 64000 ? next.slice(next.length - 64000) : next;
      });
    });
    const unsubSerial = api.onSerialData((chunk) => {
      const received = Date.now();
      setBoardReadings((prev) => receiveReadings(prev, chunk, received));
      setBoardSerialLog((prev) => {
        const next = prev + chunk;
        return next.length > 32000 ? next.slice(next.length - 32000) : next;
      });
    });
    const unsubClosed = api.onSerialClosed((exitCode) => {
      setBoardSerialConnected(false);
      if (exitCode) setStatus({ type: 'error', text: 'Serial Monitor disconnected. Check the port and reconnect.' });
    });
    return () => {
      unsubLog();
      unsubSerial();
      unsubClosed();
      void api.cancelBuild();
      void api.stopSerialMonitor();
    };
  }, [api, setStatus]);

  function changeFiles(next: SketchFile[], selectName?: string) {
    const [main, ...others] = next;
    updateArduinoSketch(instanceId, {
      sketchFileName: main.name,
      sketchCode: main.text,
      sketchFiles: others,
    }, selectName !== undefined);
    if (selectName !== undefined) setSelection({ name: selectName });
  }

  function replaceSketch(next: SketchFile[]) {
    if (!mounted.current) return;
    setWatchItems([]);
    changeFiles(next, next[0].name);
    setSketchSession((session) => session + 1);
    setOutputLog('');
    setProblems(null);
    setStatus({ type: 'info', text: `Opened “${next[0].name}” on ${instance?.label}.` });
  }

  async function handleBuild(action: BuildAction, programmer?: ArduinoProgrammer) {
    const uploading = action === 'upload' || action === 'debug-upload';
    if (!api || busyAction || hardware.session || (uploading && !selectedPort && !programmer?.directUsb)) return;
    setBusyAction(action);
    setOutputLog('');
    setProblems(null);
    setBottomTab('output');

    // Cancel a pending upload as soon as its source or target is replaced. An
    // already-started flash is allowed to finish in the main process.
    const unsubscribe = useCircuitStore.subscribe((state, prev) => {
      if (state.arduinoIdeInstanceId !== instanceId || (state.circuit !== prev.circuit &&
          state.circuit.instances.find((i) => i.id === instanceId)?.properties !== instance?.properties)) {
        unsubscribe();
        void api.cancelBuild();
      }
    });
    try {
      const args = {
        code, sketchName: sketchFileName, sketchFiles, fqbn: boardFqbn,
        warnings: preferences.warnings, verbose: preferences.verbose,
      };
      const res = uploading
        ? await api.upload({ ...args, ...programmer, port: programmer?.directUsb ? '' : selectedPort, debug: action === 'debug-upload' })
        : action === 'export' ? await api.exportBinaries(args)
        : action === 'debug' ? await api.debugSimulator(args) : await api.compile(args);
      unsubscribe();
      // Never apply a late result to another project, board or revision of this sketch.
      const state = useCircuitStore.getState();
      if (!mounted.current || state.arduinoIdeInstanceId !== instanceId ||
          state.circuit.instances.find((i) => i.id === instanceId)?.properties !== instance?.properties) {
        if (res.hardwareDebug) void api.debugControl(res.hardwareDebug.id, 'stop');
        if (!mounted.current || state.arduinoIdeInstanceId !== instanceId) return;
        setStatus({ type: 'warning', text: `${res.summary} The sketch changed during the build. Verify again for current results.` });
        return;
      }
      const items = res.diagnostics.map((d) => {
        const source = files.find((file) => file.name.toLowerCase() === d.file.toLowerCase());
        return { ...d, file: source?.name ?? (d.file || sketchFileName) };
      });
      setProblems({ files, boardFqbn, items });
      if (!res.ok) {
        setBottomTab(items.some((d) => d.severity === 'error') ? 'problems' : 'output');
        setStatus({ type: 'error', text: res.summary });
        return;
      }

      if (action === 'debug-upload') {
        if (!res.hardwareDebug) throw new Error('No hardware debugger session returned.');
        hardware.connected(res.hardwareDebug);
        setSidePanel('tools');
        setStatus({ type: 'success', text: res.summary });
      } else if (action === 'debug') {
        if (!res.hex || !res.debug) throw new Error('Missing Uno debug image.');
        state.startArduinoDebug(instanceId, res.hex, res.debug, breakpoints);
        setSidePanel('tools');
      } else if (action === 'sim') {
        if (!res.hex) {
          setStatus({
            type: 'warning',
            text: `Compiled successfully, but no Intel HEX was produced for ${boardFqbn}. Select Arduino Uno to simulate.`,
          });
          return;
        }
        loadArduinoFirmware(instanceId, res.hex, `${sketchFileName}.hex`);
        resetSimulation();
        startSimulation();
        closeArduinoIde();
        setStatus({
          type: 'success',
          text: `Compiled "${sketchFileName}" and started simulation on ${instance?.label ?? 'Arduino'}.`,
        });
      } else {
        if (action === 'upload' && res.hex && boardFqbn === 'arduino:avr:uno') {
          loadArduinoFirmware(instanceId, res.hex, `${sketchFileName}.hex`);
        }
        setStatus({ type: 'success', text: res.summary });
      }
    } catch (err) {
      if (!mounted.current) return;
      const msg = desktopError(err);
      setOutputLog((prev) => `${prev}\nError: ${msg}\n`);
      setStatus({ type: 'error', text: msg });
    } finally {
      unsubscribe();
      setBusyAction(null);
      if (mounted.current && !avrInstalled) refreshBoardsAndPorts();
    }
  }

  async function handleToggleBoardSerial() {
    if (!api || changingConnection) return;
    setChangingConnection(true);
    try {
      if (boardSerialConnected) {
        await api.stopSerialMonitor();
      } else {
        clearPort();
        await api.startSerialMonitor({ port: selectedPort, baud: baudRate, fqbn: boardFqbn });
        setBoardSerialConnected(true);
      }
    } catch (err) {
      if (mounted.current) setStatus({ type: 'error', text: desktopError(err) });
    } finally {
      setChangingConnection(false);
    }
  }

  async function handleSendSerial() {
    if (!serialInput) return;
    const text = serialInput + LINE_ENDINGS[preferences.lineEnding];
    if (serialSource === 'simulator') {
      if (onSendSimSerial) {
        onSendSimSerial(instanceId, text);
      }
    } else {
      if (!api || !boardSerialConnected || changingConnection) return;
      try {
        const { ok } = await api.sendSerialMonitor(text);
        if (!ok) throw new Error('Serial message not sent. Reconnect and try again.');
      } catch (err) {
        if (mounted.current) setStatus({ type: 'error', text: desktopError(err) });
        return;
      }
    }
    setSerialInput((current) => current === serialInput ? '' : current);
  }

  async function runCommand(run: () => Promise<ArduinoCommandResult | null>, success: string) {
    if (busyAction) return false;
    setBusyAction('manager');
    setBottomTab('output');
    setOutputLog('');
    try {
      const result = await run();
      if (!mounted.current || !result) return false;
      if (!result.ok) throw new Error(result.output || 'Arduino command failed.');
      setStatus({ type: 'success', text: success });
      if (sidePanel === 'boards') refreshBoardsAndPorts();
      return true;
    } catch (err) {
      if (mounted.current) {
        const message = desktopError(err);
        setOutputLog((previous) => previous || message);
        setStatus({ type: 'error', text: message.split(/\r?\n/).at(-1)! });
      }
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  function toggleSidePanel(panel: SidePanel) {
    setSidePanel(sidePanel === panel ? 'none' : panel);
  }

  if (!instance) return null;

  const isLight = theme === 'light';
  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warnCount = diagnostics.filter((d) => d.severity === 'warning').length;
  const canSendSerial = serialSource === 'simulator'
    ? simulationRunning && (!!debug || !!instance.properties?.firmwareHex)
    : boardSerialConnected && !changingConnection;

  return (
    <section className="ide-workspace" aria-label="Arduino IDE Workspace">
      {/* Top IDE Toolbar */}
      <div className="ide-toolbar">
        <div className="ide-toolbar-group">
          <button
            className="btn small secondary"
            {...highlight('run')}
            onClick={closeArduinoIde}
            title="Return to 2D/3D Circuit Editor"
          >
            ← Circuit
          </button>
          <span className="ide-target-badge" title={`${instance.label} · ${sketchFileName}`}>{instance.label}</span>
        </div>

        <div className="toolbar-divider" />

        <ArduinoSketchActions files={files} onReplace={replaceSketch} onExamples={() => setExamplesOpen(true)} />

        <div className="toolbar-divider" />

        {/* Verify / Run in Simulator / Upload */}
        <div className="ide-toolbar-group">
          <button
            className="btn small secondary"
            onClick={() => void handleBuild('verify')}
            disabled={busyAction !== null || !isDesktop || !!hardware.session}
            title="Compile and check for errors (arduino-cli compile)"
          >
            {busyAction === 'verify' ? 'Verifying…' : 'Verify'}
          </button>
          <button
            className="btn small primary"
            onClick={() => void handleBuild('sim')}
            disabled={busyAction !== null || !isDesktop || debugging || boardFqbn !== 'arduino:avr:uno'}
            title={boardFqbn === 'arduino:avr:uno'
              ? 'Compile and run this sketch in the Circuit Studio simulator'
              : 'Select Arduino Uno to run in the simulator'}
          >
            {busyAction === 'sim' ? 'Building…' : 'Run in Simulator'}
          </button>
          <button
            className="btn small secondary"
            onClick={() => void handleBuild('upload')}
            disabled={busyAction !== null || !isDesktop || !selectedPort || changingConnection || debugging}
            title={
              selectedPort
                ? `Compile and upload to ${selectedPort}`
                : 'Select a serial port to upload to a physical board'
            }
          >
            {busyAction === 'upload' || busyAction === 'debug-upload' ? 'Uploading…' : 'Upload'}
          </button>
        </div>

        <div className="toolbar-divider" />

        {/* Board & Port selection */}
        <div className="ide-toolbar-group">
          <select
            className="ide-select board-select"
            aria-label="Select Arduino board"
            value={baseBoard}
            title={boardFqbn}
            disabled={!!busyAction || portInUse || debugging}
            onChange={(e) => updateArduinoSketch(instanceId, { boardFqbn: e.target.value }, true)}
          >
            {!boards.some((board) => board.fqbn === baseBoard) && <option value={baseBoard}>{baseBoard}</option>}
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
            disabled={!!busyAction || portInUse || !!hardware.session}
            onChange={(e) => { setSelectedPort(e.target.value); clearPort(); }}
          >
            <option value="">{ports.length ? 'Select port…' : 'No ports detected'}</option>
            {ports.map((p) => (
              <option key={p.address} value={p.address}>
                {p.address}
                {p.boardName ? ` (${p.boardName})` : ''}
              </option>
            ))}
          </select>

          <button
            className="btn small secondary"
            onClick={refreshBoardsAndPorts}
            disabled={!isDesktop || portInUse || !!busyAction || !!hardware.session}
            title="Refresh connected boards and serial ports"
          >
            Refresh
          </button>
          <button className={`btn small ${sidePanel === 'tools' ? 'primary' : 'secondary'}`}
            disabled={!isDesktop} aria-pressed={sidePanel === 'tools'} onClick={() => toggleSidePanel('tools')}>
            {debugging ? 'Debugger' : 'Tools'}
          </button>
        </div>

        <div className="toolbar-spacer" />

        {/* Managers */}
        <div className="ide-toolbar-group">
          <button
            className={`btn small ${sidePanel === 'libraries' ? 'primary' : 'secondary'}`}
            onClick={() => toggleSidePanel('libraries')}
            disabled={!isDesktop || debugging}
          >
            Libraries
          </button>
          <button
            className={`btn small ${sidePanel === 'boards' ? 'primary' : 'secondary'}`}
            onClick={() => toggleSidePanel('boards')}
            disabled={!isDesktop || debugging}
          >
            Boards
          </button>
          <button className="cad-icon-btn" title="Arduino IDE preferences" aria-label="Arduino IDE preferences"
            onClick={() => setPreferencesOpen(true)}><SlidersIcon /></button>
        </div>
      </div>

      {preferencesOpen && (
        <ArduinoPreferences settings={preferences} onApply={setPreferences} onClose={() => setPreferencesOpen(false)} />
      )}
      {api && examplesOpen && (
        <ArduinoLibraryExamples api={api} fqbn={boardFqbn} onOpen={replaceSketch} onClose={() => setExamplesOpen(false)} />
      )}

      {/* Main Split: Side Manager (optional) + Monaco Editor */}
      <div className="ide-main">
        {sidePanel !== 'none' && api && (
          <aside className="ide-side-panel">
            {hardware.session ? (
              <ArduinoHardwareDebugPanel session={hardware.session} breakpoints={breakpoints} watches={watches}
                onControl={(action) => void hardware.control(action, breakpoints)}
                onJump={(point) => setSelection({ ...point })} onRemove={toggleBreakpoint} />
            ) : debug ? (
              <ArduinoDebugPanel session={debug} watches={watches} onJump={(point) => setSelection({ ...point })} onRemove={toggleBreakpoint} />
            ) : sidePanel === 'tools' ? (
              <ArduinoBoardTools key={`${baseBoard}:${discoveryRevision}`} api={api} fqbn={boardFqbn} port={selectedPort}
                disabled={!!busyAction || portInUse}
                onExport={() => void handleBuild('export')}
                onDebug={() => void handleBuild('debug')}
                onHardwareDebug={(device) => void handleBuild('debug-upload', device)}
                onUpload={(device) => void handleBuild('upload', device)}
                onBurn={(device) => void runCommand(() => api.burnBootloader({
                  ...device, fqbn: boardFqbn, port: device.directUsb ? '' : selectedPort, verbose: preferences.verbose,
                }), 'Bootloader written and verified.')}
                onClose={() => setSidePanel('none')}
                onChange={(value) => updateArduinoSketch(instanceId, { boardFqbn: value }, true)} />
            ) : (
              <ArduinoPackageManager key={sidePanel} api={api} boards={sidePanel === 'boards'}
                disabled={!!busyAction || portInUse} onClose={() => setSidePanel('none')}
                onExamples={() => setExamplesOpen(true)}
                onCommand={runCommand} />
            )}
          </aside>
        )}

        <ArduinoSketchEditor
          key={sketchSession}
          files={files}
          selection={selection}
          diagnostics={diagnostics}
          isLight={isLight}
          preferences={preferences}
          onSelect={setSelection}
          onChange={changeFiles}
          breakpoints={breakpoints}
          onBreakpoint={api ? toggleBreakpoint : undefined}
          pausedAt={debug?.paused?.location ?? hardwareLocation}
        />
      </div>

      {/* Bottom Output / Problems / Serial Monitor / Serial Plotter Panel */}
      <div className="ide-bottom-panel">
        <div className="ide-bottom-tabs">
          <div className="ide-tab-buttons" role="group" aria-label="Arduino console">
            <button
              className={`ide-tab-btn ${bottomTab === 'output' ? 'active' : ''}`}
              aria-pressed={bottomTab === 'output'}
              onClick={() => setBottomTab('output')}
            >
              Output
            </button>
            <button
              className={`ide-tab-btn ${bottomTab === 'problems' ? 'active' : ''}`}
              aria-pressed={bottomTab === 'problems'}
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
              aria-pressed={bottomTab === 'serial'}
              onClick={() => setBottomTab('serial')}
            >
              Serial Monitor
            </button>
            <button
              className={`ide-tab-btn ${bottomTab === 'plotter' ? 'active' : ''}`}
              aria-pressed={bottomTab === 'plotter'}
              onClick={() => setBottomTab('plotter')}
            >
              Serial Plotter
            </button>
            <button className={`ide-tab-btn ${bottomTab === 'readings' ? 'active' : ''}`}
              aria-pressed={bottomTab === 'readings'} onClick={() => { setSerialSource('board'); setBottomTab('readings'); }}>
              Live readings
            </button>
          </div>

          <div className="ide-bottom-meta">
            {(bottomTab === 'serial' || bottomTab === 'plotter' || bottomTab === 'readings') && (
              <>
                {bottomTab === 'readings' ? <span>Board Port ({selectedPort || 'none'})</span> : <select
                  className="ide-select compact"
                  aria-label="Serial source"
                  value={serialSource}
                  onChange={(e) => setSerialSource(e.target.value as SerialSource)}
                >
                  <option value="simulator">Simulator UART · {instance.label}</option>
                  <option value="board">Board Port ({selectedPort || 'none'})</option>
                </select>}
                {serialSource === 'board' && (
                  <select
                    className="ide-select compact"
                    aria-label="Baud rate"
                    value={baudRate}
                    disabled={portInUse}
                    onChange={(e) => setBaudRate(Number(e.target.value))}
                  >
                    {BAUD_RATES.map((b) => <option key={b} value={b}>{b} baud</option>)}
                  </select>
                )}
                {serialSource === 'board' && (
                  <button
                    className={`btn tiny ${boardSerialConnected ? 'danger' : 'primary'}`}
                    onClick={() => void handleToggleBoardSerial()}
                    disabled={!isDesktop || changingConnection || (!selectedPort && !boardSerialConnected) || !!hardware.session || !!busyAction}
                  >
                    {boardSerialConnected ? changingConnection ? 'Disconnecting…' : 'Disconnect'
                      : changingConnection ? 'Connecting…' : 'Connect'}
                  </button>
                )}
                <button
                  className="btn tiny secondary"
                  onClick={() =>
                    serialSource === 'simulator'
                      ? clearSimSerialLog(instanceId)
                      : clearPort()
                  }
                >
                  Clear
                </button>
              </>
            )}
            {bottomTab === 'output' && (
              <>
                {cliVersion && <span className="ide-cli-ver" title={cliVersion}>{cliVersion.split(' Commit:')[0]}</span>}
                {avrInstalled === false && (
                  <span className="ide-cli-ver">First AVR build needs internet</span>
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
                    disabled={!files.some((file) => file.name === d.file)}
                    onClick={() => setSelection({ name: d.file, line: d.line, column: d.column })}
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
                  aria-label="Serial input"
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
                  disabled={!canSendSerial}
                />
                <button
                  className="btn tiny primary"
                  onClick={() => void handleSendSerial()}
                  disabled={!serialInput || !canSendSerial}
                >
                  Send
                </button>
              </div>
            </div>
          )}

          {bottomTab === 'plotter' && (
            <SerialPlotterChart log={activeSerialLog} isLight={isLight} />
          )}
          {bottomTab === 'readings' && <BoardLiveView key={readingSession} readings={boardReadings}
            desktop={isDesktop} port={selectedPort} connected={boardSerialConnected} />}
        </div>
      </div>
    </section>
  );
}
