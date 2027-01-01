import { expect, it } from 'vitest';
import { addAvrVariables } from '../../../electron/avrVariables.cjs';
import { AvrDebugger } from '../avrDebugger';
import { AvrRunner } from '../avrRunner';
import { BLINK_SAMPLE_HEX } from '../avrSampleHex';

it('watches signed SRAM, floats and register/stack locals only inside their DWARF ranges', () => {
  const info = addAvrVariables({
    sites: [{ address: 0x20, end: 0x30, name: 'Watch.ino', line: 4, fn: 'sample' }],
    globals: [{ name: 'count', address: 0x100, size: 2 }, { name: 'ratio', address: 0x102, size: 4 }],
  }, `
 <1><10>: Abbrev Number: 1 (DW_TAG_base_type)
  <11> DW_AT_byte_size : 2
  <12> DW_AT_encoding : 5 (signed)
 <1><13>: Abbrev Number: 2 (DW_TAG_volatile_type)
  <14> DW_AT_type : <0x10>
 <1><18>: Abbrev Number: 1 (DW_TAG_base_type)
  <19> DW_AT_byte_size : 4
  <1a> DW_AT_encoding : 4 (float)
 <1><20>: Abbrev Number: 3 (DW_TAG_variable)
  <21> DW_AT_name : count
  <22> DW_AT_type : <0x13>
  <26> DW_AT_location : 5 byte block: 3 0 1 80 0 (DW_OP_addr: 800100)
 <1><30>: Abbrev Number: 3 (DW_TAG_variable)
  <31> DW_AT_name : ratio
  <32> DW_AT_type : <0x18>
  <36> DW_AT_location : 5 byte block: 3 2 1 80 0 (DW_OP_addr: 800102)
 <1><40>: Abbrev Number: 4 (DW_TAG_subprogram)
  <41> DW_AT_low_pc : 0x20
  <45> DW_AT_high_pc : 0x30
  <49> DW_AT_frame_base : 3 byte block: 92 20 2 (DW_OP_bregx: 32 (r32) 2)
 <2><51>: Abbrev Number: 5 (DW_TAG_formal_parameter)
  <52> DW_AT_name : (indirect string, offset: 0x27): input
  <56> DW_AT_type : <0x10>
  <5a> DW_AT_location : 0x22 (location list)
 <2><60>: Abbrev Number: 3 (DW_TAG_variable)
  <61> DW_AT_name : cache
  <65> DW_AT_type : <0x10>
  <69> DW_AT_location : 2 byte block: 91 7f (DW_OP_fbreg: -1)
 00000022 00000020 00000024 (DW_OP_reg24 (r24); DW_OP_piece: 1; DW_OP_reg25 (r25); DW_OP_piece: 1)
 00000032 00000024 00000030 (DW_OP_GNU_entry_value: (DW_OP_reg24 (r24)); DW_OP_stack_value)
 00000040 <End of list>`);
  const runner = new AvrRunner(BLINK_SAMPLE_HEX);
  const session = new AvrDebugger(runner, info);
  runner.cpu.pc = 0x10;
  runner.cpu.SP = 0x820;
  const data = new DataView(runner.cpu.data.buffer);
  data.setInt16(0x100, -123, true);
  data.setFloat32(0x102, 1.5, true);
  data.setInt16(24, -3, true);
  data.setInt16(0x821, 456, true);
  const values = () => Object.fromEntries(session.snapshot().variables.map((v) => [v.name, v.value]));
  expect(values()).toEqual({ count: '-123', ratio: '1.5', input: '-3', cache: '456' });
  runner.cpu.pc = 0x12;
  expect(values()).not.toHaveProperty('input');
  runner.cpu.pc = 0x18;
  expect(values()).toEqual({ count: '-123', ratio: '1.5' });
});
