import type { Vec2 } from '../types/circuit';
import type { Board } from './board';
import { EPS, maskOpening, mm, padPolygon, plotCoordinates, viaPad } from './geometry';
import { layers, type Pad } from './model';
import { silkLines, silkWidth } from './silkscreen';

export interface PlotSettings {
  maskMargin: number;
  tentVias: boolean;
  silkscreen: boolean;
}

export const defaultPlot: PlotSettings = { maskMargin: 0.05, tentVias: true, silkscreen: true };

/** Gerber extended format, metric 4.6, absolute, leading zeros omitted. File
 * attributes identify the layer without relying on a filename convention. */
function plot(fileFunction: string, origin: (p: Vec2) => Vec2) {
  const apertures = new Map<string, number>();
  const commands: string[] = [];
  let selected = 0;
  function select(spec: string) {
    if (!apertures.has(spec)) apertures.set(spec, apertures.size + 10);
    const d = apertures.get(spec)!;
    if (selected !== d) commands.push(`D${d}*`);
    selected = d;
  }
  function position(p: Vec2, op: '01' | '02' | '03') {
    const { x, y } = origin(p);
    if (Math.max(Math.abs(x), Math.abs(y)) >= 10000) throw new Error('Board exceeds the Gerber 4.6 coordinate range.');
    if (commands.length > 2_000_000) throw new Error('Gerber layer is too complex to export.');
    commands.push(`X${Math.round(x * 1e6)}Y${Math.round(y * 1e6)}D${op}*`);
  }
  function line(points: Vec2[], width: number) {
    select(`C,${mm(width)}`);
    position(points[0], '02');
    for (let i = 1; i < points.length; i++) position(points[i], '01');
  }
  function flash(p: Pad, expansion = 0) {
    const w = mm(p.width + expansion * 2), h = mm(p.height + expansion * 2);
    const r = p.radius + expansion;
    const obround = Math.abs(Math.min(w, h) - 2 * r) < EPS;
    if (w === h && obround) select(`C,${w}`);
    else if (p.rotation % 90 === 0 && (obround || !r)) {
      const [x, y] = p.rotation % 180 ? [h, w] : [w, h];
      select(`${obround ? 'O' : 'R'},${x}X${y}`);
    } else {
      // Regions avoid viewer-specific aperture macros and support arbitrary
      // rotations. Their contour is closed explicitly, without a stroke width.
      const polygon = padPolygon(p, expansion);
      if (!selected) select('C,0.01');
      commands.push('G36*');
      position(polygon[0], '02');
      for (let i = 1; i <= polygon.length; i++) position(polygon[i % polygon.length], '01');
      commands.push('G37*');
      return;
    }
    position(p, '03');
  }
  function finish() {
    const polarity = fileFunction.startsWith('Soldermask,') ? 'Negative' : 'Positive';
    return [
      'G04 Circuit Studio - millimetres, top view*', `%TF.FileFunction,${fileFunction}*%`,
      `%TF.FilePolarity,${polarity}*%`, '%TF.Part,Single*%', '%FSLAX46Y46*%', '%MOMM*%',
      ...[...apertures].map(([spec, d]) => `%ADD${d}${spec}*%`), '%LPD*%', 'G01*',
      ...commands, 'M02*', '',
    ].join('\n');
  }
  return { line, flash, finish, get empty() { return !commands.length; } };
}

export function gerberLayers(board: Board, settings = defaultPlot) {
  const { layout, pads } = board;
  const { maskMargin, tentVias, silkscreen } = settings;
  if (!(maskMargin >= 0 && maskMargin <= 0.5)) throw new Error('Set mask expansion between 0 and 0.5 mm.');
  const files: Record<string, string> = {};
  const origin = plotCoordinates(layout.outline);
  const profile = plot('Profile,NP', origin);
  for (const loop of [layout.outline, ...layout.cutouts]) profile.line([...loop, loop[0]], 0.05);
  files['Edge_Cuts.gko'] = profile.finish();

  for (const side of layers) {
    const front = side === 'F.Cu';
    const face = front ? 'Top' : 'Bot';
    const copper = plot(`Copper,${front ? 'L1' : 'L2'},${face}`, origin);
    const mask = plot(`Soldermask,${face}`, origin);
    const paste = plot(`Paste,${face}`, origin);
    for (const track of layout.tracks) {
      if (track.layer === side) copper.line([track.start, track.end], track.width);
    }
    for (const via of layout.vias) {
      const p = viaPad(via);
      copper.flash(p);
      if (!tentVias) mask.flash(p, maskMargin);
    }
    for (const p of pads) {
      // Plated holes are solid copper flashes on both sides, drilled later.
      if (p.layer === side || p.layer === 'both') copper.flash(p);
      if (maskOpening(p, side)) mask.flash(p, maskMargin);
      if (p.layer === side && p.paste !== false) paste.flash(p);
    }
    files[front ? 'F_Cu.gtl' : 'B_Cu.gbl'] = copper.finish();
    files[front ? 'F_Mask.gts' : 'B_Mask.gbs'] = mask.finish();
    if (!paste.empty) files[front ? 'F_Paste.gtp' : 'B_Paste.gbp'] = paste.finish();
    if (silkscreen) {
      const silk = plot(`Legend,${face}`, origin);
      for (const line of silkLines(board, side, maskMargin)) silk.line(line, silkWidth);
      if (!silk.empty) files[front ? 'F_Silkscreen.gto' : 'B_Silkscreen.gbo'] = silk.finish();
    }
  }
  return files;
}
