import { drizzle } from 'drizzle-orm/node-postgres';
import pkg from 'pg';
const { Pool } = pkg;
import * as schema from './schema.js';

let db = null;
let pool = null;

const connectionString = process.env.DATABASE_URL;
const maxPool = Math.max(1, Math.min(20, Number(process.env.DB_POOL_MAX) || 6));

if (connectionString) {
  try {
    pool = new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      max: maxPool,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 8000,
      statement_timeout: 10000,
      allowExitOnIdle: true
    });
    pool.on('error', (err) => {
      console.warn('[Neon DB] Erro em conexão ociosa do pool PostgreSQL:', err?.message || err);
    });
    db = drizzle(pool, { schema });
    console.info('[Neon DB] Pool PostgreSQL otimizado inicializado com sucesso.');
  } catch (err) {
    console.warn('[Neon DB] Falha ao inicializar pool do PostgreSQL:', err);
  }
} else {
  console.info('[Neon DB] DATABASE_URL não definida. Executando com armazenamento em arquivo/memória.');
}

export { db, pool };
