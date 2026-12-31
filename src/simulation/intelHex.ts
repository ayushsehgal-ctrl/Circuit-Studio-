export const ATMEGA328P_FLASH_BYTES = 32 * 1024; // 32 KB flash (16K 16-bit words)

export interface ParsedIntelHex {
  /** Program memory as 16-bit little-endian AVR instruction words (16384 words = 32 KB) */
  progMem: Uint16Array;
  /** Number of program bytes written */
  byteCount: number;
  /** Highest written byte address + 1 */
  maxAddress: number;
}

/**
 * Parses an Intel HEX string into ATmega328P program memory.
 * Supports record types:
 *  - 00: Data
 *  - 01: End of File
 *  - 02: Extended Segment Address
 *  - 04: Extended Linear Address
 *  - 03 / 05: Start address records (ignored)
 * Validates record format, byte count, checksum, and flash bounds.
 */
export function parseIntelHex(hexText: string): ParsedIntelHex {
  const bytes = new Uint8Array(ATMEGA328P_FLASH_BYTES);
  const lines = hexText.split(/\r?\n/);

  let upperAddress = 0;
  let byteCount = 0;
  let maxAddress = 0;
  let sawEof = false;
  let recordCount = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx].trim();
    if (!line) continue;

    if (!line.startsWith(':')) {
      throw new Error(`Invalid Intel HEX at line ${lineIdx + 1}: record must start with ":".`);
    }

    const hexPayload = line.slice(1);
    if (hexPayload.length < 10 || hexPayload.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hexPayload)) {
      throw new Error(`Invalid Intel HEX at line ${lineIdx + 1}: malformed hex record.`);
    }

    const len = parseInt(hexPayload.slice(0, 2), 16);
    const addr = parseInt(hexPayload.slice(2, 6), 16);
    const recordType = parseInt(hexPayload.slice(6, 8), 16);
    const expectedHexLen = (len + 5) * 2;

    if (hexPayload.length !== expectedHexLen) {
      throw new Error(
        `Invalid Intel HEX at line ${lineIdx + 1}: length mismatch (expected ${len} data bytes).`
      );
    }

    // Verify 2's-complement checksum across all bytes including checksum byte -> sum & 0xff === 0
    let sum = 0;
    for (let i = 0; i < hexPayload.length; i += 2) {
      sum = (sum + parseInt(hexPayload.slice(i, i + 2), 16)) & 0xff;
    }
    if (sum !== 0) {
      throw new Error(`Invalid Intel HEX at line ${lineIdx + 1}: checksum mismatch.`);
    }

    recordCount += 1;

    if (recordType === 0x00) {
      const baseAddr = upperAddress + addr;
      if (baseAddr + len > ATMEGA328P_FLASH_BYTES) {
        throw new Error(
          `Intel HEX exceeds ATmega328P 32 KB flash limit at address 0x${(baseAddr + len).toString(16)}.`
        );
      }
      for (let i = 0; i < len; i++) {
        const b = parseInt(hexPayload.slice(8 + i * 2, 10 + i * 2), 16);
        bytes[baseAddr + i] = b;
      }
      byteCount += len;
      if (baseAddr + len > maxAddress) {
        maxAddress = baseAddr + len;
      }
    } else if (recordType === 0x01) {
      sawEof = true;
      break;
    } else if (recordType === 0x02) {
      if (len !== 2) {
        throw new Error(`Invalid Intel HEX at line ${lineIdx + 1}: bad extended segment record.`);
      }
      upperAddress = parseInt(hexPayload.slice(8, 12), 16) << 4;
    } else if (recordType === 0x04) {
      if (len !== 2) {
        throw new Error(`Invalid Intel HEX at line ${lineIdx + 1}: bad extended linear record.`);
      }
      upperAddress = parseInt(hexPayload.slice(8, 12), 16) << 16;
    } else if (recordType === 0x03 || recordType === 0x05) {
      // Start Segment / Linear Address record — safe to ignore for AVR
    } else {
      throw new Error(
        `Unsupported Intel HEX record type 0x${recordType.toString(16).padStart(2, '0')} at line ${lineIdx + 1}.`
      );
    }
  }

  if (recordCount === 0 || !sawEof) {
    throw new Error('Invalid Intel HEX: missing EOF (:00000001FF) record.');
  }

  // Convert little-endian byte array to 16-bit AVR instruction words
  const progMem = new Uint16Array(bytes.buffer, bytes.byteOffset, ATMEGA328P_FLASH_BYTES / 2);
  return { progMem, byteCount, maxAddress };
}

/**
 * Encodes raw AVR program bytes into standard Intel HEX format.
 */
export function encodeIntelHex(programBytes: Uint8Array, bytesPerLine = 16): string {
  const lines: string[] = [];
  for (let addr = 0; addr < programBytes.length; addr += bytesPerLine) {
    const slice = programBytes.subarray(addr, Math.min(addr + bytesPerLine, programBytes.length));
    const len = slice.length;
    const addrHi = (addr >> 8) & 0xff;
    const addrLo = addr & 0xff;
    let sum = len + addrHi + addrLo;
    let dataHex = '';
    for (let i = 0; i < len; i++) {
      sum += slice[i];
      dataHex += slice[i].toString(16).padStart(2, '0').toUpperCase();
    }
    const checksum = (-sum) & 0xff;
    lines.push(
      `:${len.toString(16).padStart(2, '0').toUpperCase()}${addr
        .toString(16)
        .padStart(4, '0')
        .toUpperCase()}00${dataHex}${checksum.toString(16).padStart(2, '0').toUpperCase()}`
    );
  }
  lines.push(':00000001FF');
  return lines.join('\n') + '\n';
}
