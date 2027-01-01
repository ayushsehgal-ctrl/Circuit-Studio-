import { isLedReturn, type Tutorial } from '../data/tutorials';
import { useCircuitStore } from '../store/useCircuitStore';
import type { CircuitFragment } from '../types/circuit';
import { mergeLibrary } from './fragments';
import { saveProjectCsp } from './projectFiles';

/** The dialog previews a complete template. Commit an independent copy only
 * after the prior document is safely saved or the user chooses to discard. */
export async function openExample(tutorial: Tutorial, template: CircuitFragment, guided: boolean,
  save: boolean, signal: AbortSignal) {
  signal.throwIfAborted();
  const original = useCircuitStore.getState();
  if (save && original.editRevision !== original.savedRevision && !await saveProjectCsp()) return false;
  signal.throwIfAborted();
  const state = useCircuitStore.getState();
  if (state.projectSession !== original.projectSession || state.editRevision !== original.editRevision) return false;

  const { library, assets, componentIds } = mergeLibrary(state, template);
  const { circuit } = template;
  const practice = guided && tutorial.id === 'led';
  state.loadProject({
    projectName: tutorial.name, createdAt: new Date().toISOString(), imported: true,
    replaceLibrary: true, components: Object.values(library), assets: Object.values(assets),
    circuit: {
      ...circuit,
      instances: circuit.instances.map((p) => ({ ...p, componentId: componentIds.get(p.componentId)! })),
      ...(practice && { wires: circuit.wires.filter((w) => !isLedReturn(w)), nextWireNumber: 3 }),
    },
    example: { guided, viewMode: tutorial.drawing === 'pcb' ? 'pcb' : tutorial.id === 'finger' ? '3d' : '2d',
      drawingMode: tutorial.drawing === 'pcb' ? 'schematic' : tutorial.drawing },
  });
  return useCircuitStore.getState().projectSession;
}
