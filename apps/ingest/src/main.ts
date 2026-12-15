import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { assertIdentityWindow } from '@awcit/db';
import { AppModule } from './app.module';
import { PrismaService } from './persistence/prisma.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  // A database between the restore pass and migration 0025 cannot hold two identities at one instant,
  // so serving it would drop records. Refuse to start rather than lose them quietly.
  await assertIdentityWindow(app.get(PrismaService));
  app.enableShutdownHooks();
}

void bootstrap();
