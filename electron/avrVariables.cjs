'use strict';

// Arduino AVR GCC emits DWARF 2. Only use unambiguous scalar locations from
// objdump. In particular, an entry value is NOT the current register value.
function parseDwarf(dump) {
  const entries = new Map();
  const parents = [];
  const lists = new Map();
  let current, list;
  for (const line of dump.split(/\r?\n/)) {
    const tag = /^\s*<(\d+)><([\da-f]+)>: Abbrev Number: \d+(?: \(DW_TAG_(\w+)\))?/i.exec(line);
    if (tag) {
      const level = Number(tag[1]);
      current = undefined;
      if (!tag[3]) continue;
      const id = parseInt(tag[2], 16);
      current = { id, tag: tag[3], parent: parents[level - 1] };
      parents[level] = current;
      entries.set(id, current);
      continue;
    }
    const attr = /^\s*<[\da-f]+>\s+DW_AT_(name|type|encoding|byte_size|low_pc|high_pc|location|frame_base)\s*:\s*(.*)$/i.exec(line);
    if (current && attr) {
      current[attr[1]] = attr[2].replace(/^\(indirect string, offset: [^)]+\): /, '');
      continue;
    }
    if (line.includes('<End of list>')) list = undefined;
    const row = /^\s*([\da-f]+)\s+([\da-f]+)\s+([\da-f]+)\s+\((DW_OP_.*)\)/i.exec(line);
    if (row) {
      if (!list) {
        list = [];
        lists.set(parseInt(row[1], 16), list);
      }
      list.push({ start: parseInt(row[2], 16), end: parseInt(row[3], 16), op: row[4] });
    }
  }
  function locations(text, start, end) {
    const direct = /\((DW_OP_.*)\)$/.exec(text);
    if (direct) return [{ start, end, op: direct[1] }];
    return lists.get(parseInt(text, 16)) ?? [];
  }
  return { entries, locations };
}

function scalarType(variable, entries) {
  let entry = variable;
  for (let i = 0; i < 12; i++) {
    entry = entries.get(Number(entry.type?.slice(1, -1)));
    if (!entry) break;
    if (entry.tag === 'base_type') {
      const size = Number(entry.byte_size);
      const format = { 2: 'bool', 4: 'float', 5: 'signed', 6: 'signed', 7: 'unsigned', 8: 'unsigned' }[parseInt(entry.encoding, 10)];
      if (format && [1, 2, 4].includes(size) && (format !== 'float' || size === 4)) return { size, format };
      break;
    }
    if (!['typedef', 'const_type', 'volatile_type'].includes(entry.tag)) break;
  }
}

function register(op, size) {
  const single = /^DW_OP_reg(\d+) \(r\d+\)$/.exec(op);
  if (single) return Number(single[1]);
  const first = Number(/^DW_OP_reg(\d+)/.exec(op)?.[1]);
  const pieces = Array.from({ length: size }, (_, i) => `DW_OP_reg${first + i} (r${first + i}); DW_OP_piece: 1`);
  if (op === pieces.join('; ')) return first;
}

function addAvrVariables(info, dump) {
  const { entries, locations } = parseDwarf(dump);
  const globals = info.globals.map((v) => ({ ...v }));
  const locals = [];
  for (const v of entries.values()) {
    if (!['variable', 'formal_parameter'].includes(v.tag) || !v.name || !v.location) continue;
    const scalar = scalarType(v, entries);
    if (!scalar) continue;
    const addr = /\(DW_OP_addr: ([\da-f]+)\)$/i.exec(v.location);
    if (addr) {
      const global = globals.find((g) => g.address === parseInt(addr[1], 16) - 0x800000 && g.size === scalar.size);
      if (global) global.format = scalar.format;
      continue;
    }
    let scope = v.parent;
    while (scope?.tag === 'lexical_block') scope = scope.parent;
    if (scope?.tag !== 'subprogram') continue;
    const start = Number(v.parent.low_pc ?? scope.low_pc);
    const end = Number(v.parent.high_pc ?? scope.high_pc);
    const site = info.sites.find((s) => s.address < end && s.end > start);
    if (!site) continue;
    const ranges = [];
    for (const loc of locations(v.location, start, end)) {
      const lo = Math.max(loc.start, start), hi = Math.min(loc.end, end);
      if (lo >= hi) continue;
      const reg = register(loc.op, scalar.size);
      if (reg !== undefined && reg + scalar.size <= 32) {
        ranges.push({ start: lo, end: hi, base: 'register', offset: reg });
      }
      const stack = /^DW_OP_fbreg: (-?\d+)$/.exec(loc.op);
      if (!stack) continue;
      for (const frame of locations(scope.frame_base, lo, hi)) {
        const sp = /^DW_OP_bregx: 32 \(r32\) (-?\d+)$/.exec(frame.op);
        const y = /^DW_OP_breg28 \(r28\): (-?\d+)$/.exec(frame.op);
        if ((!sp && !y) || lo >= frame.end || hi <= frame.start) continue;
        ranges.push({ start: Math.max(lo, frame.start), end: Math.min(hi, frame.end),
          base: sp ? 'sp' : 'y', offset: Number((sp ?? y)[1]) + Number(stack[1]) });
      }
    }
    if (ranges.length) locals.push({ name: v.name, fn: site.fn, id: v.id, ...scalar, ranges });
  }
  return { ...info, globals, locals };
}

module.exports = { addAvrVariables };
