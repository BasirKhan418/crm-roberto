import { ZodError } from 'zod';

import { createI18nKey, isI18nKey, messageMatchText } from '@/lib/i18n/messages';

export interface ValidationIssue {
  field: string;
  message: string;
  code: string;
}

interface ValidationErrorPayload {
  success: false;
  message: string;
  errors: ValidationIssue[];
  fieldErrors: Record<string, string[]>;
  missingFields: string[];
}

export function buildValidationError(
  error: ZodError,
  fallbackMessage = createI18nKey('validation.invalidInput')
): ValidationErrorPayload {
  const errors = error.issues.map((issue) => {
    const path = issue.path.join('.');
    return {
      field: path || 'general',
      message: issue.message,
      code: issue.code,
    };
  });

  const fieldErrors: Record<string, string[]> = {};
  for (const issue of errors) {
    if (!fieldErrors[issue.field]) {
      fieldErrors[issue.field] = [];
    }
    fieldErrors[issue.field].push(issue.message);
  }

  const missingFields = Array.from(
    new Set(
      errors
        .filter((issue) => issue.field !== 'general' && /required|must be provided/i.test(messageMatchText(issue.message)))
        .map((issue) => issue.field)
    )
  );

  return {
    success: false,
    // The first issue is shown to the user: only a translation key can follow their language.
    // Zod's built-in texts are English, so they give way to the translated fallback.
    message: errors[0]?.message && isI18nKey(errors[0].message) ? errors[0].message : fallbackMessage,
    errors,
    fieldErrors,
    missingFields,
  };
}
