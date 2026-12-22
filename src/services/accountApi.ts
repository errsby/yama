import { API_BASE } from '../api';
import type { AuthUserInfo, LocalProfileData } from '../types';
import type { UserRole } from './roles';

export interface AccountSession {
  id: string;
  current: boolean;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface ManagedAccount {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  role: UserRole;
  status: 'active' | 'suspended';
  hasPassword: boolean;
  sessions: number;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AccountOverview {
  accounts: ManagedAccount[];
  registrationOpen: boolean;
}

export interface AccountEvent {
  id: number;
  action: string;
  detail: string;
  ip: string;
  createdAt: string;
  userId: string;
  userName: string | null;
  actorId: string | null;
  actorName: string | null;
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    credentials: 'include',
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || 'The server did not answer. Try again.');
  return data as T;
}

const account = (id: string) => `/admin/accounts/${encodeURIComponent(id)}`;

export const accountApi = {
  sessions: () => call<{ sessions: AccountSession[] }>('/auth/sessions'),
  revokeSession: (id: string) => call(`/auth/sessions/${encodeURIComponent(id)}`, 'DELETE'),
  revokeOtherSessions: () => call<{ revoked: number }>('/auth/sessions/revoke-others', 'POST'),
  changePassword: (currentPassword: string, newPassword: string) =>
    call('/auth/password', 'POST', { currentPassword, newPassword }),
  changeEmail: (email: string, password: string) =>
    call<{ email: string }>('/auth/email', 'POST', { email, password }),
  /** Removes the account and everything it owns, and signs this device out. */
  deleteAccount: (password: string) => call<{ success: true }>('/auth/account', 'DELETE', { password }),

  accounts: () => call<AccountOverview>('/admin/accounts'),
  createAccount: (params: { email: string; displayName: string; role: UserRole; password: string }) =>
    call<AccountOverview & { id: string }>('/admin/accounts', 'POST', params),
  updateAccount: (id: string, patch: { role?: UserRole; status?: 'active' | 'suspended' }) =>
    call<AccountOverview>(account(id), 'PATCH', patch),
  setPassword: (id: string, password: string) => call<AccountOverview>(`${account(id)}/password`, 'POST', { password }),
  signOutAccount: (id: string) => call<AccountOverview>(`${account(id)}/sign-out`, 'POST'),
  setRegistrationOpen: (open: boolean) => call<AccountOverview>('/admin/registration', 'PUT', { open }),
  events: () => call<{ events: AccountEvent[] }>('/admin/events'),
};
