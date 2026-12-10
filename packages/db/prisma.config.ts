import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

// Prisma 7 reads the CLI's connection details from here; the schema no longer carries them alone.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: env('DATABASE_URL') },
});
