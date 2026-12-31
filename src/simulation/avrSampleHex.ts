import { encodeIntelHex } from './intelHex';

/**
 * Minimal ATmega328P assembler helper used strictly to produce verified
 * built-in sample .hex binaries for Stage 3 demos and unit tests.
 */
class TinyAvrAsm {
  private words: number[] = [];
  private labels = new Map<string, number>();
  private fixups: Array<{
    wordIdx: number;
    label: string;
    kind: 'rjmp' | 'rcall' | 'brne' | 'breq' | 'ldi-lo' | 'ldi-hi';
    reg?: number;
  }> = [];

  get pc(): number {
    return this.words.length;
  }

  label(name: string): void {
    this.labels.set(name, this.words.length);
  }

  word(w: number): void {
    this.words.push(w & 0xffff);
  }

  ldi(rd: number, k: number): void {
    const r = rd - 16;
    this.word(0xe000 | ((k & 0xf0) << 4) | ((r & 0x0f) << 4) | (k & 0x0f));
  }

  ldiLabelByteAddr(regLo: number, regHi: number, label: string): void {
    this.fixups.push({ wordIdx: this.words.length, label, kind: 'ldi-lo', reg: regLo });
    this.word(0xe000);
    this.fixups.push({ wordIdx: this.words.length, label, kind: 'ldi-hi', reg: regHi });
    this.word(0xe000);
  }

  out(ioAddr: number, rr: number): void {
    this.word(0xb800 | ((ioAddr & 0x30) << 5) | ((rr & 0x1f) << 4) | (ioAddr & 0x0f));
  }

  inReg(rd: number, ioAddr: number): void {
    this.word(0xb000 | ((ioAddr & 0x30) << 5) | ((rd & 0x1f) << 4) | (ioAddr & 0x0f));
  }

  sts(memAddr: number, rr: number): void {
    this.word(0x9200 | ((rr & 0x1f) << 4));
    this.word(memAddr & 0xffff);
  }

  lds(rd: number, memAddr: number): void {
    this.word(0x9000 | ((rd & 0x1f) << 4));
    this.word(memAddr & 0xffff);
  }

  sbi(ioAddr: number, bit: number): void {
    this.word(0x9a00 | ((ioAddr & 0x1f) << 3) | (bit & 0x07));
  }

  cbi(ioAddr: number, bit: number): void {
    this.word(0x9800 | ((ioAddr & 0x1f) << 3) | (bit & 0x07));
  }

  sbic(ioAddr: number, bit: number): void {
    this.word(0x9900 | ((ioAddr & 0x1f) << 3) | (bit & 0x07));
  }

  sbis(ioAddr: number, bit: number): void {
    this.word(0x9b00 | ((ioAddr & 0x1f) << 3) | (bit & 0x07));
  }

  andi(rd: number, k: number): void {
    const r = rd - 16;
    this.word(0x7000 | ((k & 0xf0) << 4) | ((r & 0x0f) << 4) | (k & 0x0f));
  }

  subi(rd: number, k: number): void {
    const r = rd - 16;
    this.word(0x5000 | ((k & 0xf0) << 4) | ((r & 0x0f) << 4) | (k & 0x0f));
  }

  sbci(rd: number, k: number): void {
    const r = rd - 16;
    this.word(0x4000 | ((k & 0xf0) << 4) | ((r & 0x0f) << 4) | (k & 0x0f));
  }

  cpi(rd: number, k: number): void {
    const r = rd - 16;
    this.word(0x3000 | ((k & 0xf0) << 4) | ((r & 0x0f) << 4) | (k & 0x0f));
  }

  cp(rd: number, rr: number): void {
    this.word(0x1400 | ((rr & 0x10) << 5) | ((rd & 0x1f) << 4) | (rr & 0x0f));
  }

  mov(rd: number, rr: number): void {
    this.word(0x2c00 | ((rr & 0x10) << 5) | ((rd & 0x1f) << 4) | (rr & 0x0f));
  }

  tst(rd: number): void {
    this.word(0x2000 | ((rd & 0x10) << 5) | ((rd & 0x1f) << 4) | (rd & 0x0f));
  }

