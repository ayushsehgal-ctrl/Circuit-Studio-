import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import {
  formatWireEndpoints,
  getWireDisplayLabel,
  validateInsertInWire,
} from '../utils/wiringRules';

export interface PartContextMenuState {
  instanceId: string;
  clientX: number;
  clientY: number;
}

export function PartContextMenu({
  menu,
  onClose,
}: {
  menu: PartContextMenuState;
  onClose: () => void;
}) {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const insertPartInWire = useCircuitStore((s) => s.insertPartInWire);
  const swapPartWireDirection = useCircuitStore((s) => s.swapPartWireDirection);
  const openArduinoIde = useCircuitStore((s) => s.openArduinoIde);
  const rotateInstance = useCircuitStore((s) => s.rotateInstance);
  const deleteInstance = useCircuitStore((s) => s.deleteInstance);

  const [showWirePicker, setShowWirePicker] = useState(false);
  const [reversed, setReversed] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: menu.clientX, top: menu.clientY });

  const inst = circuit.instances.find((i) => i.id === menu.instanceId);
  const def = inst ? library[inst.componentId] : undefined;
  const isTwoPin = Boolean(def && def.pins.length === 2);
  const isArduino = Boolean(
    def &&
      (def.model3D.builtinType === 'arduino-uno' || def.id === 'builtin-arduino-uno')
  );

  // Clamp position within viewport
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    setPos({
      left: Math.min(menu.clientX, maxLeft),
      top: Math.min(menu.clientY, maxTop),
    });
  }, [menu.clientX, menu.clientY, showWirePicker]);

  useEffect(() => {
    function handlePointerDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  if (!inst || !def) return null;

  const hasAttachedWires = circuit.wires.some(
    (w) => w.from.instanceId === inst.id || w.to.instanceId === inst.id
  );

  const pin0Name = isTwoPin ? def.pins[0].name : '';
  const pin1Name = isTwoPin ? def.pins[1].name : '';
  const entryName = reversed ? pin1Name : pin0Name;
  const exitName = reversed ? pin0Name : pin1Name;

  return (
    <div
      ref={menuRef}
      className="cad-context-menu"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="cad-context-header">
        <span className="cad-context-label">{inst.label}</span>
        <span className="cad-context-name">{def.name}</span>
      </div>

      {isArduino && (
        <>
          <button
            type="button"
            className="cad-context-item"
            onClick={() => {
              openArduinoIde(inst.id);
              onClose();
            }}
            role="menuitem"
          >
            <span>Open Arduino IDE</span>
            <span className="cad-context-hint">.ino</span>
          </button>
          <div className="cad-context-sep" />
        </>
      )}

      {isTwoPin && (
        <>
          <button
            type="button"
            className={`cad-context-item ${showWirePicker ? 'active' : ''}`}
            onClick={() => setShowWirePicker((v) => !v)}
            role="menuitem"
          >
            <span>Insert in wire</span>
            <span className="cad-context-chevron">{showWirePicker ? '▾' : '▸'}</span>
          </button>

          {showWirePicker && (
            <div className="cad-context-submenu">
              <div className="cad-context-dir-row">
                <span className="cad-context-dir-label" title="Signal direction through part">
                  {entryName} → {exitName}
                </span>
                <button
                  type="button"
                  className="btn tiny secondary"
                  onClick={() => setReversed((r) => !r)}
                  title="Swap pin direction"
                >
                  Swap ⇄
                </button>
              </div>

              {circuit.wires.length === 0 ? (
                <div className="cad-context-empty">No wires in circuit</div>
              ) : (
                <div className="cad-context-wire-list">
                  {circuit.wires.map((wire, idx) => {
                    const wireTag = getWireDisplayLabel(wire, idx);
                    const endpoints = formatWireEndpoints(wire, circuit, library);
                    const check = validateInsertInWire(
                      inst.id,
                      wire.id,
                      circuit,
                      library,
                      reversed
                    );
                    return (
                      <button
                        key={wire.id}
                        type="button"
                        className="cad-context-wire-item"
                        disabled={!check.ok}
                        title={check.ok ? `Split ${wireTag} through ${inst.label}` : check.message}
                        onClick={() => {
                          const res = insertPartInWire(inst.id, wire.id, reversed);
                          if (res) onClose();
                        }}
                      >
                        <span
                          className="cad-context-wire-dot"
                          style={{ background: wire.color }}
                        />
                        <span className="cad-context-wire-tag">{wireTag}</span>
                        <span className="cad-context-wire-endpoints">{endpoints}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {hasAttachedWires && (
            <button
              type="button"
              className="cad-context-item"
              onClick={() => {
                swapPartWireDirection(inst.id);
                onClose();
              }}
              role="menuitem"
            >
              <span>Swap wire direction</span>
              <span className="cad-context-hint">⇄</span>
            </button>
          )}

          <div className="cad-context-sep" />
        </>
      )}

      <button
        type="button"
        className="cad-context-item"
        onClick={() => {
          rotateInstance(inst.id, 90);
          onClose();
        }}
        role="menuitem"
      >
        <span>Rotate +90°</span>
        <span className="cad-context-hint">R</span>
      </button>

      <button
        type="button"
        className="cad-context-item danger"
        onClick={() => {
          deleteInstance(inst.id);
          onClose();
        }}
        role="menuitem"
      >
        <span>Delete</span>
        <span className="cad-context-hint">Del</span>
      </button>
    </div>
  );
}
