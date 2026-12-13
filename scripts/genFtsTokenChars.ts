/** Regenerates server/ftsTokenChars.ts from SQLite's own tokenizer: bun scripts/genFtsTokenChars.ts */
// For each code point c: is "a{c}b" one token (c is part of tokens) or two (c separates)?
import { Database } from 'bun:sqlite';
const db = new Database(':memory:');
db.exec(`CREATE VIRTUAL TABLE t USING fts5(x, tokenize='unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE v USING fts5vocab(t, 'instance');`);
const ins = db.prepare('INSERT INTO t(rowid, x) VALUES (?, ?)');
const ranges: Array<[number, number]> = [];
const isToken = new Uint8Array(0x110000);
const chunks: Array<[number, number]> = [[0, 0xd7ff], [0xe000, 0xffff], [0x10000, 0x3ffff], [0xe0000, 0xe0fff], [0xf0000, 0x10ffff]];
for (const [lo, hi] of chunks) {
  for (let s = lo; s <= hi; s += 20000) {
    const e = Math.min(hi, s + 19999);
    db.exec('DELETE FROM t');
    db.transaction(() => { for (let c = s; c <= e; c++) ins.run(c + 1, 'a' + String.fromCodePoint(c) + 'b'); })();
    for (const r of db.query('SELECT doc, COUNT(*) AS n FROM v GROUP BY doc').all() as any[]) if (r.n === 1) isToken[r.doc - 1] = 1;
  }
}
let start = -1;
for (let c = 0; c <= 0x110000; c++) {
  const on = c < 0x110000 && isToken[c] === 1;
  if (on && start < 0) start = c;
  if (!on && start >= 0) { ranges.push([start, c - 1]); start = -1; }
}
const enc = ranges.map(([a, b]) => (a === b ? a.toString(16) : `${a.toString(16)}-${b.toString(16)}`)).join(',');
const file = new URL('../server/ftsTokenChars.ts', import.meta.url).pathname;
const src = await Bun.file(file).text();
const lines = enc.match(/.{1,110}/g)!.map(l => `  '${l}'`).join(' +\n');
await Bun.write(file, src.replace(/const RANGES =\n[\s\S]*?;\n/, `const RANGES =\n${lines};\n`));
console.log(`${ranges.length} ranges written to ${file}`);
