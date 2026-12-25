import { ApiError } from '../src/lib/api';
import { apiErrorMessage } from '../src/lib/api-error';
import { ar } from '../src/lib/i18n/locales/ar';

/** A refusal body the way the api sends it, wrapped in the error the api layer throws. */
const refusal = (status: number, message: string | string[]) =>
  new ApiError(status, JSON.stringify({ message, error: 'Bad Request', statusCode: status }), Array.isArray(message) ? message : [message]);

describe('apiErrorMessage', () => {
  test('a raw body never reaches the screen: the IMEI rule is said in Arabic', () => {
    const line = apiErrorMessage(refusal(400, ['a numeric identifier must be a 15-digit IMEI']), ar);
    expect(line).toBe(ar.errors.imeiInvalid);
    expect(line).not.toContain('{');
    expect(line).not.toContain('statusCode');
  });

  test('the identifier rule reads as its own sentence', () => {
    const line = apiErrorMessage(
      refusal(400, ['identifier must be 1-64 letters, digits, ".", "_", ":" or "-", and start with a letter or digit']),
      ar,
    );
    expect(line).toBe(ar.errors.identifierInvalid);
  });

  test('a message the api already wrote in Arabic is shown as it is', () => {
    expect(apiErrorMessage(refusal(400, ['العنوان مطلوب']), ar)).toBe('العنوان مطلوب');
  });

  test('an unknown English message becomes the status line, and the details go to the console', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const line = apiErrorMessage(refusal(400, ['something the dashboard has never seen']), ar);
    expect(line).toBe(ar.errors.saveFailed);
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).toContain('something the dashboard has never seen');
    warn.mockRestore();
  });

  test('a status with no sentence of its own still reads in Arabic', () => {
    expect(apiErrorMessage(refusal(403, ['Forbidden resource']), ar)).toBe(ar.errors.forbidden);
    expect(apiErrorMessage(refusal(500, []), ar)).toBe(ar.errors.server);
    expect(apiErrorMessage(refusal(409, []), ar)).toBe(ar.errors.conflict);
  });

  test('a dropped connection is not blamed on the data', () => {
    expect(apiErrorMessage(new TypeError('Failed to fetch'), ar)).toBe(ar.errors.network);
  });
});
