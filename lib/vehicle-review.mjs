export const VEHICLE_REVIEW_ROLE = 'vehicle-review';

export function canReviewVehicles(adm) {
  return ['adm', 'admin'].includes(String(adm ?? '').trim().toLowerCase());
}
