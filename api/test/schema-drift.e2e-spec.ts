import { DataSource } from 'typeorm';
import { ALL_ENTITIES } from '../src/database/entities';
import { resetAndMigrate } from './utils/reset-db';

const databaseUrl = process.env.DATABASE_URL as string;

/**
 * Guards against the ORM entities drifting from the SQL source of truth: every
 * mapped column must exist on the corresponding table in the live schema.
 */
describe('schema-drift guard', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    await resetAndMigrate();
    dataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      entities: ALL_ENTITIES,
      synchronize: false,
    });
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('every entity column exists in its table', async () => {
    for (const meta of dataSource.entityMetadatas) {
      const rows = await dataSource.query<{ column_name: string }[]>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [meta.tableName],
      );
      const dbColumns = new Set(rows.map((r) => r.column_name));
      expect(dbColumns.size).toBeGreaterThan(0);
      for (const column of meta.columns) {
        expect({ table: meta.tableName, column: column.databaseName }).toEqual({
          table: meta.tableName,
          column: dbColumns.has(column.databaseName) ? column.databaseName : '__MISSING__',
        });
      }
    }
  });
});
