import { readFile } from 'node:fs/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required to apply the PostgreSQL migration.');
const sql = await readFile(new URL('../migrations/001_initial.sql', import.meta.url), 'utf8');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(48723001)');
  await client.query('CREATE TABLE IF NOT EXISTS personal_agent_migrations (version integer PRIMARY KEY)');
  const applied = await client.query('SELECT version FROM personal_agent_migrations WHERE version = 1');
  if (!applied.rowCount) {
    await client.query(sql);
    await client.query('INSERT INTO personal_agent_migrations (version) VALUES (1)');
  }
  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
