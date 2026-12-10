import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma 7 reads the CLI's connection details from here; the schema no longer carries them alone.
// The URL is only needed by migrate and studio: `prisma generate` runs inside the image build where
// no database exists, so a missing value must not fail the build.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
