/**
 * Smart healing switches. Environment variables win over settings (the settings table, changed by
 * `bun run heal ...`), so an operator can always stop it from the service file.
 *
 *   HEAL_DISABLED=true          kill switch: no jobs run and nothing is queued (answers come from stored data)
 *   HEAL_DRY_RUN=true           jobs resolve and validate, and log what they would change, but write nothing
 *   HEAL_CATALOG_WRITES=true    allow writes to the shared catalogue (default off: those jobs are held)
 */
import { getSetting, setSetting } from '../db';

const env = (name: string): boolean | null => {
  const v = process.env[name];
  if (v === undefined || v === '') return null;
  return v === 'true' || v === '1';
};
const setting = (key: string): boolean | null => {
  try {
    const v = getSetting(key);
    return v === null ? null : v === 'true';
  } catch {
    return null;
  }
};

export function healEnabled(): boolean {
  if (env('HEAL_DISABLED') === true || process.env.DISABLE_ART_JOBS === 'true') return false;
  return setting('heal_enabled') ?? true;
}

export function healDryRun(): boolean {
  return env('HEAL_DRY_RUN') ?? setting('heal_dry_run') ?? false;
}

export function catalogWritesAllowed(): boolean {
  return env('HEAL_CATALOG_WRITES') ?? setting('heal_catalog_writes') ?? false;
}

export function setHealSetting(key: 'heal_enabled' | 'heal_dry_run' | 'heal_catalog_writes', on: boolean): void {
  setSetting(key, on ? 'true' : 'false');
}

export function healConfig() {
  return { enabled: healEnabled(), dryRun: healDryRun(), catalogWrites: catalogWritesAllowed() };
}

/** Which switches the server's environment fixes (a setting cannot change those). */
export function healEnvLocks() {
  const killed = env('HEAL_DISABLED') === true || process.env.DISABLE_ART_JOBS === 'true';
  return { enabled: killed, dryRun: env('HEAL_DRY_RUN') !== null, catalogWrites: env('HEAL_CATALOG_WRITES') !== null };
}
