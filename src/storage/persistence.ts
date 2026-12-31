import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import type {
  AssetBinary,
  AutosaveSnapshot,
  ComponentDefinition,
} from '../types/circuit';
import {
  CircuitDataSchema,
  ComponentDefinitionSchema,
} from '../schemas/validation';

const DB_NAME = 'circuit-studio-db';
const DB_VERSION = 1;
const AUTOSAVE_KEY = 'latest';

interface CircuitStudioDB extends DBSchema {
  customComponents: {
    key: string;
    value: ComponentDefinition;
  };
  customAssets: {
    key: string;
    value: AssetBinary;
  };
  autosave: {
    key: string;
    value: AutosaveSnapshot;
  };
}

export interface PersistenceBackend {
  loadCustomLibrary(): Promise<{
    components: ComponentDefinition[];
    assets: AssetBinary[];
  }>;
  saveCustomComponent(
    def: ComponentDefinition,
    asset?: AssetBinary
  ): Promise<void>;
  deleteCustomComponent(componentId: string, assetId?: string): Promise<void>;
  clearCustomLibrary(): Promise<void>;
  saveAutosave(snapshot: AutosaveSnapshot): Promise<void>;
  loadAutosave(): Promise<AutosaveSnapshot | null>;
  clearAutosave(): Promise<void>;
}

let dbPromise: Promise<IDBPDatabase<CircuitStudioDB>> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function getDb(): Promise<IDBPDatabase<CircuitStudioDB>> | null {
  if (!isIndexedDbAvailable()) return null;
  if (!dbPromise) {
    dbPromise = openDB<CircuitStudioDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('customComponents')) {
          db.createObjectStore('customComponents', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('customAssets')) {
          db.createObjectStore('customAssets', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('autosave')) {
          db.createObjectStore('autosave');
        }
      },
    });
  }
  return dbPromise;
}

/**
 * Re-normalizes Uint8Array fields after IndexedDB structured cloning across realms.
 */
function normalizeAsset(raw: AssetBinary): AssetBinary {
  const data = raw.data instanceof Uint8Array ? raw.data : new Uint8Array(raw.data);
  let companionFiles: Record<string, Uint8Array> | undefined;
  if (raw.companionFiles) {
    companionFiles = {};
    for (const [k, v] of Object.entries(raw.companionFiles)) {
      companionFiles[k] = v instanceof Uint8Array ? v : new Uint8Array(v);
    }
  }
  return {
    id: raw.id,
    fileName: raw.fileName,
    mimeType: raw.mimeType,
    data,
    ...(companionFiles ? { companionFiles } : {}),
  };
}

export const indexedDbPersistence: PersistenceBackend = {
  async loadCustomLibrary() {
    const db = await getDb();
    if (!db) return { components: [], assets: [] };

    const rawComponents = await db.getAll('customComponents');
    const rawAssets = await db.getAll('customAssets');

    const components: ComponentDefinition[] = [];
    for (const item of rawComponents) {
      const parsed = ComponentDefinitionSchema.safeParse(item);
      if (parsed.success) {
        components.push({ ...parsed.data, isBuiltin: false });
      }
    }

    const assets = rawAssets.map(normalizeAsset);
    return { components, assets };
  },

  async saveCustomComponent(def, asset) {
    if (def.isBuiltin) return;
    const db = await getDb();
    if (!db) return;

    const tx = db.transaction(['customComponents', 'customAssets'], 'readwrite');
    await tx.objectStore('customComponents').put({ ...def, isBuiltin: false });
    if (asset) {
      await tx.objectStore('customAssets').put(normalizeAsset(asset));
    }
    await tx.done;
  },

  async deleteCustomComponent(componentId, assetId) {
    const db = await getDb();
    if (!db) return;

    const tx = db.transaction(['customComponents', 'customAssets'], 'readwrite');
    await tx.objectStore('customComponents').delete(componentId);
    if (assetId) {
      await tx.objectStore('customAssets').delete(assetId);
    }
    await tx.done;
  },

  async clearCustomLibrary() {
    const db = await getDb();
    if (!db) return;

    const tx = db.transaction(['customComponents', 'customAssets'], 'readwrite');
    await tx.objectStore('customComponents').clear();
    await tx.objectStore('customAssets').clear();
    await tx.done;
  },

  async saveAutosave(snapshot) {
    const db = await getDb();
    if (!db) return;

    const normalized: AutosaveSnapshot = {
      ...snapshot,
      assets: snapshot.assets.map(normalizeAsset),
    };
    await db.put('autosave', normalized, AUTOSAVE_KEY);
  },

  async loadAutosave() {
    const db = await getDb();
    if (!db) return null;

    const raw = await db.get('autosave', AUTOSAVE_KEY);
    if (!raw) return null;

    const circuitCheck = CircuitDataSchema.safeParse(raw.circuit);
    if (!circuitCheck.success) return null;

    const validComponents: ComponentDefinition[] = [];
    for (const comp of raw.components ?? []) {
      const parsed = ComponentDefinitionSchema.safeParse(comp);
      if (parsed.success) {
        validComponents.push(parsed.data);
      }
    }

    return {
      schemaVersion: '1.0.0',
      projectName: raw.projectName || 'Untitled Circuit',
      createdAt: raw.createdAt || new Date().toISOString(),
      savedAt: raw.savedAt || new Date().toISOString(),
      circuit: circuitCheck.data,
      components: validComponents,
      assets: (raw.assets ?? []).map(normalizeAsset),
    };
  },

  async clearAutosave() {
    const db = await getDb();
    if (!db) return;
    await db.delete('autosave', AUTOSAVE_KEY);
  },
};

/**
 * In-memory implementation of PersistenceBackend for deterministic tests.
 */
export function createMemoryPersistence(): PersistenceBackend {
  const components = new Map<string, ComponentDefinition>();
  const assets = new Map<string, AssetBinary>();
  let autosave: AutosaveSnapshot | null = null;

  return {
    async loadCustomLibrary() {
      return {
        components: Array.from(components.values()).map((c) => structuredClone(c)),
        assets: Array.from(assets.values()).map((a) => normalizeAsset(structuredClone(a))),
      };
    },
    async saveCustomComponent(def, asset) {
      if (def.isBuiltin) return;
      components.set(def.id, structuredClone({ ...def, isBuiltin: false }));
      if (asset) {
        assets.set(asset.id, normalizeAsset(structuredClone(asset)));
      }
    },
    async deleteCustomComponent(componentId, assetId) {
      components.delete(componentId);
      if (assetId) assets.delete(assetId);
    },
    async clearCustomLibrary() {
      components.clear();
      assets.clear();
    },
    async saveAutosave(snapshot) {
      autosave = structuredClone(snapshot);
    },
    async loadAutosave() {
      return autosave ? structuredClone(autosave) : null;
    },
    async clearAutosave() {
      autosave = null;
    },
  };
}
