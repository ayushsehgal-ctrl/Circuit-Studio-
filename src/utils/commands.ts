import type { CircuitStudioState } from '../store/useCircuitStore';
import { saveProjectCsp } from './projectFiles';
import { selectionUnits, type Arrangement } from './selection';
import { isArduinoComponent } from './wiringRules';

export type PartPanel = { mode: 'edit' | 'datasheet'; partId?: string };
export type CommandOverlay = 'palette' | 'shortcuts' | 'import-csc' | 'import-model' | 'bom' | 'export-drawing' | 'versions' | 'tutorials' | PartPanel;
interface CommandUI {
  show: (panel: CommandOverlay) => void;
  openProject: () => void;
}

type Group = 'Workspace' | 'Project' | 'Edit' | 'Layout' | 'View' | 'Simulation';

function command(
  group: Group, name: string,
  run: (state: CircuitStudioState, ui: CommandUI) => void,
  keys: string[] = [],
  enabled: (state: CircuitStudioState) => boolean = () => true,
) {
  const schematicOnly = group === 'Layout' || (group === 'Edit' && name !== 'Undo' && name !== 'Redo');
  return { group, name, run, keys, enabled: (s: CircuitStudioState) =>
    !(schematicOnly && s.viewMode === 'pcb' && !s.arduinoIdeInstanceId) && enabled(s) };
}

const selected = (s: CircuitStudioState) => !!(s.selectedInstanceId || s.selectedWireId);
const parts = (s: CircuitStudioState) => !!s.selectedInstanceId;
const units = (s: CircuitStudioState) => selectionUnits(s.circuit.instances, s.selectedInstanceIds);
const active = (s: CircuitStudioState) => s.simulationRunning || s.simulationPaused;
const selectedPart = (s: CircuitStudioState) => s.circuit.instances.find((i) => i.id === s.selectedInstanceId)?.componentId;

function board(s: CircuitStudioState) {
  const boards = s.circuit.instances.filter((p) => isArduinoComponent(s.library[p.componentId]));
  return boards.find((p) => p.id === s.selectedInstanceId) ?? boards[0];
}

function arrange(mode: Arrangement, name: string) {
  const minimum = mode.startsWith('distribute') ? 3 : 2;
  return command('Layout', name, (s) => s.arrangeSelection(mode), [], (s) => units(s).length >= minimum);
}

