import type { SketchFile } from '../../shared/arduinoSketch.mjs';

export interface SketchSymbol {
  name: string;
  detail: string;
  parameters?: string[];
  kind: 'function' | 'constant' | 'keyword' | 'variable' | 'type';
  source?: { name: string; line: number; column: number };
}

// Available immediately, including before the first toolchain installation.
const functions = [
  'void setup()', 'void loop()', 'void pinMode(pin, mode)', 'void digitalWrite(pin, value)',
  'int digitalRead(pin)', 'int analogRead(pin)', 'void analogWrite(pin, value)',
  'void analogReference(type)', 'unsigned long millis()', 'unsigned long micros()',
  'void delay(ms)', 'void delayMicroseconds(us)', 'void tone(pin, frequency, duration)',
  'void noTone(pin)', 'unsigned long pulseIn(pin, value, timeout)',
  'void shiftOut(dataPin, clockPin, bitOrder, value)', 'byte shiftIn(dataPin, clockPin, bitOrder)',
  'int digitalPinToInterrupt(pin)', 'void attachInterrupt(interrupt, callback, mode)',
  'void detachInterrupt(interrupt)', 'void interrupts()', 'void noInterrupts()',
  'long map(value, fromLow, fromHigh, toLow, toHigh)', 'constrain(value, low, high)',
  'long random(min, max)', 'void randomSeed(seed)', 'min(a, b)', 'max(a, b)', 'abs(value)',
  'sqrt(value)', 'pow(base, exponent)', 'sin(radians)', 'cos(radians)', 'tan(radians)',
  'bitRead(value, bit)', 'bitWrite(value, bit, state)', 'bitSet(value, bit)', 'bitClear(value, bit)',
  'void Serial.begin(baud)', 'void Serial.end()', 'int Serial.available()', 'int Serial.read()',
  'int Serial.peek()', 'size_t Serial.print(value, format)', 'size_t Serial.println(value, format)',
  'size_t Serial.write(data)', 'void Serial.flush()', 'String Serial.readString()',
  'String Serial.readStringUntil(terminator)', 'void Serial.setTimeout(ms)',
  'long Serial.parseInt()', 'float Serial.parseFloat()', 'size_t Serial.readBytes(buffer, length)',
  'void Wire.begin()', 'void Wire.beginTransmission(address)', 'byte Wire.endTransmission()',
  'byte Wire.requestFrom(address, quantity)', 'int Wire.available()', 'int Wire.read()',
  'size_t Wire.write(value)', 'void SPI.begin()', 'void SPI.end()', 'byte SPI.transfer(value)',
  'void SPI.beginTransaction(settings)', 'void SPI.endTransaction()', 'byte EEPROM.read(address)',
  'void EEPROM.write(address, value)', 'void EEPROM.update(address, value)', 'int EEPROM.length()',
];

function params(list: string) {
  return !list || list === 'void' ? [] : list.split(/\s*,\s*/);
}

const builtins: SketchSymbol[] = functions.map((detail) => {
  const [, name, args] = /([\w.]+)\((.*)\)/.exec(detail)!;
  return { name, detail, parameters: params(args), kind: 'function' };
});

function addWords(words: string, kind: SketchSymbol['kind'], detail: string) {
  for (const name of words.split(' ')) builtins.push({ name, detail, kind });
}

addWords('Serial Wire SPI EEPROM', 'variable', 'Arduino interface');
addWords('INPUT INPUT_PULLUP OUTPUT LED_BUILTIN HIGH LOW A0 A1 A2 A3 A4 A5 A6 A7 LSBFIRST MSBFIRST CHANGE FALLING RISING DEC HEX OCT BIN PI TWO_PI HALF_PI DEFAULT INTERNAL EXTERNAL', 'constant', 'Arduino constant');
addWords('byte boolean String word uint8_t uint16_t uint32_t int8_t int16_t int32_t size_t', 'type', 'Arduino / C++ type');
addWords('alignas auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern false float for if inline int long namespace new nullptr operator private protected public return short signed sizeof static struct switch template this true typedef typename union unsigned using virtual void volatile while', 'keyword', 'C++ keyword');

// Keep source locations stable and ignore punctuation in comments and strings,
// including ones that haven't been closed yet while typing.
function maskNonCode(text: string) {
  return text.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\.|[^"\\\r\n])*"?|'(?:\\.|[^'\\\r\n])*'?/g,
    (match) => match.replace(/[^\r\n]/g, ' '));
}

function fileSymbols(file: SketchFile): SketchSymbol[] {
  const result: SketchSymbol[] = [];
  const lines = maskNonCode(file.text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const macro = /^\s*#\s*define\s+(\w+)/.exec(line);
    const type = /^\s*(?:class|struct|enum)\s+(\w+)/.exec(line);
    const declaration = /^\s*(?!(?:return|else|case|if|for|switch|while|throw|new|delete)\b)(?:(?:const|static|inline|extern|volatile|constexpr|unsigned|signed|long)\s+)*[\w:]+(?:<[^;{}]*>)?[\s*&]+([A-Za-z_]\w*)\s*(?:\(([^()]*)\)\s*(?:const\s*)?(?:[;{]|$)|(?=[=;[,{]))/.exec(line);
    const name = macro?.[1] ?? type?.[1] ?? declaration?.[1];
    if (!name) continue;
    const args = declaration?.[2];
    const head = line.split(/[({=;]/, 1)[0];
    result.push({
      name,
      detail: line.trim().split(/[;{]/, 1)[0].trim().slice(0, 200),
      kind: macro ? 'constant' : type ? 'type' : args !== undefined ? 'function' : 'variable',
      parameters: args === undefined ? undefined : params(args.trim()),
      source: { name: file.name, line: i + 1, column: head.lastIndexOf(name) + 1 },
    });
  }
  return result;
}

/** Index a sketch on demand. Prefer definitions in source files over header declarations. */
export function sketchSymbols(files: SketchFile[], cache = new WeakMap<SketchFile, SketchSymbol[]>()) {
  const symbols = new Map(builtins.map((symbol) => [symbol.name, symbol]));
  for (const file of files) {
    const header = /\.h(pp)?$/i.test(file.name);
    const entries = cache.get(file) ?? fileSymbols(file);
    cache.set(file, entries);
    for (const symbol of entries) {
      if (!header || !symbols.get(symbol.name)?.source) symbols.set(symbol.name, symbol);
    }
  }
  return symbols;
}

/** Monaco columns are one-based. Include the whole filename, not just the word before the dot. */
export function includeAtCursor(line: string, column: number) {
  const match = /^(\s*#\s*include\s*([<"]))([\w.-]*)/.exec(line);
  if (!match) return;
  const start = match[1].length + 1;
  const end = start + match[3].length;
  if (column < start || column > end) return;
  const close = match[2] === '<' ? '>' : '"';
  return { name: match[3], start, end, suffix: line[end - 1] === close ? '' : close };
}

export function callAtCursor(text: string) {
  const code = maskNonCode(text);
  let depth = 0;
  let parameter = 0;
  for (let i = code.length - 1; i >= 0; i--) {
    if (')]}'.includes(code[i])) depth++;
    if ('([{'.includes(code[i]) && depth-- === 0) {
      if (code[i] !== '(') return null;
      const name = /([\w.]+)\s*$/.exec(code.slice(0, i))?.[1];
      return name ? { name, parameter } : null;
    }
    if (code[i] === ';' && depth === 0) return null;
    if (code[i] === ',' && depth === 0) parameter++;
  }
  return null;
}
