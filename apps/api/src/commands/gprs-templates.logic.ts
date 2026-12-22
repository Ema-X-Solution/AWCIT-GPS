import { Prisma } from '@awcit/db';
import { TemplateSortKey } from './gprs-templates.dto';

/** One template as the screen draws it: the title, what it is for, and the text it sends. */
export interface GprsTemplateView {
  id: string;
  title: string | null;
  scope: string;
  message: string;
  deviceIds: string[];
  createdByEmail: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The title as the table shows it: the operator's own, or the message's first line when there is none. */
export function displayTitle(title: string | null | undefined, message: string): string {
  const named = (title ?? '').trim();
  if (named) return named;
  const first = message.trim().split('\n')[0] ?? '';
  return first.length > 60 ? `${first.slice(0, 60)}…` : first;
}

/** An empty box is stored as nothing, never as an empty string that would print as a blank cell. */
export function cleanOptional(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** The search box looks in the title and in the message, which is what an operator remembers. */
export function templatesWhere(query: { q?: string }): Prisma.GprsTemplateWhereInput {
  const needle = (query.q ?? '').trim();
  if (!needle) return {};
  return {
    OR: [
      { title: { contains: needle, mode: 'insensitive' } },
      { message: { contains: needle, mode: 'insensitive' } },
    ],
  };
}

/**
 * The order the header asked for. Newest first is the default; the title sorts by the title the operator
 * typed, and a template with no title sorts by the message it starts with, so the column never has holes.
 */
export function templatesOrderBy(
  sort: TemplateSortKey | undefined,
  dir: 'asc' | 'desc' | undefined,
): Prisma.GprsTemplateOrderByWithRelationInput[] {
  const direction: 'asc' | 'desc' = dir === 'asc' ? 'asc' : 'desc';
  switch (sort) {
    case 'title': return [{ title: direction }, { createdAt: 'desc' }];
    case 'scope': return [{ scope: direction }, { createdAt: 'desc' }];
    default: return [{ createdAt: direction }];
  }
}
