import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_ADMIN_URL ?? 'postgres://kontabilist:kontabilist@localhost:5432/kontabilist' },
});
