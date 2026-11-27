import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';

const [, , input = 'data/raw/players.csv', output = 'src/data/cards.json', limit = '500'] = process.argv;

// Our card field  ->  column name in the EA FC 26 CSV
const COLUMNS = {
  id: 'ID',
  name: 'Name',
  position: 'Position',
  club: 'Team',
  nationality: 'Nation',
  league: 'League',
  image: 'card',
  overall: 'OVR',
  pace: 'PAC',
  shooting: 'SHO',
  passing: 'PAS',
  dribbling: 'DRI',
  defending: 'DEF',
  physical: 'PHY',
};

const rows = parse(fs.readFileSync(input), { columns: true, skip_empty_lines: true, bom: true });

// Fail early with a helpful message if the CSV doesn't look like we expect
const headers = Object.keys(rows[0]);
const missing = Object.values(COLUMNS).filter((c) => !headers.includes(c));
if (missing.length) {
  throw new Error(`Missing columns: ${missing.join(', ')}\nYour headers: ${headers.join(', ')}`);
}

const num = (v) => (v === '' || v == null ? NaN : Number(v));

const cards = [];
const seen = new Set();
let skippedGK = 0;

for (const r of rows) {
  // In this dataset goalkeepers store DIV/HAN/KIC/REF/SPD/POS in the PAC..PHY columns,
  // so their "pace" is really diving. Skip them to keep every stat meaning the same thing.
  if (r[COLUMNS.position] === 'GK') { skippedGK++; continue; }

  const stats = {
    pace: num(r[COLUMNS.pace]),
    shooting: num(r[COLUMNS.shooting]),
    passing: num(r[COLUMNS.passing]),
    dribbling: num(r[COLUMNS.dribbling]),
    defending: num(r[COLUMNS.defending]),
    physical: num(r[COLUMNS.physical]),
  };
  if (Object.values(stats).some((v) => !Number.isFinite(v))) continue;

  const id = num(r[COLUMNS.id]);
  if (seen.has(id)) continue;
  seen.add(id);

  cards.push({
    id,
    name: r[COLUMNS.name],
    position: r[COLUMNS.position],
    club: r[COLUMNS.club],
    nationality: r[COLUMNS.nationality],
    league: r[COLUMNS.league],
    image: r[COLUMNS.image],
    overall: num(r[COLUMNS.overall]),
    stats,
  });
}

cards.sort((a, b) => b.overall - a.overall);
const top = cards.slice(0, Number(limit));

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(top, null, 2));

console.log(`Read ${rows.length} rows, skipped ${skippedGK} goalkeepers, ${cards.length} outfield players usable`);
console.log(`Wrote top ${top.length} to ${output} (overall ${top.at(-1).overall}-${top[0].overall})`);
console.log('Sample:', top.slice(0, 3).map((c) => `${c.name} (${c.overall})`).join(', '));