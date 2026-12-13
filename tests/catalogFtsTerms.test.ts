import test from 'node:test';
import assert from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import { COMPACT_FTS_SQL, COMPACT_INDEXES_SQL, COMPACT_TABLES_SQL } from '../server/catalogCompactSchema.ts';
import { upsertArtist } from '../server/catalogWrite.ts';
import { ftsTerms, searchCatalog } from '../server/catalogStore.ts';
import { ftsTokens } from '../server/ftsTokenChars.ts';

const catalog = () => {
  const db = new Database(':memory:');
  db.exec(COMPACT_TABLES_SQL + COMPACT_INDEXES_SQL + COMPACT_FTS_SQL);
  return db;
};

// Combining marks that are not diacritics (U+0305 overline, Thaana vowel signs) and letters newer than
// SQLite's Unicode 6.1 tables split tokens; a quoted term the tokenizer splits is a phrase, which fails
const AWKWARD = ['V̅CCCLXXXV', 'ދިވެހިރާއްޖެ', 'a̅b̅', 'Beyoncé', 'Björk', 'Sigur Rós', '東京事変', 'AC/DC', '́', '!!!', 'x\u{1F600}y'];

test('ftsTerms never builds a phrase query, whatever the script', () => {
  const db = catalog();
  for (const q of AWKWARD) {
    const terms = ftsTerms(q);
    if (!terms) continue;
    for (const table of ['fts_artists', 'fts_albums', 'fts_recordings']) {
      assert.doesNotThrow(() => db.query(`SELECT rowid FROM ${table} WHERE ${table} MATCH ?`).all(terms), `${q} -> ${terms}`);
    }
  }
});

test('ftsTerms splits where the tokenizer does and still finds the row', () => {
  assert.deepEqual(ftsTokens('V̅CCCLXXXV'), ['V', 'CCCLXXXV']);
  assert.equal(ftsTerms('Beyoncé'), '"Beyoncé"*'); // a diacritic stays in its word
  assert.equal(ftsTerms('́'), ''); // diacritics alone are nothing to search for
  const db = catalog();
  upsertArtist(db, { name: 'V̅CCCLXXXV' });
  upsertArtist(db, { name: 'ދިވެހި ރާއްޖެ' });
  assert.deepEqual(searchCatalog(db, 'V̅CCCLXXXV', 5).artists.map(a => a.name), ['V̅CCCLXXXV']);
  assert.deepEqual(searchCatalog(db, 'ދިވެހި', 5).artists.map(a => a.name), ['ދިވެހި ރާއްޖެ']);
});
