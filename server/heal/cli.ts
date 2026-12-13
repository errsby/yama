/**
 * bun run heal <command>
 *
 *   status                       switches, budgets, jobs per kind and status
 *   queue [n]                    what runs next
 *   log [n]                      the latest changes (heal_log)
 *   revert <id>                  undo one change by its heal_log id
 *   on | off                     the kill switch (setting heal_enabled; HEAL_DISABLED=true in .env wins)
 *   dry-run on|off               log what would change, change nothing
 *   catalog-writes on|off        allow fixes to the shared catalogue (on: held jobs are queued again)
 *   retry held|dry|none          queue those jobs again
 *
 * Settings are read by the running server on the next job; no restart needed.
 */
import { initCatalogDb, catalogDb } from '../catalogDb';
import { db } from '../db';
import { healOverview, retryJobs, revertFix, setHealSwitch } from './admin';
import { setHealCatalog } from './pipeline';

const [cmd = 'status', arg] = process.argv.slice(2);
const onOff = (v?: string) => {
  if (v === 'on' || v === 'true') return true;
  if (v === 'off' || v === 'false') return false;
  throw new Error('Say on or off');
};

function main() {
  switch (cmd) {
    case 'status': {
      const o = healOverview();
      console.log('Switches:', o.config, Object.values(o.locked).some(Boolean) ? `(fixed by .env: ${JSON.stringify(o.locked)})` : '');
      console.log('This hour:', o.limits, `${o.fixesLastHour} changes`);
      console.table(o.jobs);
      console.log('Log:', o.log.length ? `${(o as any).log[0].id} entries so far` : 'empty', '| Reports:', JSON.stringify((o as any).reports.length));
      return;
    }
    case 'queue':
      console.table(healOverview().queue.slice(0, Number(arg) || 20).map(j => ({ key: j.key, status: j.status, priority: j.priority, trigger: j.trigger, tries: j.tries, next: j.next_try_at, note: j.note })));
      return;
    case 'log':
      console.table(
        db
          .query('SELECT id, kind, op, target_table AS tbl, target_id AS id_, field, from_value AS "from", to_value AS "to", source, confidence AS conf, trigger, dry_run AS dry, reverted_at FROM heal_log ORDER BY id DESC LIMIT ?')
          .all(Number(arg) || 30)
      );
      return;
    case 'revert': {
      const id = Number(arg);
      if (!Number.isInteger(id) || id <= 0) throw new Error('Usage: bun run heal revert <heal_log id>');
      initCatalogDb();
      setHealCatalog(catalogDb);
      console.log(revertFix(id, 'cli'));
      return;
    }
    case 'on':
    case 'off':
      console.log(setHealSwitch('enabled', cmd === 'on').config);
      return;
    case 'dry-run':
      console.log(setHealSwitch('dryRun', onOff(arg)).config);
      return;
    case 'catalog-writes': {
      const r = setHealSwitch('catalogWrites', onOff(arg));
      console.log(r.config, r.requeued ? `${r.requeued} held jobs queued again` : '');
      return;
    }
    case 'retry': {
      if (arg !== 'held' && arg !== 'dry' && arg !== 'none') throw new Error('Usage: bun run heal retry held|dry|none');
      console.log(`${retryJobs(arg)} jobs queued again`);
      return;
    }
    default:
      console.log('Commands: status, queue [n], log [n], revert <id>, on, off, dry-run on|off, catalog-writes on|off, retry held|dry|none');
  }
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