// IDs are stable preference keys. Actions always operate on the current circuit,
// including when a menu stays open across a project change.
export const commands = {
  palette: command('Workspace', 'Command palette', (_, ui) => ui.show('palette'), ['Ctrl+K']),
  shortcuts: command('Workspace', 'Edit keyboard shortcuts', (_, ui) => ui.show('shortcuts'), ['Ctrl+,']),
  breadboard: command('View', 'Show breadboard', (s) => s.setDrawingMode('breadboard')),
  schematic: command('View', 'Show schematic', (s) => s.setDrawingMode('schematic')),
  pcb: command('View', 'PCB layout and design rules', (s) => s.setViewMode('pcb')),
  fit: command('View', 'Fit circuit to view', (s) => s.triggerFitView(), ['F'], (s) => !s.arduinoIdeInstanceId),
  nets: command('Workspace', 'Net labels and buses', (s) => s.setInspectorTab('nets')),
  checks: command('Workspace', 'Electrical rule check (ERC)', (s) => s.setInspectorTab('checks')),
  blocks: command('Workspace', 'Reusable blocks · Save or place', (s) => s.setLibraryTab('blocks')),
  parts: command('Workspace', 'Browse parts', (s) => s.setLibraryTab('parts')),
  'component-editor': command('Workspace', 'Component editor · New component', (_, ui) => ui.show({ mode: 'edit' })),
  'edit-component': command('Workspace', 'Edit selected component', (s, ui) => ui.show({ mode: 'edit', partId: selectedPart(s) }), [],
    (s) => !!s.library[selectedPart(s) ?? '']),
  datasheet: command('Workspace', 'Datasheet and pinout · Selected part', (s, ui) => ui.show({ mode: 'datasheet', partId: selectedPart(s) }), [],
    (s) => !!s.library[selectedPart(s) ?? '']),
  ide: command('Workspace', 'Open Arduino IDE', (s) => {
    const target = board(s);
    if (target) s.openArduinoIde(target.id);
  }, [], (s) => !!board(s)),

  undo: command('Edit', 'Undo', (s) => s.undo(), ['Ctrl+Z'], (s) => !!s.past.length),
  redo: command('Edit', 'Redo', (s) => s.redo(), ['Ctrl+Shift+Z', 'Ctrl+Y'], (s) => !!s.future.length),
  selectAll: command('Edit', 'Select all', (s) => s.selectAll(), ['Ctrl+A'], (s) => !!s.circuit.instances.length),
  copy: command('Edit', 'Copy selection', (s) => s.copySelection(), ['Ctrl+C'], selected),
  cut: command('Edit', 'Cut selection', (s) => { if (s.copySelection()) s.deleteSelection(); }, ['Ctrl+X'], selected),
  paste: command('Edit', 'Paste selection', (s) => s.pasteSelection(), ['Ctrl+V'], (s) => !!s.clipboard),
  duplicate: command('Edit', 'Duplicate selection', (s) => { if (s.copySelection()) s.pasteSelection(); }, ['Ctrl+D'], selected),
  delete: command('Edit', 'Delete selection', (s) => s.deleteSelection(), ['Delete', 'Backspace'], selected),
  rotate: command('Edit', 'Rotate clockwise 90°', (s) => s.rotateSelection(90), ['R'], parts),
  rotateBack: command('Edit', 'Rotate counterclockwise 90°', (s) => s.rotateSelection(-90), ['Shift+R'], parts),
  cancelWire: command('Edit', 'Cancel pending wire or probe', (s) => s.cancelPendingWire(), ['Escape'], (s) => !!(s.pendingWireStart || s.pickingProbe)),
  group: command('Layout', 'Group selection', (s) => s.groupSelection(), ['Ctrl+G'], (s) => units(s).length > 1),
  ungroup: command('Layout', 'Ungroup selection', (s) => s.groupSelection(true), ['Ctrl+Shift+G'],
    (s) => units(s).some((u) => u[0].groupId)),
  left: arrange('left', 'Align left'),
  'center-x': arrange('center-x', 'Align centers horizontally'),
  right: arrange('right', 'Align right'),
  top: arrange('top', 'Align top'),
  'center-y': arrange('center-y', 'Align middle vertically'),
  bottom: arrange('bottom', 'Align bottom'),
  'distribute-x': arrange('distribute-x', 'Distribute horizontally'),
  'distribute-y': arrange('distribute-y', 'Distribute vertically'),

  new: command('Project', 'New project', (s) => s.newProject(), ['Ctrl+N']),
  open: command('Project', 'Open project (.csp)', (_, ui) => ui.openProject(), ['Ctrl+O']),
  save: command('Project', 'Save project', () => void saveProjectCsp(), ['Ctrl+S']),
  'save-as': command('Project', 'Save project as…', () => void saveProjectCsp({ saveAs: true }), ['Ctrl+Shift+S']),
  starter: command('Project', 'Load starter circuit', (s) => s.loadStarterDemo()),
  tutorials: command('Project', 'Guided tutorials and example projects', (_, ui) => ui.show('tutorials'), ['F1']),
  bom: command('Project', 'Bill of materials (BOM) · Prices and CSV', (_, ui) => ui.show('bom')),
  'export-drawing': command('Project', 'Export drawing · PDF, PNG or SVG', (_, ui) => ui.show('export-drawing')),
  versions: command('Project', 'Version history · Compare and restore checkpoints', (_, ui) => ui.show('versions')),
  'import-csc': command('Project', 'Import component (.csc)', (_, ui) => ui.show('import-csc')),
  'import-model': command('Project', 'Import 3D model', (_, ui) => ui.show('import-model')),

  run: command('Simulation', 'Run, pause or resume simulation', (s) => {
    if (s.simulationRunning) s.pauseSimulation();
    else s.startSimulation();
  }, ['F6']),
  stop: command('Simulation', 'Stop simulation', (s) => s.stopSimulation(), ['Shift+F6'], active),
  reset: command('Simulation', 'Reset simulation', (s) => s.resetSimulation(), [], active),
  meter: command('Simulation', 'Multimeter probes', (s) => s.setInstrument('meter'), [], (s) => !s.arduinoIdeInstanceId),
  scope: command('Simulation', 'Oscilloscope', (s) => s.setInstrument('scope'), [], (s) => !s.arduinoIdeInstanceId),
  logic: command('Simulation', 'Logic analyser', (s) => s.setInstrument('logic'), [], (s) => !s.arduinoIdeInstanceId),
  serial: command('View', 'Toggle Serial Monitor', (s) => s.toggleSerial()),
  split: command('View', 'Split 2D and 3D', (s) => s.setViewMode('split')),
  '2d': command('View', '2D drawing only', (s) => s.setViewMode('2d')),
  '3d': command('View', '3D viewport only', (s) => s.setViewMode('3d')),
  library: command('View', 'Toggle Library panel', (s) => s.toggleLibrary()),
  inspector: command('View', 'Toggle Properties panel', (s) => s.toggleInspector()),
  theme: command('View', 'Toggle light or dark theme', (s) => s.toggleTheme()),
};

export type CommandId = keyof typeof commands;
export const commandIds = Object.keys(commands) as CommandId[];

export function executeCommand(id: CommandId, state: CircuitStudioState, ui: CommandUI) {
  const cmd = commands[id];
  if (cmd.enabled(state)) cmd.run(state, ui);
}
