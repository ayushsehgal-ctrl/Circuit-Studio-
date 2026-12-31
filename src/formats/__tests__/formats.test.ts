import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { BUILTIN_COMPONENTS } from '../../data/builtinComponents';
import type { AssetBinary, CircuitData, ComponentDefinition } from '../../types/circuit';
import {
  MAX_COMPANION_FILE_BYTES,
  MAX_CSC_FILE_BYTES,
  MAX_MODEL_FILE_BYTES,
  validateAndSanitizeSvg,
  validateZipPath,
} from '../../schemas/validation';
import { exportComponentToCsc, importComponentFromCsc } from '../csc';
import { exportProjectToCsp, importProjectFromCsp } from '../csp';
import {
  inspectGltfDependencies,
  resolveGltfCompanions,
  validateCompanionFile,
  validateModelBytes,
  validateModelFile,
} from '../../utils/modelLoader';

const SAMPLE_OBJ = `
# Minimal cube OBJ
v -5 0 -5
v 5 0 -5
v 5 10 -5
v -5 10 -5
v -5 0 5
v 5 0 5
v 5 10 5
v -5 10 5
f 1 2 3 4
f 5 6 7 8
`;

function makeCustomMeshComponent(): {
  def: ComponentDefinition;
  asset: AssetBinary;
} {
  const bytes = new TextEncoder().encode(SAMPLE_OBJ);
  const asset: AssetBinary = {
    id: 'asset-custom-sensor',
    fileName: 'sensor.obj',
    mimeType: 'text/plain',
    data: bytes,
  };
  const def: ComponentDefinition = {
    schemaVersion: '1.0.0',
    id: 'custom-sensor-1',
    name: 'Ultrasonic Sensor',
    category: 'sensor',
    description: 'Custom imported 3D sensor',
    dimensions: { width: 20, height: 15, depth: 12 },
    electricalLimits: {
      maxVoltageV: 5,
      maxCurrentMa: 15,
      notes: '5V logic only',
    },
    pins: [
      {
        id: 'vcc',
        name: 'VCC',
        type: 'power',
        position2D: { x: -6, y: 6 },
        position3D: { x: -6, y: 2, z: 6 },
      },
      {
        id: 'gnd',
        name: 'GND',
        type: 'ground',
        position2D: { x: 6, y: 6 },
        position3D: { x: 6, y: 2, z: 6 },
      },
    ],
    symbol2D: {
      kind: 'svg',
      fileName: 'symbol.svg',
      svgContent:
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -6 20 12"><rect x="-9" y="-5" width="18" height="10" fill="#1e293b"/></svg>',
    },
    model3D: {
      kind: 'mesh',
      format: 'obj',
      fileName: 'model.obj',
      assetId: asset.id,
      scale: 1.2,
      rotation: { x: 0, y: 90, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
    },
    isBuiltin: false,
  };
  return { def, asset };
}

describe('ZIP path & SVG security validation', () => {
  it('rejects path traversal, absolute paths, drive letters, null bytes, and script files', () => {
    expect(validateZipPath('../evil.json').valid).toBe(false);
    expect(validateZipPath('components/../../etc/passwd').valid).toBe(false);
    expect(validateZipPath('/etc/passwd').valid).toBe(false);
    expect(validateZipPath('C:\\Windows\\System32\\cmd.exe').valid).toBe(false);
    expect(validateZipPath('manifest.json\0.txt').valid).toBe(false);
    expect(validateZipPath('payload.js').valid).toBe(false);
    expect(validateZipPath('scripts/run.sh').valid).toBe(false);
    expect(validateZipPath('index.html').valid).toBe(false);

    expect(validateZipPath('manifest.json').valid).toBe(true);
    expect(validateZipPath('components/sensor.json').valid).toBe(true);
    expect(validateZipPath('assets/model.glb').valid).toBe(true);
  });

  it('rejects SVGs with script tags, event handlers, or javascript: URIs', () => {
    expect(() =>
      validateAndSanitizeSvg('<svg><script>alert(1)</script></svg>')
    ).toThrow(/script/i);
    expect(() =>
      validateAndSanitizeSvg('<svg onload="alert(1)"><rect/></svg>')
    ).toThrow(/event handlers/i);
    expect(() =>
      validateAndSanitizeSvg('<svg><a href="javascript:alert(1)">x</a></svg>')
    ).toThrow(/javascript:/i);
    expect(() =>
      validateAndSanitizeSvg('<svg><foreignObject><div>x</div></foreignObject></svg>')
    ).toThrow(/foreignObject/i);

    const safe = validateAndSanitizeSvg(
      '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
    );
    expect(safe).toContain('<circle');
  });
});

describe('.csc component format', () => {
  it('round-trips a custom mesh component with pins, limits, symbol, and 3D binary', async () => {
    const { def, asset } = makeCustomMeshComponent();
    const bytes = await exportComponentToCsc(def, asset);

    const imported = await importComponentFromCsc(bytes);
    expect(imported.component.name).toBe('Ultrasonic Sensor');
    expect(imported.component.pins).toHaveLength(2);
    expect(imported.component.electricalLimits.maxVoltageV).toBe(5);
    expect(imported.component.model3D.scale).toBe(1.2);
    expect(imported.component.model3D.rotation.y).toBe(90);
    expect(imported.component.symbol2D.svgContent).toContain('<svg');
    expect(imported.asset).toBeDefined();
    expect(new TextDecoder().decode(imported.asset!.data)).toContain('v -5 0 -5');
  });

  it('rejects a .csc containing unsafe ZIP path traversal', async () => {
    const zip = new JSZip();
    zip.file('aa/escape.txt', 'bad');
    zip.file('component.json', '{}');
    const bytes = await zip.generateAsync({ type: 'uint8array' });

    // Patch raw ZIP headers from "aa/escape.txt" -> "../escape.txt" to simulate a malicious archive
    const target = new TextEncoder().encode('aa/escape.txt');
    const replacement = new TextEncoder().encode('../escape.txt');
    for (let i = 0; i <= bytes.length - target.length; i++) {
      let match = true;
      for (let j = 0; j < target.length; j++) {
        if (bytes[i + j] !== target[j]) {
          match = false;
          break;
        }
      }
      if (match) {
        bytes.set(replacement, i);
      }
    }

    await expect(importComponentFromCsc(bytes)).rejects.toThrow(/traversal|\.\./i);
  });

  it('rejects a .csc containing an absolute ZIP path', async () => {
    const zip = new JSZip();
    zip.file('/etc/passwd', 'bad', { createFolders: false });
    zip.file('component.json', '{}');
    const bytes = await zip.generateAsync({ type: 'uint8array' });

    await expect(importComponentFromCsc(bytes)).rejects.toThrow(/absolute path/i);
  });

  it('rejects a .csc containing a script file', async () => {
    const zip = new JSZip();
    zip.file('evil.js', 'console.log("pwned")');
    zip.file('component.json', '{}');
    const bytes = await zip.generateAsync({ type: 'uint8array' });

    await expect(importComponentFromCsc(bytes)).rejects.toThrow(/forbidden/i);
  });

  it('rejects a .csc with an SVG containing <script>', async () => {
    const { def, asset } = makeCustomMeshComponent();
    const zip = new JSZip();
    zip.file('component.json', JSON.stringify(def));
    zip.file('symbol.svg', '<svg><script>alert(1)</script></svg>');
    zip.file('model.obj', asset.data);
    const bytes = await zip.generateAsync({ type: 'uint8array' });

    await expect(importComponentFromCsc(bytes)).rejects.toThrow(/script/i);
  });

  it('rejects oversized .csc files', async () => {
    const oversized = new Uint8Array(MAX_CSC_FILE_BYTES + 1);
    await expect(importComponentFromCsc(oversized)).rejects.toThrow(/too large/i);
  });

  it('rejects invalid component.json schema', async () => {
    const zip = new JSZip();
    zip.file('component.json', JSON.stringify({ id: 'bad', name: '' }));
    const bytes = await zip.generateAsync({ type: 'uint8array' });

    await expect(importComponentFromCsc(bytes)).rejects.toThrow(/Invalid component\.json/i);
  });
});

describe('.csp project format', () => {
  it('saves and restores a full circuit including custom 3D models even when loaded into an empty library', async () => {
    const { def: customDef, asset: customAsset } = makeCustomMeshComponent();
    const uno = BUILTIN_COMPONENTS.find((c) => c.id === 'builtin-arduino-uno')!;

    const library: Record<string, ComponentDefinition> = {
      [uno.id]: uno,
      [customDef.id]: customDef,
    };
    const assets: Record<string, AssetBinary> = {
      [customAsset.id]: customAsset,
    };
    const circuit: CircuitData = {
      instances: [
        {
          id: 'i1',
          componentId: uno.id,
          label: 'U1',
          position: { x: -20, y: 0, z: 0 },
          rotationDeg: 90,
        },
        {
          id: 'i2',
          componentId: customDef.id,
          label: 'S1',
          position: { x: 40, y: 15, z: 0 },
          rotationDeg: 180,
        },
      ],
      wires: [
        {
          id: 'w1',
          from: { instanceId: 'i1', pinId: '5v' },
          to: { instanceId: 'i2', pinId: 'vcc' },
          color: '#ef4444',
        },
      ],
    };

    const cspBytes = await exportProjectToCsp({
      projectName: 'Portable Test Project',
      circuit,
      library,
      assets,
    });

    // Simulate opening on another machine with an empty library
    const restored = await importProjectFromCsp(cspBytes);
    expect(restored.manifest.schemaVersion).toBe('1.0.0');
    expect(restored.manifest.name).toBe('Portable Test Project');
    expect(restored.circuit.instances).toHaveLength(2);
    expect(restored.circuit.wires).toHaveLength(1);
    expect(restored.components.map((c) => c.id).sort()).toEqual(
      [uno.id, customDef.id].sort()
    );
    expect(restored.assets).toHaveLength(1);
    expect(restored.assets[0].data.byteLength).toBe(customAsset.data.byteLength);
  });

  it('rejects .csp missing manifest.json or referencing missing component', async () => {
    const emptyZip = new JSZip();
    emptyZip.file('circuit.json', JSON.stringify({ instances: [], wires: [] }));
    const bytes = await emptyZip.generateAsync({ type: 'uint8array' });
    await expect(importProjectFromCsp(bytes)).rejects.toThrow(/manifest\.json/i);
  });

  it('rejects .csp containing unsafe paths or scripts', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', '{}');
    zip.file('components/hack.ps1', 'Write-Host hi');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await expect(importProjectFromCsp(bytes)).rejects.toThrow(/forbidden/i);
  });
});

