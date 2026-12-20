import { Pool } from "pg";
export function database(env = process.env) {
  if (!env.DATABASE_URL) throw Error("DATABASE_URL is required");
  return new Pool({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
}
export function settings(env = process.env) {
  const secret = env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret.trim()) < 32)
    throw Error("JWT_SECRET requires at least 32 bytes");
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid PORT");
  return { secret, port, mapboxToken: env.MAPBOX_ACCESS_TOKEN?.trim() };
}
