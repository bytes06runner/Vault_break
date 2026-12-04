import { Client } from "pg";
import { z } from "zod";

type Collection = "payments" | "refunds" | "configs";
export type StateScope = readonly [chainId: number, factory: string, registry: string, payTo: string];
export interface RunnerState {
  list(collection: Collection): Promise<{ key: string; value: unknown }[]>;
  get(collection: Collection, key: string): Promise<unknown>;
  insert(collection: Collection, key: string, value: object): Promise<void>;
  put(collection: Collection, key: string, value: object): Promise<void>;
  close(): Promise<void>;
}

const record = z.object({
  collection: z.enum(["payments", "refunds", "configs"]),
  key: z.string().regex(/^(?:0x)?[a-f0-9]{64}$/),
  value: z.record(z.string(), z.unknown()),
});
const archiveSchema = z.object({
  scope: z.tuple([z.number().int().positive(), z.string(), z.string(), z.string()]),
  records: z.array(record),
});

export async function openPostgresState(opts: {
  connectionString: string;
  scope: StateScope;
  bootstrap?: string;
  onDisconnect: () => void;
}): Promise<RunnerState> {
  const scope = JSON.stringify(opts.scope);
  const sql = new Client({ connectionString: opts.connectionString, keepAlive: true,
    connectionTimeoutMillis: 10_000, statement_timeout: 10_000 });
  let closing = false;
  sql.on("error", () => { if (!closing) opts.onDisconnect(); });
  const close = () => {
    closing = true;
    return sql.end();
  };
  try {
    await sql.connect();
    // Use one session for both the lifetime lock and all reads/writes.
    const lock = await sql.query<{ held: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended($1::text, 0)) AS held", [scope],
    );
    if (!lock.rows[0]?.held) throw new Error("another runner already owns this database journal");
    await sql.query(`
      CREATE TABLE IF NOT EXISTS vaultbreak_journal (
        scope text NOT NULL, collection text NOT NULL, id text NOT NULL, value jsonb NOT NULL,
        PRIMARY KEY (scope, collection, id)
      )
    `);
    const initialized = await sql.query(
      "SELECT 1 FROM vaultbreak_journal WHERE scope = $1 AND collection = 'meta' AND id = 'initialized'", [scope],
    );
    if (initialized.rowCount === 0) {
      if (!opts.bootstrap) throw new Error("new PostgreSQL journal requires an explicit state archive");
      const archive = archiveSchema.parse(JSON.parse(Buffer.from(opts.bootstrap, "base64").toString("utf8")));
      if (JSON.stringify(archive.scope) !== scope) throw new Error("state archive belongs to another deployment");
      await sql.query("BEGIN");
      try {
        for (const entry of archive.records) {
          await sql.query(
            "INSERT INTO vaultbreak_journal (scope, collection, id, value) VALUES ($1, $2, $3, $4)",
            [scope, entry.collection, entry.key, entry.value],
          );
        }
        await sql.query("INSERT INTO vaultbreak_journal VALUES ($1, 'meta', 'initialized', '{}')", [scope]);
        await sql.query("COMMIT");
      } catch (error) {
        await sql.query("ROLLBACK").catch(() => {});
        throw error;
      }
    }
    async function persist(statement: string, params: unknown[]) {
      try {
        await sql.query(statement, params);
      } catch (error) {
        // A missing acknowledgement can hide a committed transition. Restart from the journal
        // before allowing memory to decide whether to settle a payment or append an HCS order.
        if (!closing) opts.onDisconnect();
        throw error;
      }
    }
    return {
      async list(collection) {
        return (await sql.query<{ key: string; value: unknown }>(
          "SELECT id AS key, value FROM vaultbreak_journal WHERE scope = $1 AND collection = $2 ORDER BY id", [scope, collection],
        )).rows;
      },
      async get(collection, key) {
        return (await sql.query<{ value: unknown }>(
          "SELECT value FROM vaultbreak_journal WHERE scope = $1 AND collection = $2 AND id = $3", [scope, collection, key],
        )).rows[0]?.value;
      },
      async insert(collection, key, value) {
        await persist("INSERT INTO vaultbreak_journal VALUES ($1, $2, $3, $4)", [scope, collection, key, value]);
      },
      async put(collection, key, value) {
        await persist(`INSERT INTO vaultbreak_journal VALUES ($1, $2, $3, $4)
          ON CONFLICT (scope, collection, id) DO UPDATE SET value = EXCLUDED.value`, [scope, collection, key, value]);
      },
      close,
    };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
