import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import { expiredVersions, newestFirst, type VersionInfo } from './versions';
import type {
  AssetBinary,
  AutosaveSnapshot,
  ComponentDefinition,
} from '../types/circuit';
import {
  CircuitDataSchema,
  ComponentDefinitionSchema,
  ProjectIdSchema,
} from '../schemas/validation';

const DB_NAME = 'circuit-studio-db';
const DB_VERSION = 3;
const AUTOSAVE_KEY = 'latest';

export interface BlockInfo {
  id: string;
  name: string;
  parts: number;
  wires: number;
}

interface CircuitStudioDB extends DBSchema {
  versionIndex: { key: [string, string]; value: VersionInfo; indexes: { project: string } };
  versionArchives: { key: [string, string]; value: Uint8Array };
  blockIndex: { key: string; value: BlockInfo };
  blockArchives: { key: string; value: Uint8Array };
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
  listVersions(projectId?: string): Promise<VersionInfo[]>;
  saveVersion(info: VersionInfo, data: Uint8Array): Promise<void>;
  getVersion(info: VersionInfo): Promise<Uint8Array | undefined>;
  deleteVersion(info: VersionInfo): Promise<void>;
  listBlocks(): Promise<BlockInfo[]>;
  saveBlock(info: BlockInfo, data: Uint8Array): Promise<void>;
  getBlock(id: string): Promise<Uint8Array | undefined>;
  deleteBlock(id: string): Promise<void>;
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
        // Keep project-sized archives out of the startup read. The index and bytes are committed together.
        if (!db.objectStoreNames.contains('versionIndex')) {
          db.createObjectStore('versionIndex', { keyPath: ['projectId', 'id'] }).createIndex('project', 'projectId');
          db.createObjectStore('versionArchives');
        }
        if (!db.objectStoreNames.contains('blockIndex')) {
          db.createObjectStore('blockIndex', { keyPath: 'id' });
          db.createObjectStore('blockArchives');
        }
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
      blocking() {
        void dbPromise?.then((db) => db.close());
        dbPromise = null;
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
  async listVersions(projectId) {
    const db = await getDb();
    if (!db) throw new Error('Local storage is unavailable.');
    const entries = projectId ? await db.getAllFromIndex('versionIndex', 'project', projectId) : await db.getAll('versionIndex');
    return entries.sort(newestFirst);
  },
  async saveVersion(info, data) {
    const db = await getDb();
    if (!db) throw new Error('Local storage is unavailable.');
    const tx = db.transaction(['versionIndex', 'versionArchives'], 'readwrite');
    const index = tx.objectStore('versionIndex');
    const archives = tx.objectStore('versionArchives');
    const existing = await index.index('project').getAll(info.projectId);
    const expired = expiredVersions([info, ...existing]);
    await Promise.all([
      ...expired.flatMap((v) => [index.delete([v.projectId, v.id]), archives.delete([v.projectId, v.id])]),
      index.add(info), archives.add(data, [info.projectId, info.id]), tx.done,
    ]);
  },
  async getVersion({ projectId, id }) {
    const db = await getDb();
    return db?.get('versionArchives', [projectId, id]);
  },
  async deleteVersion({ projectId, id }) {
    const db = await getDb();
    if (!db) throw new Error('Local storage is unavailable.');
    const tx = db.transaction(['versionIndex', 'versionArchives'], 'readwrite');
    await Promise.all([tx.objectStore('versionIndex').delete([projectId, id]),
      tx.objectStore('versionArchives').delete([projectId, id]), tx.done]);
  },
  async listBlocks() {
    const db = await getDb();
    return db ? db.getAll('blockIndex') : [];
  },
  async saveBlock(info, data) {
    const db = await getDb();
    if (!db) throw new Error('Local storage is unavailable.');
    const tx = db.transaction(['blockIndex', 'blockArchives'], 'readwrite');
    await Promise.all([tx.objectStore('blockIndex').add(info), tx.objectStore('blockArchives').add(data, info.id), tx.done]);
  },
  async getBlock(id) {
    const db = await getDb();
    return db?.get('blockArchives', id);
  },
  async deleteBlock(id) {
    const db = await getDb();
    if (!db) throw new Error('Local storage is unavailable.');
    const tx = db.transaction(['blockIndex', 'blockArchives'], 'readwrite');
    await Promise.all([tx.objectStore('blockIndex').delete(id), tx.objectStore('blockArchives').delete(id), tx.done]);
  },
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
      projectId: ProjectIdSchema.safeParse(raw.projectId).data,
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
  const versions = new Map<string, { info: VersionInfo; data: Uint8Array }>();
  const key = (v: VersionInfo) => JSON.stringify([v.projectId, v.id]);
  const components = new Map<string, ComponentDefinition>();
  const assets = new Map<string, AssetBinary>();
  const blocks = new Map<string, { info: BlockInfo; data: Uint8Array }>();
  let autosave: AutosaveSnapshot | null = null;

  return {
    async listVersions(projectId) {
      return Array.from(versions.values(), (v) => ({ ...v.info }))
        .filter((v) => !projectId || v.projectId === projectId).sort(newestFirst);
    },
    async saveVersion(info, data) {
      if (versions.has(key(info))) throw new Error('Duplicate snapshot.');
      const existing = Array.from(versions.values(), (v) => v.info).filter((v) => v.projectId === info.projectId);
      for (const v of expiredVersions([info, ...existing])) versions.delete(key(v));
      versions.set(key(info), { info: { ...info }, data: data.slice() });
    },
    async getVersion(info) { return versions.get(key(info))?.data.slice(); },
    async deleteVersion(info) { versions.delete(key(info)); },
    async listBlocks() { return Array.from(blocks.values(), (b) => ({ ...b.info })); },
    async saveBlock(info, data) {
      if (blocks.has(info.id)) throw new Error('Duplicate block.');
      blocks.set(info.id, { info: { ...info }, data: data.slice() });
    },
    async getBlock(id) { return blocks.get(id)?.data.slice(); },
    async deleteBlock(id) { blocks.delete(id); },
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
