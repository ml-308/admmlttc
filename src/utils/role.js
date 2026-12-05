import { normalizeDatabaseRole } from '../../lib/vehicle-review.mjs';

const ROLE_ADMIN = { key: 'admin', text: '管理员', className: 'role-badge role-admin' };
const ROLE_STATION = { key: 'station', text: '站长', className: 'role-badge role-station' };
const ROLE_USER = { key: 'user', text: '普通用户', className: 'role-badge role-user' };

export function getRoleInfo(adm) {
  const value = normalizeDatabaseRole(adm);
  if (value === 'adm') return ROLE_ADMIN;
  if (value === 'station') return ROLE_STATION;
  return ROLE_USER;
}
