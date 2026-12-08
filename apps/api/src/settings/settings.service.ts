import { Injectable } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';

export const CURRENCY_KEY = 'currency';
/** The platform shows amounts in Saudi riyals unless someone changes it. */
export const DEFAULT_CURRENCY = 'SAR';

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** One setting, or the fallback when it was never written. */
  async get<T = Prisma.JsonValue>(key: string, fallback: T): Promise<T> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    return row ? (row.value as T) : fallback;
  }

  /** Every platform setting as one flat object. */
  async all() {
    const rows = await this.prisma.setting.findMany();
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  }

  getCurrency(): Promise<string> {
    return this.get<string>(CURRENCY_KEY, DEFAULT_CURRENCY);
  }

  async setCurrency(currency: string) {
    const code = currency.trim().toUpperCase();
    await this.prisma.setting.upsert({
      where: { key: CURRENCY_KEY },
      create: { key: CURRENCY_KEY, value: code },
      update: { value: code },
    });
    return { currency: code };
  }
}
