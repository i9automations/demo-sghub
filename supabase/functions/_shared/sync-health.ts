/**
 * Minimal no-op sync health shim. The original helper persisted to a
 * `sync_health` table that doesn't exist in this project, so this variant
 * just tracks the object in memory and logs it. Safe to swap later when
 * the table is introduced.
 */

export interface SyncHealth {
  service: string;
  started_at: string;
  synced: number;
  errors: string[];
  metadata: Record<string, unknown>;
}

export function createSyncHealth(service: string): SyncHealth {
  return {
    service,
    started_at: new Date().toISOString(),
    synced: 0,
    errors: [],
    metadata: {},
  };
}

export async function logSyncHealth(health: SyncHealth): Promise<void> {
  console.log(`[sync-health:${health.service}]`, JSON.stringify({
    synced: health.synced,
    errors: health.errors,
    metadata: health.metadata,
  }));
}
