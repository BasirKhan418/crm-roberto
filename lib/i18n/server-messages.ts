import { createI18nKey } from './messages';

/**
 * Message for an unexpected server error: logs the real error (with what was being done) on the
 * server and returns a translated, generic text for the response. Internal details (database
 * errors, stack traces) never reach the user.
 */
export function unexpectedErrorMessage(error: unknown, context: string): string {
  console.error(`[api] ${context}:`, error);
  return createI18nKey('serverMessages.unexpectedError');
}