  lpmZPlus(rd: number): void {
    this.word(0x9005 | ((rd & 0x1f) << 4));
  }

  rjmp(label: string): void {
    this.fixups.push({ wordIdx: this.words.length, label, kind: 'rjmp' });
    this.word(0xc000);
  }

  rcall(label: string): void {
    this.fixups.push({ wordIdx: this.words.length, label, kind: 'rcall' });
    this.word(0xd000);
  }

  brne(label: string): void {
    this.fixups.push({ wordIdx: this.words.length, label, kind: 'brne' });
    this.word(0xf401);
  }

  breq(label: string): void {
    this.fixups.push({ wordIdx: this.words.length, label, kind: 'breq' });
    this.word(0xf001);
  }

  ret(): void {
    this.word(0x9508);
  }

  asciiZ(str: string): void {
    const bytes: number[] = [];
    for (let i = 0; i < str.length; i++) {
      bytes.push(str.charCodeAt(i) & 0xff);
    }
    bytes.push(0);
    if (bytes.length % 2 !== 0) {
      bytes.push(0);
    }
    for (let i = 0; i < bytes.length; i += 2) {
      this.word(bytes[i] | (bytes[i + 1] << 8));
    }
  }

  toIntelHex(): string {
    for (const f of this.fixups) {
      const target = this.labels.get(f.label);
      if (target === undefined) {
        throw new Error(`Undefined AVR label: ${f.label}`);
      }
      if (f.kind === 'rjmp') {
        const rel = target - (f.wordIdx + 1);
        this.words[f.wordIdx] = 0xc000 | (rel & 0x0fff);
      } else if (f.kind === 'rcall') {
        const rel = target - (f.wordIdx + 1);
        this.words[f.wordIdx] = 0xd000 | (rel & 0x0fff);
      } else if (f.kind === 'brne') {
        const rel = target - (f.wordIdx + 1);
        this.words[f.wordIdx] = 0xf401 | ((rel & 0x7f) << 3);
      } else if (f.kind === 'breq') {
        const rel = target - (f.wordIdx + 1);
        this.words[f.wordIdx] = 0xf001 | ((rel & 0x7f) << 3);
      } else if (f.kind === 'ldi-lo' || f.kind === 'ldi-hi') {
        const byteAddr = target * 2;
        const k = f.kind === 'ldi-lo' ? byteAddr & 0xff : (byteAddr >> 8) & 0xff;
        const r = (f.reg ?? 30) - 16;
        this.words[f.wordIdx] = 0xe000 | ((k & 0xf0) << 4) | ((r & 0x0f) << 4) | (k & 0x0f);
      }
    }

    const bytes = new Uint8Array(this.words.length * 2);
    for (let i = 0; i < this.words.length; i++) {
      bytes[i * 2] = this.words[i] & 0xff;
      bytes[i * 2 + 1] = (this.words[i] >> 8) & 0xff;
    }
    return encodeIntelHex(bytes);
  }
}

// ATmega328P I/O register addresses (for IN/OUT/SBI/CBI)
const PINB = 0x03;
const DDRB = 0x04;
const PORTB = 0x05;
const PIND = 0x09;
const DDRD = 0x0a;
const PORTD = 0x0b;
const SPL = 0x3d;
const SPH = 0x3e;

// ATmega328P memory-mapped extended I/O addresses (for LDS/STS)
const TCCR1A = 0x80;
const TCCR1B = 0x81;
const OCR1AL = 0x88;
const OCR1AH = 0x89;
const UCSR0A = 0xc0;
const UCSR0B = 0xc1;
const UCSR0C = 0xc2;
const UBRR0L = 0xc4;
const UBRR0H = 0xc5;
const UDR0 = 0xc6;

/**
 * Generates an ATmega328P Intel HEX binary that blinks D13 (PB5) at 500 ms ON / 500 ms OFF
 * at 16 MHz (exact 8,000,000 cycles per half-period).
 */
