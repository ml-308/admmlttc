/**
 * Delete resolved timetable and vehicle reports after the three-day retention period.
 * Pages Functions do not expose a scheduled-event handler, so this is invoked by
 * report-list requests. Missing optional tables/columns must not break listing.
 */
const RETENTION_MS = 3 * 24 * 60 * 60 * 1000;

export async function cleanupResolvedReports(db, now = Date.now()) {
  const cutoff = new Date(now - RETENTION_MS).toISOString();
  const tables = [
    ['TIMETABLE_REPORT', 'RESOLVEDTIME'],
    ['VEHICLE_REPORT', 'RESOLVEDTIME'],
  ];
  const results = {};

  for (const [table, completedAt] of tables) {
    try {
      const result = await db.prepare(
        `DELETE FROM ${table} WHERE STATUS = 'resolved' AND ${completedAt} IS NOT NULL AND ${completedAt} <= ?`,
      ).bind(cutoff).run();
      results[table] = result.meta?.changes ?? 0;
    } catch (error) {
      // Either report table may be an optional migration in this deployment.
      console.warn(`Resolved report cleanup skipped for ${table}:`, error?.name || 'query failed');
      results[table] = null;
    }
  }

  return results;
}
