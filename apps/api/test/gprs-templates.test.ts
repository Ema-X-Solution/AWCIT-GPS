import { cleanOptional, displayTitle, templatesOrderBy, templatesWhere } from '../src/commands/gprs-templates.logic';

/**
 * The rules a template follows before it is stored or drawn.
 *
 * The one worth holding is the fallback: the reference does not require a title, so a template without one
 * has to be readable in the list anyway, and it is read from the message the operator wrote.
 */
describe('gprs templates', () => {
  it('shows the title the operator typed', () => {
    expect(displayTitle('إيقاف المحرك', 'setdigout 1')).toBe('إيقاف المحرك');
  });

  it('falls back to the message when there is no title', () => {
    expect(displayTitle(null, 'getinfo')).toBe('getinfo');
    expect(displayTitle('   ', 'getinfo')).toBe('getinfo');
    expect(displayTitle(null, 'line one\nline two')).toBe('line one');
    expect(displayTitle(null, 'x'.repeat(80))).toHaveLength(61);
  });

  it('stores an empty box as nothing', () => {
    expect(cleanOptional('  ')).toBeNull();
    expect(cleanOptional(undefined)).toBeNull();
    expect(cleanOptional('  t  ')).toBe('t');
  });

  it('searches the title and the message', () => {
    expect(templatesWhere({ q: '  ' })).toEqual({});
    const where = templatesWhere({ q: 'getinfo' });
    expect(JSON.stringify(where)).toContain('getinfo');
    expect((where.OR ?? []).length).toBe(2);
  });

  it('orders by the column the screen draws', () => {
    expect(templatesOrderBy('title', 'asc')).toEqual([{ title: 'asc' }, { createdAt: 'desc' }]);
    expect(templatesOrderBy('scope', 'desc')).toEqual([{ scope: 'desc' }, { createdAt: 'desc' }]);
    expect(templatesOrderBy(undefined, undefined)).toEqual([{ createdAt: 'desc' }]);
  });
});
