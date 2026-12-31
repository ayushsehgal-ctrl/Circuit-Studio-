import type { ComponentDefinition, PinDefinition } from '../types/circuit';

export type CalloutSide = 'top' | 'bottom' | 'left' | 'right';

export interface PinCallout {
  pin: PinDefinition;
  label: string;
  side: CalloutSide;
  /** Pin origin in component local 2D coords */
  px: number;
  py: number;
  /** Leader elbow / tip in component local 2D coords */
  elbowX: number;
  elbowY: number;
  /** Text anchor position in component local 2D coords */
  labelX: number;
  labelY: number;
  /** Text rotation in degrees (0 for horizontal, -90 for vertical header pins) */
  rotationDeg: number;
  textAnchor: 'start' | 'middle' | 'end';
  /** True when laid out in a dense header row (e.g. 2.54 mm pitch) */
  isDenseRow: boolean;
}

export function formatPinCalloutLabel(pin: PinDefinition): string {
  const trimmed = pin.name.trim();
  if (trimmed === '-') return '−';
  if (pin.id === 'anode' && /^anode\b/i.test(trimmed)) return 'Anode (+)';
  if (pin.id === 'cathode' && /^cathode\b/i.test(trimmed)) return 'Cathode (−)';
  return trimmed || pin.id;
}

function classifyPinSide(
  pin: PinDefinition,
  halfW: number,
  halfH: number
): CalloutSide {
  const absX = Math.abs(pin.position2D.x);
  const absY = Math.abs(pin.position2D.y);

  // Pins lying on or near the horizontal centerline go left/right
  if (absY < 0.25 && absX > 0.25) {
    return pin.position2D.x <= 0 ? 'left' : 'right';
  }
  // Pins lying on or near the vertical centerline go top/bottom
  if (absX < 0.25 && absY > 0.25) {
    return pin.position2D.y <= 0 ? 'top' : 'bottom';
  }

  // Compare physical distance to nearest edge (top/bottom vs left/right)
  const distToHorizEdge = Math.max(0, halfH - absY);
  const distToVertEdge = Math.max(0, halfW - absX);
  if (distToHorizEdge <= distToVertEdge + 0.5) {
    return pin.position2D.y <= 0 ? 'top' : 'bottom';
  }
  return pin.position2D.x <= 0 ? 'left' : 'right';
}

function spreadValues(values: number[], minGap: number): number[] {
  if (values.length <= 1) return [...values];
  const out = [...values];
  // Forward pass to enforce minimum gap
  for (let i = 1; i < out.length; i += 1) {
    if (out[i] - out[i - 1] < minGap) {
      out[i] = out[i - 1] + minGap;
    }
  }
  // Recenter around original mean so labels stay balanced
  const origMean = values.reduce((a, b) => a + b, 0) / values.length;
  const newMean = out.reduce((a, b) => a + b, 0) / out.length;
  const shift = origMean - newMean;
  return out.map((v) => v + shift);
}

/**
 * Computes non-overlapping pin callouts with leader lines in component-local 2D coordinates.
 * Works identically for built-in parts (Arduino Uno 31-pin header, LED, etc.) and imported parts.
 */
export function computePinCallouts(def: ComponentDefinition): PinCallout[] {
  const halfW = def.dimensions.width / 2;
  const halfH = def.dimensions.depth / 2;

  const buckets: Record<CalloutSide, PinDefinition[]> = {
    top: [],
    bottom: [],
    left: [],
    right: [],
  };

  for (const pin of def.pins) {
    const side = classifyPinSide(pin, halfW, halfH);
    buckets[side].push(pin);
  }

  const callouts: PinCallout[] = [];

  // Process top & bottom sides
  for (const side of ['top', 'bottom'] as const) {
    const list = buckets[side].sort((a, b) => a.position2D.x - b.position2D.x);
    if (list.length === 0) continue;

    let minPitch = Infinity;
    for (let i = 1; i < list.length; i += 1) {
      minPitch = Math.min(minPitch, list[i].position2D.x - list[i - 1].position2D.x);
    }
    const isDenseRow = list.length >= 4 || minPitch < 5.5;
    const sign = side === 'top' ? -1 : 1;
    const edgeY = sign * halfH;

    if (isDenseRow) {
      // Straight perpendicular leader lines + vertical labels (-90 deg) so 2.54mm pitch never overlaps
      const leaderTipY = edgeY + sign * 3.8;
      const textStartY = leaderTipY + sign * 1.1;
      for (const pin of list) {
        callouts.push({
          pin,
          label: formatPinCalloutLabel(pin),
          side,
          px: pin.position2D.x,
          py: pin.position2D.y,
          elbowX: pin.position2D.x,
          elbowY: leaderTipY,
          labelX: pin.position2D.x,
          labelY: textStartY,
          rotationDeg: -90,
          textAnchor: side === 'top' ? 'start' : 'end',
          isDenseRow: true,
        });
      }
    } else {
      const spreadX = spreadValues(
        list.map((p) => p.position2D.x),
        8.5
      );
      const leaderTipY = edgeY + sign * 4.5;
      const textY = leaderTipY + sign * 2.2;
      for (let i = 0; i < list.length; i += 1) {
        const pin = list[i];
        callouts.push({
          pin,
          label: formatPinCalloutLabel(pin),
          side,
          px: pin.position2D.x,
          py: pin.position2D.y,
          elbowX: spreadX[i],
          elbowY: leaderTipY,
          labelX: spreadX[i],
          labelY: textY,
          rotationDeg: 0,
          textAnchor: 'middle',
          isDenseRow: false,
        });
      }
    }
  }

  // Process left & right sides
  for (const side of ['left', 'right'] as const) {
    const list = buckets[side].sort((a, b) => a.position2D.y - b.position2D.y);
    if (list.length === 0) continue;

    const sign = side === 'left' ? -1 : 1;
    const edgeX = sign * halfW;
    const spreadY = spreadValues(
      list.map((p) => p.position2D.y),
      4.4
    );
    const leaderTipX = edgeX + sign * 4.2;
    const textX = leaderTipX + sign * 1.0;

    for (let i = 0; i < list.length; i += 1) {
      const pin = list[i];
      callouts.push({
        pin,
        label: formatPinCalloutLabel(pin),
        side,
        px: pin.position2D.x,
        py: pin.position2D.y,
        elbowX: leaderTipX,
        elbowY: spreadY[i],
        labelX: textX,
        labelY: spreadY[i],
        rotationDeg: 0,
        textAnchor: side === 'left' ? 'end' : 'start',
        isDenseRow: false,
      });
    }
  }

  return callouts;
}