function buildBlinkHex(): string {
  const a = new TinyAvrAsm();

  // Initialize stack pointer to 0x08FF (ATmega328P RAMEND)
  a.ldi(16, 0xff);
  a.out(SPL, 16);
  a.ldi(16, 0x08);
  a.out(SPH, 16);

  // pinMode(13, OUTPUT) -> DDRB |= (1 << 5)
  a.sbi(DDRB, 5);

  a.label('loop');
  // digitalWrite(13, HIGH)
  a.sbi(PORTB, 5);
  a.rcall('delay_500ms');
  // digitalWrite(13, LOW)
  a.cbi(PORTB, 5);
  a.rcall('delay_500ms');
  a.rjmp('loop');

  // Exact 500 ms delay at 16 MHz = 8,000,000 cycles.
  // 24-bit decrement loop: subi (1) + sbci (1) + sbci (1) + brne (2) = 5 cycles/iter.
  // 8,000,000 / 5 = 1,600,000 = 0x186A00.
  a.label('delay_500ms');
  a.ldi(18, 0x00);
  a.ldi(19, 0x6a);
  a.ldi(20, 0x18);
  a.label('d500_loop');
  a.subi(18, 1);
  a.sbci(19, 0);
  a.sbci(20, 0);
  a.brne('d500_loop');
  a.ret();

  return a.toIntelHex();
}

/**
 * Generates an ATmega328P Intel HEX binary for the Stage 3 interactive demo:
 * - Blinks D13 (PB5) every 500 ms (500 ms ON / 500 ms OFF).
 * - Drives D9 (PB1 / OC1A) with Timer1 8-bit Fast PWM cycling brightness (25 -> 128 -> 240 every 250 ms).
 * - Reads switch on D2 (PD2, INPUT_PULLUP to GND), sets D8 (PB0) HIGH when closed / LOW when open,
 *   and prints "SW: CLOSED\r\n" or "SW: OPEN\r\n" to Serial (9600 baud) whenever the switch changes.
 */