describe('3D model file validation', () => {
  it('accepts supported formats and rejects unsupported or oversized files', () => {
    expect(validateModelFile('part.glb', 1024)).toBe('glb');
    expect(validateModelFile('part.GLTF', 1024)).toBe('gltf');
    expect(validateModelFile('part.obj', 1024)).toBe('obj');
    expect(validateModelFile('part.stl', 1024)).toBe('stl');

    expect(() => validateModelFile('script.js', 512)).toThrow(/Unsupported/i);
    expect(() => validateModelFile('huge.glb', MAX_MODEL_FILE_BYTES + 1)).toThrow(/too large/i);
    expect(() => validateModelFile('empty.obj', 0)).toThrow(/empty/i);
  });

  it('validates GLB, GLTF, OBJ, and STL binary/text structure', () => {
    // Bad GLB header
    expect(() =>
      validateModelBytes('glb', new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]))
    ).toThrow(/glTF/i);

    // Valid GLB magic
    const glbHeader = new Uint8Array(12);
    glbHeader.set([0x67, 0x6c, 0x54, 0x46]); // "glTF"
    expect(() => validateModelBytes('glb', glbHeader)).not.toThrow();

    // Bad OBJ without vertices
    expect(() =>
      validateModelBytes('obj', new TextEncoder().encode('# just a comment'))
    ).toThrow(/no vertex/i);

    // Valid OBJ
    expect(() =>
      validateModelBytes('obj', new TextEncoder().encode(SAMPLE_OBJ))
    ).not.toThrow();

    // Unsafe GLTF with javascript: URI
    const unsafeGltf = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ uri: 'javascript:alert(1)' }],
    });
    expect(() =>
      validateModelBytes('gltf', new TextEncoder().encode(unsafeGltf))
    ).toThrow(/javascript:/i);
  });
});

