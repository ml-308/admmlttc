export const VEHICLE_REVIEW_ROLE = 'vehicle-review';

export function normalizeDatabaseRole(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function canReviewVehicles(adm) {
  return ['adm', 'station'].includes(normalizeDatabaseRole(adm));
}
