/**
 * Accounts from the command line. This is how the first administrator is made, and the way back in
 * if every administrator is locked out.
 *
 *   bun run accounts list
 *   bun run accounts role <email> administrator|curator|elevated|user
 *   bun run accounts password <email>     asks for a new password and signs them out everywhere
 */
import { findAccountIdByEmail, listAccounts, setAccountRole, setPasswordAsAdministrator } from './accounts';
import { db } from './db';
import { roleLabel } from '../src/services/roles';

const [command, email = '', role] = process.argv.slice(2);
const cli = { actorId: null, ip: 'command line' };

function accountId(): string {
  const id = findAccountIdByEmail(email);
  if (!id) throw new Error(`No account with the email "${email}"`);
  return id;
}

try {
  const migrated = db.query("SELECT 1 FROM sqlite_master WHERE name = 'account_events'").get();
  if (!migrated) throw new Error('The database is not up to date. Restart the server (or run: bun run migrate) first.');

  if (command === 'list') {
    for (const a of listAccounts()) {
      console.log(`${a.email}\t${a.displayName}\t${roleLabel(a.role)}\t${a.status}`);
    }
  } else if (command === 'role' && email && role) {
    setAccountRole(accountId(), role, cli);
    console.log(`${email} is now: ${roleLabel(role)}`);
  } else if (command === 'password' && email) {
    const id = accountId();
    // Asked for, not taken from the command line, so it stays out of the shell history
    const password = prompt('New password (at least 8 characters):') ?? '';
    await setPasswordAsAdministrator(id, password, cli);
    console.log(`${email} has a new password and is signed out everywhere.`);
  } else {
    throw new Error('Usage: accounts list | role <email> <administrator|curator|elevated|user> | password <email>');
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
