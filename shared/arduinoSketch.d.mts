export interface SketchFile {
  name: string;
  text: string;
}

export const MAX_SKETCH_FILE_BYTES: number;
export const MAX_SKETCH_FILES: number;
export const SKETCH_SOURCE: RegExp;
export function sketchTextError(name: string, text: string): string | null;
export function sketchFilesError(files: readonly SketchFile[]): string | null;
export function sketchSourceNames(folderName: string, names: string[]): string[];