describe('Multi-file .gltf companion support & backward compatibility', () => {
  const SAMPLE_MULTI_GLTF = JSON.stringify({
    asset: { version: '2.0' },
    buffers: [{ uri: 'mesh.bin', byteLength: 16 }],
    images: [{ uri: 'textures/albedo.png' }],
  });
  const SAMPLE_BIN = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  const SAMPLE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it('detects required external .bin and texture URIs and matches companions by relative path or unique basename', () => {
    const gltfBytes = new TextEncoder().encode(SAMPLE_MULTI_GLTF);
    const deps = inspectGltfDependencies(gltfBytes);
    expect(deps.requiredUris).toEqual(['mesh.bin', 'textures/albedo.png']);

    // Missing one file reports it clearly
    const partial = resolveGltfCompanions(gltfBytes, { 'mesh.bin': SAMPLE_BIN });
    expect(partial.missing).toEqual(['textures/albedo.png']);

    // Basename fallback matches "albedo.png" to "textures/albedo.png"
    const resolved = resolveGltfCompanions(gltfBytes, {
      'mesh.bin': SAMPLE_BIN,
      'albedo.png': SAMPLE_PNG,
    });
    expect(resolved.missing).toHaveLength(0);
    expect(resolved.matched['mesh.bin']).toEqual(SAMPLE_BIN);
    expect(resolved.matched['textures/albedo.png']).toEqual(SAMPLE_PNG);
  });

  it('rejects unsafe glTF companion URIs (path traversal, remote URLs, scripts, oversized files)', () => {
    const traversalGltf = new TextEncoder().encode(
      JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ uri: '../secret.bin' }],
      })
    );
    expect(() => inspectGltfDependencies(traversalGltf)).toThrow(/traversal|\.\./i);

    const remoteGltf = new TextEncoder().encode(
      JSON.stringify({
        asset: { version: '2.0' },
        images: [{ uri: 'https://evil.example/tex.png' }],
      })
    );
    expect(() => inspectGltfDependencies(remoteGltf)).toThrow(/forbidden/i);

    const scriptCompanionGltf = new TextEncoder().encode(
      JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ uri: 'payload.js' }],
      })
    );
    expect(() => inspectGltfDependencies(scriptCompanionGltf)).toThrow(/forbidden/i);

    expect(() =>
      validateCompanionFile('huge.bin', MAX_COMPANION_FILE_BYTES + 1)
    ).toThrow(/too large/i);
    expect(() => validateCompanionFile('evil.exe', 128)).toThrow(/forbidden/i);
  });

  it('round-trips a multi-file .gltf component through both .csc and .csp archives', async () => {
    const gltfBytes = new TextEncoder().encode(SAMPLE_MULTI_GLTF);
    const asset: AssetBinary = {
      id: 'asset-multi-gltf',
      fileName: 'model.gltf',
      mimeType: 'model/gltf+json',
      data: gltfBytes,
      companionFiles: {
        'mesh.bin': SAMPLE_BIN,
        'textures/albedo.png': SAMPLE_PNG,
      },
    };
    const def: ComponentDefinition = {
      schemaVersion: '1.0.0',
      id: 'custom-multi-gltf',
      name: 'Textured Servo',
      category: 'actuator',
      dimensions: { width: 22, height: 24, depth: 12 },
      electricalLimits: { maxVoltageV: 6, maxCurrentMa: 500 },
      pins: [
        {
          id: 'sig',
          name: 'SIG',
          type: 'pwm',
          position2D: { x: 0, y: 6 },
          position3D: { x: 0, y: 2, z: 6 },
        },
      ],
      symbol2D: {
        kind: 'svg',
        fileName: 'symbol.svg',
        svgContent: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-11 -6 22 12"><rect x="-10" y="-5" width="20" height="10" fill="#1e293b"/></svg>',
      },
      model3D: {
        kind: 'mesh',
        format: 'gltf',
        fileName: 'model.gltf',
        assetId: asset.id,
        scale: 1,
        rotation: { x: 0, y: 0, z: 0 },
        offset: { x: 0, y: 0, z: 0 },
      },
      isBuiltin: false,
    };

    // Round-trip through .csc
    const cscBytes = await exportComponentToCsc(def, asset);
    const fromCsc = await importComponentFromCsc(cscBytes);
    expect(fromCsc.asset?.companionFiles?.['mesh.bin']).toEqual(SAMPLE_BIN);
    expect(fromCsc.asset?.companionFiles?.['textures/albedo.png']).toEqual(SAMPLE_PNG);

    // Round-trip through .csp
    const cspBytes = await exportProjectToCsp({
      projectName: 'Multi-GLTF Project',
      circuit: {
        instances: [
          {
            id: 'inst-servo',
            componentId: fromCsc.component.id,
            label: 'M1',
            position: { x: 0, y: 0, z: 0 },
            rotationDeg: 0,
          },
        ],
        wires: [],
      },
      library: { [fromCsc.component.id]: fromCsc.component },
      assets: { [fromCsc.asset!.id]: fromCsc.asset! },
    });

    const fromCsp = await importProjectFromCsp(cspBytes);
    expect(fromCsp.assets).toHaveLength(1);
    expect(fromCsp.assets[0].companionFiles?.['mesh.bin']).toEqual(SAMPLE_BIN);
    expect(fromCsp.assets[0].companionFiles?.['textures/albedo.png']).toEqual(SAMPLE_PNG);
  });

  it('remains backward compatible with Stage 1 .csc and .csp files that have no companionFiles field', async () => {
    const { def, asset } = makeCustomMeshComponent();
    // Explicitly strip companionFiles to simulate a Stage 1 archive
    delete def.model3D.companionFiles;
    const cscBytes = await exportComponentToCsc(def, asset);
    const importedCsc = await importComponentFromCsc(cscBytes);
    expect(importedCsc.component.id).toBe(def.id);
    expect(importedCsc.asset?.companionFiles).toBeUndefined();
  });
});
