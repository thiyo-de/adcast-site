import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

import { upsertSourceSchedule, getDueSources } from '../adcast-sync-engine/src/scheduler.js';

test('upsertSourceSchedule handles Supabase { error } without throw when run_state column is missing', async () => {
  const upserts = [];
  const mockDb = {
    from: (table) => ({
      upsert: async (row, opts) => {
        upserts.push({ table, row, opts });
        if ('run_state' in row) {
          return { data: null, error: { message: "Could not find the 'run_state' column of 'source_schedules' in the schema cache" } };
        }
        return { data: [row], error: null };
      }
    })
  };

  const res = await upsertSourceSchedule(
    mockDb,
    'src-1',
    { last_run_at: '2026-12-01T06:30:00Z', next_run_at: '2026-12-01T10:30:00Z' },
    'idle'
  );

  assert.equal(res.ok, true);
  assert.equal(res.usedRunState, false);
  assert.equal(upserts.length, 2);
  assert.equal('run_state' in upserts[0].row, true);
  assert.equal('run_state' in upserts[1].row, false);
  assert.equal(upserts[1].row.last_run_at, '2026-12-01T06:30:00Z');
  assert.equal(upserts[1].row.next_run_at, '2026-12-01T10:30:00Z');
});

test('getDueSources respects future next_run_at schedules while still discovering truly unmapped enabled sources', async () => {
  const mockDb = {
    from: (table) => {
      let selectCols = '*';
      return {
        select: (cols) => {
          selectCols = cols;
          return {
            or: async () => ({ data: [], error: null }),
            eq: async () => ({
              data: [
                { id: 'scheduled-future', name: 'Scheduled Future Source', is_enabled: true },
                { id: 'unmapped-new', name: 'Brand New Unmapped Source', is_enabled: true }
              ],
              error: null
            }),
            then: (resolve) => {
              if (table === 'source_schedules' && selectCols === 'source_id') {
                resolve({ data: [{ source_id: 'scheduled-future' }], error: null });
              } else {
                resolve({ data: [], error: null });
              }
            }
          };
        }
      };
    }
  };

  const due = await getDueSources(null, mockDb);
  assert.equal(due.length, 1);
  assert.equal(due[0].id, 'unmapped-new');

  const dueCron = await getDueSources('due', mockDb);
  assert.equal(dueCron.length, 1);
  assert.equal(dueCron[0].id, 'unmapped-new');

  const autoSyncYml = fs.readFileSync(path.join(rootDir, '.github/workflows/auto-sync.yml'), 'utf8');
  assert.ok(autoSyncYml.includes('concurrency:'));
  assert.ok(autoSyncYml.includes('--source="${INPUT_SOURCE_ID:-due}"'));
  assert.ok(fs.existsSync(path.join(rootDir, '.github/workflows/ci.yml')));
});

test('adcast-sync-engine/sources.json keeps only active HornyLeak feed and removes dead mydesi-top entry', () => {
  const sourcesPath = path.join(rootDir, 'adcast-sync-engine', 'sources.json');
  const parsed = JSON.parse(fs.readFileSync(sourcesPath, 'utf8'));
  assert.equal(parsed.some((s) => s.id === 'mydesi-top'), false);
  assert.equal(parsed.some((s) => s.id === 'hornyleak-latest' && s.enabled === true), true);
});
