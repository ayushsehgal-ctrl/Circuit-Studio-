import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, executeCommand, type CommandId } from '../../utils/commands';
import { useCircuitStore } from '../useCircuitStore';
import { readOverrides, searchCommands, shortcutFromEvent, shortcutOwner, shortcutTitle, useShortcuts } from '../useShortcuts';

const state = useCircuitStore.getState;
const prefs = useShortcuts.getState;
const ui = { show: vi.fn(), openProject: vi.fn() };
const run = (id: CommandId) => executeCommand(id, state(), ui);

describe('Workspace commands and local shortcuts', () => {
  beforeEach(() => {
    let saved = '';
    vi.stubGlobal('window', { electronAPI: { isMac: false } });
    vi.stubGlobal('localStorage', { getItem: () => saved, setItem: (_: string, text: string) => { saved = text; } });
    prefs().resetAll();
    state().loadStarterDemo();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('searches by name, category and binding and routes commands to the current selection', () => {
    const keys = prefs().keys;
    expect(searchCommands(keys, 'VIEw SCHem')).toEqual(['schematic']);
    expect(searchCommands(keys, 'ctrl+y')).toEqual(['redo']);
    run('palette');
    expect(ui.show).toHaveBeenCalledWith('palette');
    run('3d');
    run('schematic');
    expect(state().viewMode).toBe('2d');
    expect(state().drawingMode).toBe('schematic');
    run('cut');
    expect(state().past).toHaveLength(0);
    run('selectAll');
    expect(commands.group.enabled(state())).toBe(true);
    run('group');
    expect(commands.left.enabled(state())).toBe(false);
    expect(commands.ungroup.enabled(state())).toBe(true);
    run('cut');
    expect(state().circuit.instances).toHaveLength(0);
    run('paste');
    expect(state().circuit.instances).toHaveLength(2);
    expect(state().circuit.wires).toHaveLength(2);
  });

  it('normalizes modifier order and both Ctrl and Cmd; clearing or reassigning removes all aliases', () => {
    const stroke = { key: 'z', code: 'KeyZ', metaKey: true, ctrlKey: false, shiftKey: true, altKey: false };
    expect(shortcutOwner(prefs().keys, shortcutFromEvent(stroke))).toBe('redo');
    expect(shortcutFromEvent({ ...stroke, metaKey: false, ctrlKey: true, altKey: true, key: 'Z' })).toBe('Ctrl+Alt+Shift+Z');
    const before = state().editRevision;
    expect(prefs().assign('copy', 'Ctrl+Y')).toMatch(/Redo/);
    expect(prefs().assign('redo', 'Ctrl+J')).toBeNull();
    expect(shortcutOwner(prefs().keys, 'Ctrl+Y')).toBeUndefined();
    expect(prefs().assign('copy', 'Ctrl+Y')).toBeNull();
    expect(prefs().assign('redo', null)).toMatch(/Copy/);
    expect(prefs().assign('delete', '')).toBeNull();
    expect(shortcutOwner(prefs().keys, 'Backspace')).toBeUndefined();
    expect(readOverrides()).toEqual({ redo: 'Ctrl+J', copy: 'Ctrl+Y', delete: '' });
    expect(state().editRevision).toBe(before);
    prefs().resetAll();
    expect(shortcutOwner(prefs().keys, 'Backspace')).toBe('delete');
  });

  it('records Mac Option symbols, displays and finds Mac shortcuts without changing stored bindings', () => {
    vi.stubGlobal('window', { electronAPI: { isMac: true } });
    const key = shortcutFromEvent({ key: 'π', code: 'KeyP', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false });
    expect(prefs().assign('palette', key)).toBeNull();
    expect(readOverrides()).toEqual({ palette: 'Ctrl+Alt+P' });
    expect(shortcutTitle(prefs().keys, 'palette')).toBe('Command palette (Cmd+Option+P)');
    expect(searchCommands(prefs().keys, 'cmd+option+p')).toEqual(['palette']);
    expect(searchCommands(prefs().keys, 'Command+Shift+S')).toEqual(['save-as']);
    expect(prefs().assign('group', 'Ctrl+M')).toMatch(/Cmd\+M is reserved/);
    expect(prefs().assign('group', 'Ctrl+Alt+P')).toMatch(/Cmd\+Option\+P is assigned/);
  });

  it('restores swapped shortcuts together, handles invalid settings, and rejects reserved keys', () => {
    prefs().assign('save', '');
    prefs().assign('palette', 'Ctrl+S');
    prefs().assign('save', 'Ctrl+K');
    expect(readOverrides()).toEqual({ palette: 'Ctrl+S', save: 'Ctrl+K' });
    expect(prefs().assign('save', 'Alt+F4')).toMatch(/reserved/);
    expect(prefs().assign('palette', 'Ctrl+')).toBeTruthy();
    localStorage.setItem('', '{"palette":"Ctrl+C"}');
    expect(readOverrides()).toEqual({});
    localStorage.setItem('', 'bad json');
    expect(readOverrides()).toEqual({});
    vi.stubGlobal('localStorage', undefined);
    expect(prefs().resetAll()).toMatch(/permissions/);
    expect(shortcutOwner(prefs().keys, 'Ctrl+K')).toBe('save');
  });
});
