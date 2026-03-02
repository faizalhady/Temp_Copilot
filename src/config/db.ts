import { Pool } from 'pg';
import "dotenv/config";
import { drizzle } from 'drizzle-orm/node-postgres';


export const host = process.env.DATABASE_URL;
if (!host) {
    throw new Error('DATABASE_URL environment variable is not set');
};

export const pool = new Pool({
    host: process.env.DATABASE_HOST,
    port: Number(process.env.DATABASE_PORT),
    user: process.env.DATABASE_USER,
    password: process.env.DATABASE_PASSWORD,
    database: process.env.DATABASE_NAME,
    max: 20, ///left at 20 for now, can increase if needed
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
})

const db = drizzle(pool);

export default db;