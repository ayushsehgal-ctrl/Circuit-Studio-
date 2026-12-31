import { z } from 'zod';

const key = 'circuit-studio-ide';
const schema = z.object({
  fontSize: z.number().int().min(10).max(24).catch(13),
  tabSize: z.union([z.literal(2), z.literal(4), z.literal(8)]).catch(2),
  lineNumbers: z.boolean().catch(true),
  wrap: z.boolean().catch(false),
  suggestions: z.boolean().catch(true),
  warnings: z.enum(['none', 'default', 'more', 'all']).catch('none'),
  verbose: z.boolean().catch(false),
  lineEnding: z.enum(['none', 'lf', 'cr', 'crlf']).catch('lf'),
});

export type IdePreferences = z.infer<typeof schema>;
export const DEFAULT_PREFERENCES = schema.parse({});
export const LINE_ENDINGS = { none: '', lf: '\n', cr: '\r', crlf: '\r\n' };

// These are device settings. A project cannot change how the IDE or CLI is configured.
export function readIdePreferences(): IdePreferences {
  try {
    return schema.parse(JSON.parse(localStorage.getItem(key) ?? '{}'));
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function saveIdePreferences(settings: IdePreferences) {
  localStorage.setItem(key, JSON.stringify(schema.parse(settings)));
}
