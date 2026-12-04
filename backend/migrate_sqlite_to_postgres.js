require('dotenv').config();

const path = require('path');
const { PrismaClient: SqliteClient } = require('./src/generated/sqlite-client');
const { PrismaClient: PostgresClient } = require('@prisma/client');

const MODELS = [
  'user',
  'redZone',
  'news',
  'emergencyContact',
  'copLink',
  'hazardSuggestion',
  'alert',
  'location',
  'gpsHistory',
  'guardianTimerSession',
  'parentNotification',
  'alertTracking',
  'evidenceFile',
  'safetyResponse',
];

function getPostgresUrl() {
  const urlArg = process.argv.find(arg => arg.startsWith('--url='));
  let value = urlArg ? urlArg.substring(6) : null;

  if (!value) value = process.env.POSTGRES_DATABASE_URL;
  if (!value && process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith('postgres')) {
    value = process.env.DATABASE_URL;
  }

  if (!value) {
    throw new Error(
      'PostgreSQL URL missing! Pass it directly: node migrate_sqlite_to_postgres.js --apply --url="YOUR_POSTGRES_URL"'
    );
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('POSTGRES_DATABASE_URL must be a valid PostgreSQL URL.');
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('POSTGRES_DATABASE_URL must use postgres:// or postgresql://.');
  }

  return value;
}

function normalize(value) {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, normalize(child)])
    );
  }
  return value;
}

function assertSameRow(model, id, source, destination) {
  for (const [field, value] of Object.entries(source)) {
    if (JSON.stringify(normalize(value)) !== JSON.stringify(normalize(destination[field]))) {
      throw new Error(`Verification failed for ${model} id ${id}, field ${field}.`);
    }
  }
}

async function main() {
  const apply = process.argv.includes('--apply');
  const sqliteUrl = `file:${path.join(__dirname, 'prisma', 'dev.db')}`;
  const sqliteDb = new SqliteClient({
    datasources: { db: { url: sqliteUrl } },
  });
  let postgresDb;

  try {
    const postgresUrl = getPostgresUrl();
    postgresDb = new PostgresClient({
      datasources: { db: { url: postgresUrl } },
    });

    const sourceRows = {};
    const destinationIds = {};

    for (const model of MODELS) {
      sourceRows[model] = await sqliteDb[model].findMany();
      const existing = await postgresDb[model].findMany({ select: { id: true } });
      destinationIds[model] = new Set(existing.map((row) => row.id));

      const overlap = sourceRows[model].filter((row) => destinationIds[model].has(row.id)).length;
      console.log(
        `${model}: SQLite=${sourceRows[model].length}, PostgreSQL=${existing.length}, matching IDs=${overlap}`
      );
    }

    if (!apply) {
      console.log('\nDry run only; PostgreSQL was not modified.');
      console.log('Back up both databases, then rerun with --apply to import all rows.');
      return;
    }

    console.log('\nApplying migration in one PostgreSQL transaction...');
    await postgresDb.$transaction(async (transaction) => {
      for (const model of MODELS) {
        const rows = sourceRows[model];
        for (const row of rows) {
          const { id, ...update } = row;
          const migrated = await transaction[model].upsert({
            where: { id },
            create: row,
            update,
          });
          assertSameRow(model, id, row, migrated);
        }
        console.log(`Verified ${rows.length} ${model} row(s).`);
      }
    }, {
      maxWait: 10000,
      timeout: 600000,
    });

    for (const model of MODELS) {
      const sourceCount = sourceRows[model].length;
      const overlap = sourceRows[model].filter((row) => destinationIds[model].has(row.id)).length;
      const expectedCount = destinationIds[model].size + sourceCount - overlap;
      const actualCount = await postgresDb[model].count();
      if (actualCount !== expectedCount) {
        throw new Error(
          `Final count mismatch for ${model}: expected ${expectedCount}, found ${actualCount}.`
        );
      }
    }

    console.log('\nMigration and verification completed successfully.');
  } finally {
    await sqliteDb.$disconnect();
    if (postgresDb) await postgresDb.$disconnect();
  }
}

main().catch((error) => {
  console.error('\nMigration failed; no success was reported.');
  console.error(error.message || error);
  process.exitCode = 1;
});
