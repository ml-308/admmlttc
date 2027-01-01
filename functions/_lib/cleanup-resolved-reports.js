/**
 * Delete resolved timetable and vehicle reports after the three-day retention period.
 * Pages Functions do not expose a scheduled-event handler, so this is invoked by
 * report-list requests. Missing optional tables/columns must not break listing.
 */
const RETENTION_MS = 3 * 24 * 60 * 60 * 1000;

export async function cleanupResolvedReports(db, now = Date.now()) {
  const cutoff = new Date(now - RETENTION_MS).toISOString();
  const tables = [
    { name: 'TIMETABLE_REPORT', predicate: "STATUS = 'resolved' AND RESOLVEDTIME IS NOT NULL AND RESOLVEDTIME <= ?" },
    { name: 'VEHICLE_REPORT', predicate: "STATUS = 'resolved' AND WORKFLOW_STATUS IN ('completed', 'dismissed') AND RESOLVEDTIME IS NOT NULL AND RESOLVEDTIME <= ?" },
  ];
  const results = {};

  for (const { name, predicate } of tables) {
    try {
      const result = await db.prepare(`DELETE FROM ${name} WHERE ${predicate}`).bind(cutoff).run();
      results[name] = result.meta?.changes ?? 0;
    } catch (error) {
      // Either report table may be an optional migration in this deployment.
      console.warn(`Resolved report cleanup skipped for ${name}:`, error?.name || 'query failed');
      results[name] = null;
    }
  }

  return results;
}
