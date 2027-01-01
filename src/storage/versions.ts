export interface VersionInfo {
  id: string;
  projectId: string;
  projectName: string;
  kind: 'checkpoint' | 'save' | 'backup';
  title: string;
  savedAt: string;
  parts: number;
  wires: number;
  bytes: number;
}

export const newestFirst = (a: VersionInfo, b: VersionInfo) => b.savedAt.localeCompare(a.savedAt);

/** Per document, retain the newest automatic snapshots within both limits.
 * Named checkpoints can only be deleted explicitly. */
export function expiredVersions(entries: VersionInfo[]) {
  let bytes = 0;
  return entries.filter((v) => v.kind !== 'checkpoint').sort(newestFirst)
    .filter((v, i) => (bytes += v.bytes) > 100 * 1024 * 1024 || i >= 20);
}
