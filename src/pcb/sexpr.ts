// Both KiCad board files and Specctra sessions are S-expressions. Keep the
// scanner iterative and bounded, with no evaluation, includes or file access.
export type Sexpr = (string | Sexpr)[];
export const MAX_BOARD_BYTES = 16 * 1024 * 1024;

export function parseSexpr(text: string, root: 'kicad_pcb' | 'session'): Sexpr {
  if (text.length > MAX_BOARD_BYTES) throw new Error('Board file exceeds 16 MB.');
  const input: Sexpr = [];
  const stack: Sexpr[] = [input];
  let tokens = 0;
  for (let i = 0; i < text.length;) {
    const current = stack.at(-1)!;
    const c = text[i++];
    if (/\s/.test(c)) continue;
    if (c === ';' || (c === '#' && current === input)) {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (++tokens > 2_000_000) throw new Error('Board file is too complex.');
    if (c === '(') {
      if (stack.length > 100) throw new Error('Too many nested expressions.');
      const node: Sexpr = [];
      current.push(node);
      stack.push(node);
    } else if (c === ')') {
      if (stack.length === 1) throw new Error(`Unexpected closing parenthesis at ${i}.`);
      stack.pop();
    } else if (c === '"' && root === 'session' && current[0] === 'string_quote') {
      current.push(c);
    } else if (c === '"') {
      let value = '';
      while (i < text.length && text[i] !== '"') {
        const char = text[i++];
        if (char === '\\') {
          const next = text[i++];
          value += next === 'n' ? '\n' : next === 'r' ? '\r' : next === 't' ? '\t' : next;
        } else value += char;
      }
      if (i >= text.length) throw new Error('Unterminated quoted string.');
      i++;
      current.push(value);
    } else {
      const start = i - 1;
      while (i < text.length && !/[\s()"]/.test(text[i])) i++;
      current.push(text.slice(start, i));
    }
  }
  if (stack.length !== 1) throw new Error('Unclosed expression in board file.');
  const result = input[0];
  if (input.length !== 1 || !Array.isArray(result) || result[0] !== root) throw new Error(`Expected a (${root} …) file.`);
  return result;
}

export function children(node: Sexpr, tag: string) {
  return node.filter((v): v is Sexpr => Array.isArray(v) && v[0] === tag);
}

export function child(node: Sexpr, tag: string): Sexpr {
  return node.find((v): v is Sexpr => Array.isArray(v) && v[0] === tag) ?? [];
}

export function atom(node: Sexpr, i = 1, fallback = '') {
  return typeof node[i] === 'string' ? node[i] : fallback;
}

export function numeric(node: Sexpr, i = 1, fallback?: number): number {
  const value = atom(node, i);
  if (!value && fallback !== undefined) return fallback;
  if (!value.trim() || !Number.isFinite(Number(value))) throw new Error(`Invalid or missing number in ${atom(node, 0, 'board data')}.`);
  return Number(value);
}
