export const MAX_FQBN_LENGTH: number;
export function boardId(fqbn: string): string;
export function boardOptions(fqbn: string): Map<string, string>;
export function checkFqbn(fqbn: string): void;
export function withBoardOption(fqbn: string, key: string, value: string): string;
