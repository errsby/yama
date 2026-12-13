/**
 * Site roles, shared by server and client.
 *
 * Every account has exactly one role. `user` is an ordinary account with no service role.
 * What each service role may do has not been decided yet: the only gates today are account
 * management (Administrator) and the curator panel (Curator, Administrator), both in
 * server/authContext.ts. Add new permission checks there.
 */

export type ServiceRole = 'administrator' | 'curator' | 'elevated';
export type UserRole = ServiceRole | 'user';

export interface RoleInfo {
  id: UserRole;
  label: string;
  description: string;
}

/** Most to least trusted. */
export const ROLES: readonly RoleInfo[] = [
  { id: 'administrator', label: 'Administrator', description: 'Manages accounts and roles.' },
  { id: 'curator', label: 'Curator', description: 'Can open the curator panel when it requires sign-in.' },
  { id: 'elevated', label: 'Elevated', description: 'Basic, low-trust role. Grants nothing yet.' },
  { id: 'user', label: 'No role', description: 'An ordinary account.' },
];

/** Strict: for validating input. */
export function isUserRole(raw: unknown): raw is UserRole {
  return ROLES.some((r) => r.id === raw);
}

/** Lenient: for stored values. `admin` is the pre-012 name; anything unknown gets no role. */
export function parseRole(raw: unknown): UserRole {
  if (raw === 'admin') return 'administrator';
  return isUserRole(raw) ? raw : 'user';
}

export function roleLabel(raw: unknown): string {
  const role = parseRole(raw);
  return ROLES.find((r) => r.id === role)?.label ?? 'No role';
}
