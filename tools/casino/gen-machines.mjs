// Writes the slot machine configs from js/casino/machines.js into the SQL
// migration (between the MACHINES-JSON markers). Run after changing a machine:
//   node tools/casino/gen-machines.mjs
// tools/casino/machines.test.mjs fails if the SQL and the JS ever differ.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MACHINES, sqlConfig } from '../../js/casino/machines.js';
import { GAMES } from '../../js/casino/vpVariants.js';

export const SQL_FILE = fileURLToPath(new URL('../../supabase/migrations/20261212160100_casino_slot_machines.sql', import.meta.url));
export const configJson = () => JSON.stringify(Object.fromEntries(Object.values(MACHINES).map(m => [m.id, sqlConfig(m)])));
export const VP_FILE = fileURLToPath(new URL('../../supabase/migrations/20261212160200_casino_vp_variants.sql', import.meta.url));
export const vpJson = () => JSON.stringify(GAMES);
export function vpEmbedded(sql) {
  const m = sql.match(/-- VP-JSON\n  select \$vp\$(.*)\$vp\$::jsonb\n-- \/VP-JSON/s);
  return m ? JSON.parse(m[1]) : null;
}
export function embedded(sql) {
  const m = sql.match(/-- MACHINES-JSON\n  select \$machines\$(.*)\$machines\$::jsonb\n-- \/MACHINES-JSON/s);
  return m ? JSON.parse(m[1]) : null;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const sql = readFileSync(SQL_FILE, 'utf8');
  const out = sql.replace(/-- MACHINES-JSON\n.*\n-- \/MACHINES-JSON/s,
    `-- MACHINES-JSON\n  select $machines$${configJson()}$machines$::jsonb\n-- /MACHINES-JSON`);
  writeFileSync(SQL_FILE, out);
  console.log('wrote', SQL_FILE);
  const vp = readFileSync(VP_FILE, 'utf8').replace(/-- VP-JSON\n.*\n-- \/VP-JSON/s,
    `-- VP-JSON\n  select $vp$${vpJson()}$vp$::jsonb\n-- /VP-JSON`);
  writeFileSync(VP_FILE, vp);
  console.log('wrote', VP_FILE);
}
