import { drizzle } from 'drizzle-orm/node-postgres';
import pkg from 'pg';
const { Pool } = pkg;
import * as schema from './schema.js';

let db = null;
let pool = null;

const connectionString = process.env.DATABASE_URL;

if (connectionString) {
  try {
    pool = new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false }
    });
    db = drizzle(pool, { schema });
    console.info('[Neon DB] Conexão PostgreSQL estabelecida com sucesso.');
  } catch (err) {
    console.warn('[Neon DB] Falha ao inicializar pool do PostgreSQL:', err);
  }
} else {
  console.info('[Neon DB] DATABASE_URL não definida. Executando com armazenamento em arquivo/memória.');
}

export { db, pool };