function buildStage3DemoHex(): string {
  const a = new TinyAvrAsm();

  // Initialize SP = 0x08FF
  a.ldi(16, 0xff);
  a.out(SPL, 16);
  a.ldi(16, 0x08);
  a.out(SPH, 16);

  // Configure GPIO:
  // D13 (PB5) = OUTPUT, D9 (PB1) = OUTPUT, D8 (PB0) = OUTPUT
  a.sbi(DDRB, 5);
  a.sbi(DDRB, 1);
  a.sbi(DDRB, 0);
  // D2 (PD2) = INPUT_PULLUP (DDRD2 = 0, PORTD2 = 1)
  a.cbi(DDRD, 2);
  a.sbi(PORTD, 2);

  // Configure USART0: 9600 baud @ 16 MHz (UBRR0 = 103), TX enable, 8N1
  a.ldi(16, 0);
  a.sts(UBRR0H, 16);
  a.ldi(16, 103);
  a.sts(UBRR0L, 16);
  a.ldi(16, 0x08); // TXEN0
  a.sts(UCSR0B, 16);
  a.ldi(16, 0x06); // 8N1
  a.sts(UCSR0C, 16);

  // Configure Timer1: Fast PWM 8-bit on OC1A (D9 / PB1), non-inverting, prescaler 64 (~976 Hz)
  a.ldi(16, 0x81); // COM1A1=1, WGM10=1
  a.sts(TCCR1A, 16);
  a.ldi(16, 0x0b); // WGM12=1, CS11=1, CS10=1 (prescaler 64)
  a.sts(TCCR1B, 16);
  a.ldi(16, 0);
  a.sts(OCR1AH, 16);
  a.ldi(16, 25); // Initial low brightness (~10% duty)
  a.sts(OCR1AL, 16);

  // Print startup banner
  a.ldiLabelByteAddr(30, 31, 'str_ready');
  a.rcall('serial_print_z');

  // State registers:
  // r21 = last switch state (0xFF = uninitialized so first poll always prints)
  // r22 = 10 ms tick counter for 500 ms blink (0..49)
  // r23 = PWM phase step (0 = 25, 1 = 128, 2 = 240)
  // r24 = 10 ms tick counter for 250 ms PWM step (0..24)
  a.ldi(21, 0xff);
  a.ldi(22, 0);
  a.ldi(23, 0);
  a.ldi(24, 0);

  a.label('main_loop');
  // 1. Poll D2 (PD2). Active-LOW switch to GND: closed => PIND2 == 0, open => PIND2 == 1.
  a.inReg(16, PIND);
  a.andi(16, 0x04); // isolate bit 2
  a.cp(16, 21);
  a.breq('switch_done');
  a.mov(21, 16);
  a.cpi(16, 0);
  a.brne('switch_open');

  // Switch closed -> D8 HIGH, print "SW: CLOSED\r\n"
  a.sbi(PORTB, 0);
  a.ldiLabelByteAddr(30, 31, 'str_closed');
  a.rcall('serial_print_z');
  a.rjmp('switch_done');

  a.label('switch_open');
  // Switch open -> D8 LOW, print "SW: OPEN\r\n"
  a.cbi(PORTB, 0);
  a.ldiLabelByteAddr(30, 31, 'str_open');
  a.rcall('serial_print_z');

  a.label('switch_done');

  // 2. Wait ~10 ms (160,000 cycles)
  a.rcall('delay_10ms');

  // 3. Every 50 ticks (500 ms), toggle D13 (writing 1 to PINB5 toggles PORTB5)
  a.subi(22, 0xff); // r22 += 1
  a.cpi(22, 50);
  a.brne('blink_done');
  a.ldi(22, 0);
  a.sbi(PINB, 5);
  a.label('blink_done');

  // 4. Every 25 ticks (250 ms), cycle PWM brightness on D9 (OC1A): 25 -> 128 -> 240
  a.subi(24, 0xff); // r24 += 1
  a.cpi(24, 25);
  a.brne('pwm_done');
  a.ldi(24, 0);
  a.subi(23, 0xff); // r23 += 1
  a.cpi(23, 3);
  a.brne('pwm_apply');
  a.ldi(23, 0);

  a.label('pwm_apply');
  a.cpi(23, 0);
  a.breq('pwm_low');
  a.cpi(23, 1);
  a.breq('pwm_mid');
  // pwm_high
  a.ldi(16, 240);
  a.sts(OCR1AL, 16);
  a.rjmp('pwm_done');

  a.label('pwm_low');
  a.ldi(16, 25);
  a.sts(OCR1AL, 16);
  a.rjmp('pwm_done');

  a.label('pwm_mid');
  a.ldi(16, 128);
  a.sts(OCR1AL, 16);

  a.label('pwm_done');
  a.rjmp('main_loop');

  // Subroutine: serial_print_z (prints null-terminated flash string at Z = r31:r30)
  a.label('serial_print_z');
  a.lpmZPlus(16);
  a.tst(16);
  a.breq('serial_done');
  a.label('serial_wait');
  a.lds(17, UCSR0A);
  a.andi(17, 0x20); // UDRE0
  a.breq('serial_wait');
  a.sts(UDR0, 16);
  a.rjmp('serial_print_z');
  a.label('serial_done');
  a.ret();

  // Subroutine: delay_10ms (~160,000 cycles @ 16 MHz)
  // 5 cycles/iter * 32,000 (0x007D00) = 160,000 cycles = 10.00 ms
  a.label('delay_10ms');
  a.ldi(18, 0x00);
  a.ldi(19, 0x7d);
  a.ldi(20, 0x00);
  a.label('d10_loop');
  a.subi(18, 1);
  a.sbci(19, 0);
  a.sbci(20, 0);
  a.brne('d10_loop');
  a.ret();

  // Flash string table
  a.label('str_ready');
  a.asciiZ('Circuit Studio Ready\r\n');
  a.label('str_closed');
  a.asciiZ('SW: CLOSED\r\n');
  a.label('str_open');
  a.asciiZ('SW: OPEN\r\n');

  return a.toIntelHex();
}

export const BLINK_SAMPLE_HEX = buildBlinkHex();
export const STAGE3_DEMO_HEX = buildStage3DemoHex();
