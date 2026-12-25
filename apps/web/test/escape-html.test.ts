import { escapeHtml } from '../src/lib/escape-html';

test('a name typed as markup reaches the popup as text', () => {
  const out = escapeHtml('<img src=x onerror="alert(1)"> & \'x\'');
  expect(out).not.toMatch(/[<>"']/);
  expect(out).toContain('&#60;img');
  expect(escapeHtml('شاحنة 12')).toBe('شاحنة 12');
});
