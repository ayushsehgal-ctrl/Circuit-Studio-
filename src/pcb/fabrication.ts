import JSZip from 'jszip';
import type { Board } from './board';
import { drillCounts, exportDrill } from './drill';
import { bounds, mm } from './geometry';
import { gerberLayers, type PlotSettings } from './gerber';

export interface FabricationJob {
  board: Board;
  name: string;
  settings: PlotSettings;
  issues: number;
  unrouted: number;
}

export async function fabricationZip({ board, name, settings, issues, unrouted }: FabricationJob) {
  const zip = new JSZip();
  const base = name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 90) || 'board';
  const { layout } = board;
  const { width, height } = bounds(layout.outline);
  const counts = drillCounts(board);
  const files = gerberLayers(board, settings);
  for (const type of ['PTH', 'NPTH'] as const) {
    if (counts[type]) files[`${type}.drl`] = exportDrill(board, type);
  }
  for (const [suffix, text] of Object.entries(files)) zip.file(`${base}-${suffix}`, text);
  zip.file('README.txt', [
    `${base} - Circuit Studio`,
    `${mm(width)} x ${mm(height)} mm, ${layout.thickness} mm thick, 2 copper layers`,
    `Design checks: ${issues} issues, ${unrouted} unrouted.`,
    ...(layout.importNotes ?? []).map((note) => `Import: ${note}`),
    '', 'All files use millimetres, absolute coordinates, top view, origin at lower left of profile bounds.',
    'Gerber 4.6. Route the centreline of Edge_Cuts, including internal cutouts.',
    `Mask openings expanded by ${settings.maskMargin} mm per side. Vias ${settings.tentVias ? 'tented' : 'exposed'}.`,
    'Paste matches the size of paste-enabled surface pads.',
    settings.silkscreen ? 'Generated silkscreen: footprint outlines and uppercase references where space allows.' : 'Silkscreen disabled.',
    `Excellon: ${counts.PTH} plated and ${counts.NPTH} non-plated drills (including G85 slots).`,
    '', ...Object.keys(files).map((suffix) => `${base}-${suffix}`), '',
  ].join('\r\n'));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
