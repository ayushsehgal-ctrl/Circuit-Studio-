import { create } from 'zustand';
import { commandIds, commands, type CommandId } from '../utils/commands';

const storageKey = 'circuit-studio-shortcuts';
const namedKeys = ['Delete', 'Backspace', 'Home', 'End', 'PageUp', 'PageDown',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const reserved = new Set(['F5', 'F11', 'F12',
  'Ctrl+0', 'Ctrl+-', 'Ctrl+=', 'Ctrl+Shift+=', 'Ctrl+W', 'Ctrl+Q', 'Ctrl+R', 'Ctrl+Shift+R', 'Ctrl+Shift+I']);
const macReserved = new Set(['Ctrl+H', 'Ctrl+Alt+H', 'Ctrl+M']);
const windowsReserved = new Set(['Alt+F4', 'Alt+F', 'Alt+E', 'Alt+V']);
const isMac = () => globalThis.window?.electronAPI?.isMac ?? /^Mac/.test(globalThis.navigator?.platform ?? '');

// Preferences and commands share one portable spelling; only the labels vary.
export function shortcutLabel(value = '') {
  return isMac() ? value.replace(/\bCtrl\b/g, 'Cmd').replace(/\bAlt\b/g, 'Option') : value;
}

export const shortcutHelp = 'Use a letter, number, arrow or function key, optionally with Ctrl, Alt or Shift.';

type Overrides = Partial<Record<CommandId, string>>;
export type Shortcuts = Record<CommandId, string[]>;

function supported(key: string) {
  return namedKeys.includes(key) || /^(?:[A-Z0-9,./;'`=[\]\\-]|F[1-9]|F1[0-2])$/.test(key);
}

type KeyStroke = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Use the printed key for letters, and physical digits for Shift+number. */
export function shortcutFromEvent(event: KeyStroke) {
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(-1);
  // Option can produce a symbol (e.g. Option+P types π) or a dead key.
  if (event.altKey && isMac() && /^Key[A-Z]$/.test(event.code) && !supported(key)) key = event.code.slice(-1);
  if (!supported(key) && key !== 'Escape') return '';
  return `${event.ctrlKey || event.metaKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${key}`;
}

function keyError(value: string) {
  if (reserved.has(value) || (isMac() ? macReserved : windowsReserved).has(value)) {
    return `${shortcutLabel(value)} is reserved by the desktop. Choose another shortcut.`;
  }
  const key = value.replace(/^(Ctrl\+)?(Alt\+)?(Shift\+)?/, '');
  if (!supported(key)) return shortcutLabel(shortcutHelp);
  return null;
}

function resolve(overrides: Overrides) {
  const bindings = {} as Shortcuts;
  for (const id of commandIds) {
    const key = overrides[id];
    bindings[id] = key === undefined ? commands[id].keys : key ? [key] : [];
  }
  return bindings;
}

export function shortcutOwner(keys: Shortcuts, key: string) {
  return commandIds.find((id) => keys[id].includes(key));
}

export function shortcutTitle(keys: Shortcuts, id: CommandId, title = commands[id].name) {
  return keys[id].length ? `${title} (${shortcutLabel(keys[id].join(' / '))})` : title;
}

export function searchCommands(keys: Shortcuts, query: string) {
  const terms = query.toLowerCase().replace(/\b(cmd|command)\+|⌘\+?/g, 'ctrl+').replace(/\boption\+/g, 'alt+').trim().split(/\s+/);
  return commandIds.filter((id) => {
    const cmd = commands[id];
    const text = `${cmd.name} ${cmd.group} ${keys[id].join(' ')}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

// Store overrides only. An empty string explicitly unbinds a command. Loading
// the complete map before checking for conflicts allows swapping two bindings.
export function readOverrides(): Overrides {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    const result: Overrides = {};
    for (const id of commandIds) {
      const value = raw[id];
      if (typeof value === 'string' && (!value || !keyError(value))) result[id] = value;
    }
    const all = Object.values(resolve(result)).flat();
    return new Set(all).size === all.length ? result : {};
  } catch {
    return {};
  }
}

interface ShortcutState {
  overrides: Overrides;
  keys: Shortcuts;
  assign: (id: CommandId, key: string | null) => string | null;
  resetAll: () => string | null;
}

export const useShortcuts = create<ShortcutState>((set, get) => {
  function save(overrides: Overrides) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(overrides));
    } catch {
      return 'Could not save shortcuts. Check local storage permissions.';
    }
    set({ overrides, keys: resolve(overrides) });
    return null;
  }

  const overrides = readOverrides();
  return {
    overrides, keys: resolve(overrides),
    assign(id, key) {
      const error = key && keyError(key);
      if (error) return error;
      const next = { ...get().overrides };
      if (key === null) delete next[id];
      else next[id] = key;
      for (const binding of resolve(next)[id]) {
        const owner = shortcutOwner(get().keys, binding);
        if (owner && owner !== id) {
          return `${shortcutLabel(binding)} is assigned to “${commands[owner].name}”. Clear it first or choose another shortcut.`;
        }
      }
      return save(next);
    },
    resetAll: () => save({}),
  };
});
