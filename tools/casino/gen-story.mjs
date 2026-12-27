// Writes the story games' numbers from js/casino/storyOdds.js into the SQL migration (between the STORY-JSON markers).
//   node tools/casino/gen-story.mjs
// tools/casino/story.test.mjs fails if the two ever differ. Once the migration is live, a change needs a new migration.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STORIES } from '../../js/casino/storyOdds.js';

export const STORY_FILE = fileURLToPath(new URL('../../supabase/migrations/20261229000000_casino_story.sql', import.meta.url));
export const embedded = sql => JSON.parse(sql.match(/-- STORY-JSON\n  select \$story\$(.*)\$story\$::jsonb/s)[1]);
if (import.meta.url === `file://${process.argv[1]}`) {
  const sql = readFileSync(STORY_FILE, 'utf8');
  writeFileSync(STORY_FILE, sql.replace(/-- STORY-JSON\n.*\n-- \/STORY-JSON/s, () => `-- STORY-JSON\n  select $story$${JSON.stringify(STORIES)}$story$::jsonb\n-- /STORY-JSON`));
  console.log('wrote', STORY_FILE);
}
