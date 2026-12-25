import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import { AppModule } from './app.module';
import { apiConfig } from './config/api.config';

async function bootstrap(): Promise<void> {
  if (!apiConfig.jwtSecret || apiConfig.jwtSecret.length < 16) throw new Error('JWT_SECRET must be set (16+ chars)');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set('trust proxy', apiConfig.trustProxyHops);
  app.disable('x-powered-by');
  app.use((_req: unknown, res: { setHeader(name: string, value: string): void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.setGlobalPrefix('api', { exclude: [] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useWebSocketAdapter(new WsAdapter(app));
  app.enableShutdownHooks();
  await app.listen(apiConfig.port);
}

void bootstrap();
