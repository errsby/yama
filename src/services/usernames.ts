/**
 * Usernames: the public address of a profile (ymfm.pw/<username>). Shared by the server and the app,
 * so both apply the same rules.
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;

/** Lowercase letters, digits and underscores; starts with a letter or digit. */
const PATTERN = /^[a-z0-9][a-z0-9_]*$/;

/** Paths the site uses itself, and names that would mislead. A username can never be one of these. */
export const RESERVED_USERNAMES = new Set([
  'about', 'account', 'accounts', 'admin', 'administrator', 'api', 'app', 'assets', 'auth', 'blog', 'catalog',
  'credits', 'curator', 'deezer', 'discover', 'docs', 'explore', 'favicon', 'follow', 'followers', 'following',
  'friends', 'help', 'home', 'icon', 'index', 'library', 'live', 'local', 'login', 'logout', 'mail', 'manage', 'manifest',
  'me', 'media', 'moderator', 'new', 'news', 'null', 'official', 'privacy', 'profile', 'public', 'register',
  'reset', 'robots', 'root', 'search', 'security', 'settings', 'share', 'signin', 'signout', 'signup', 'sitemap',
  'staff', 'static', 'status', 'support', 'sw', 'system', 'terms', 'undefined', 'user', 'users', 'www', 'yama',
  'yamafm', 'ymfm',
]);

/** What the person typed, as it would be stored: trimmed, without a leading @, lowercase. */
export function normalizeUsername(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

/** What is wrong with a username, in words for the person choosing it, or '' when it can be used. */
export function usernameProblem(raw: unknown): string {
  const name = normalizeUsername(raw);
  if (!name) return 'Enter a username.';
  if (name.length < USERNAME_MIN) return `Use at least ${USERNAME_MIN} characters.`;
  if (name.length > USERNAME_MAX) return `Use at most ${USERNAME_MAX} characters.`;
  if (!PATTERN.test(name)) return 'Use only letters, numbers and underscores, starting with a letter or number.';
  if (name.includes('__')) return 'Use one underscore at a time.';
  if (RESERVED_USERNAMES.has(name)) return `“${name}” is reserved. Choose another.`;
  return '';
}

export const isValidUsername = (raw: unknown) => usernameProblem(raw) === '';

/** A valid username built from a name or email, before checking whether it is taken. */
export function usernameBase(source: string): string {
  let base = String(source || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/@.*$/, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, USERNAME_MAX);
  base = base.replace(/_+$/, '');
  if (base.length < USERNAME_MIN) base = (base + 'listener').slice(0, USERNAME_MAX);
  if (RESERVED_USERNAMES.has(base)) base = `${base}_fan`.slice(0, USERNAME_MAX);
  return base;
}

/** The first free username from `sources`, adding a number when needed. `taken` checks the store. */
export function pickUsername(sources: string[], taken: (name: string) => boolean): string {
  const bases = [...new Set(sources.filter(Boolean).map(usernameBase))];
  if (bases.length === 0) bases.push('listener');
  for (const base of bases) if (isValidUsername(base) && !taken(base)) return base;
  const base = bases[0]!;
  for (let n = 2; n < 100000; n++) {
    const suffix = String(n);
    const candidate = `${base.slice(0, USERNAME_MAX - suffix.length - 1).replace(/_+$/, '')}_${suffix}`;
    if (isValidUsername(candidate) && !taken(candidate)) return candidate;
  }
  throw new Error('No free username');
}

/** The username a profile path names (/err or /err/), or '' for any other path. */
export function usernameFromPath(pathname: string): string {
  const match = /^\/([^/]+)\/?$/.exec(pathname || '');
  let name = '';
  try {
    name = match?.[1] ? decodeURIComponent(match[1]).toLowerCase() : '';
  } catch {}
  return isValidUsername(name) ? name : '';
}
