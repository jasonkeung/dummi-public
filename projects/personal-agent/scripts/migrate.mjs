import pg from 'pg';
import { migrate } from '../server/migrate.mjs';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required to apply the PostgreSQL migration.');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await migrate(client);
} finally {
  await client.end();
}
