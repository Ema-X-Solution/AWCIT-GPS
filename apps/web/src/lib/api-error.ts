import { ApiError } from './api';
import type { Strings } from './i18n';

/**
 * One place that turns a failed request into a sentence the operator can read.
 *
 * The api answers a refusal with JSON - `{"message":["a numeric identifier must be a 15-digit IMEI"],
 * "error":"Bad Request","statusCode":400}` - and every screen used to paste that body into a toast.
 * A raw payload is not an explanation: it names a field in English and a status code nobody outside
 * the code reads. So the body is read here, once: a sentence we know becomes the Arabic it means, a
 * sentence the server already wrote in Arabic is shown as it is, and anything else becomes the
 * generic line for that status. The status and the server's own text go to the console, where the
 * person debugging looks, and never to the screen.
 */

/** Server sentences we recognise, and what they mean to the operator. */
const KNOWN: { match: RegExp; pick: (t: Strings) => string }[] = [
  { match: /current password is wrong/i, pick: (t) => t.account.wrongPassword },
  { match: /same as the current one/i, pick: (t) => t.account.samePassword },
  { match: /15-?\s*digit IMEI/i, pick: (t) => t.errors.imeiInvalid },
  { match: /identifier must be/i, pick: (t) => t.errors.identifierInvalid },
  { match: /must not be (greater|less) than/i, pick: (t) => t.errors.saveFailed },
  { match: /speedLimitKmh/i, pick: (t) => t.errors.speedRange },
  { match: /should not be empty|must be longer than or equal to 1|must match /i, pick: (t) => t.errors.saveFailed },
  { match: /already exists|duplicate key|unique constraint/i, pick: (t) => t.errors.conflict },
  { match: /must be a UUID|must be an integer|must be a number|must be a string|must be an array/i, pick: (t) => t.errors.saveFailed },
];

/** What a status code means, when the server said nothing we can use. */
function byStatus(status: number, t: Strings): string {
  if (status === 401) return t.errors.session;
  if (status === 403) return t.errors.forbidden;
  if (status === 404) return t.errors.notFound;
  if (status === 409) return t.errors.conflict;
  if (status === 429) return t.errors.tooMany;
  if (status >= 500) return t.errors.server;
  return t.errors.saveFailed;
}

const arabic = /[\u0600-\u06FF]/;

/**
 * The line to show for a failed call. `t` is the current language, so the toast follows the app's
 * language instead of the api's.
 */
export function apiErrorMessage(error: unknown, t: Strings): string {
  if (error instanceof ApiError) {
    for (const message of error.messages) {
      // The api already answered in the operator's language (the tasks screens do): keep it.
      if (arabic.test(message)) return message;
      const known = KNOWN.find((rule) => rule.match.test(message));
      if (known) return known.pick(t);
    }
    // Nothing we recognise: the screen gets one clear line, the console keeps the details.
    console.warn(`[api] ${error.status}`, error.messages.length ? error.messages : error.raw);
    return byStatus(error.status, t);
  }
  if (error instanceof TypeError) return t.errors.network;
  console.warn('[api] unexpected failure', error);
  return t.common.error;
}
