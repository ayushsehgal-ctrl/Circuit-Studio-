import { describe, expect, it } from 'vitest';
import { callAtCursor, includeAtCursor, sketchSymbols } from '../arduinoSymbols';

describe('Arduino sketch index', () => {
  it('finds definitions across tabs instead of matching comments or header prototypes', () => {
    const index = sketchSymbols([
      { name: 'Led.cpp', text: `/*\nint notAVariable = 1;\n*/\n  void setLed(bool on) {\n  digitalWrite(13, on);\n}` },
      { name: 'Led.h', text: '#define PIN 13\r\nvoid setLed(bool on);\r\nconst unsigned long period = 500;' },
    ]);
    expect(index.has('notAVariable')).toBe(false);
    expect(index.get('setLed')?.source).toEqual({ name: 'Led.cpp', line: 4, column: 8 });
    expect(index.get('setLed')?.parameters).toEqual(['bool on']);
    expect(index.get('PIN')?.kind).toBe('constant');
    expect(index.get('period')?.source?.line).toBe(3);
    expect(index.get('digitalWrite')?.parameters).toEqual(['pin', 'value']);
    expect(sketchSymbols([]).has('setLed')).toBe(false);
  });

  it('hints the current argument even with nested calls and quoted commas', () => {
    expect(callAtCursor('Serial.print(max(1, 2), ')).toEqual({ name: 'Serial.print', parameter: 1 });
    expect(callAtCursor('f("a,b", millis(), digitalRead(')).toEqual({ name: 'digitalRead', parameter: 0 });
    expect(callAtCursor('f("a,b", millis(), ')).toEqual({ name: 'f', parameter: 2 });
    expect(callAtCursor('digitalWrite(\n  pins[max(1, 2)], // pin, output (\n  HIGH')).toEqual({ name: 'digitalWrite', parameter: 1 });
    expect(callAtCursor('Serial.print(/* (, */ "temp, ')).toEqual({ name: 'Serial.print', parameter: 0 });
    expect(callAtCursor('delay(500);')).toBeNull();
  });

  it('replaces dotted include paths and adds only missing delimiters', () => {
    expect(includeAtCursor('#include "Led.h"', 15)).toEqual({ name: 'Led.h', start: 11, end: 16, suffix: '' });
    expect(includeAtCursor('  # include <SPI.', 18)).toMatchObject({ name: 'SPI.', suffix: '>' });
    expect(includeAtCursor('#include "Led.h" // note', 22)).toBeUndefined();
    expect(includeAtCursor('Serial.print("Led.h");', 17)).toBeUndefined();
  });
});
