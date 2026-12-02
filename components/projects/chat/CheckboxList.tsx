'use client';

/** M06/F4: a labelled list of native checkboxes (members, external participants, conversations, permissions). */
export function CheckboxList({
  idPrefix,
  legend,
  description,
  options,
  value,
  onChange,
  error,
  disabled,
  testIdPrefix,
}: {
  idPrefix: string;
  legend: string;
  description?: string;
  options: Array<{ id: string; label: string; detail?: string; disabled?: boolean }>;
  value: readonly string[];
  onChange: (next: string[]) => void;
  error?: string;
  disabled?: boolean;
  testIdPrefix?: string;
}) {
  const errorId = error ? `${idPrefix}-error` : undefined;
  const descriptionId = description ? `${idPrefix}-description` : undefined;
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={[descriptionId, errorId].filter(Boolean).join(' ') || undefined} disabled={disabled}>
      <legend className="text-sm font-medium">{legend}</legend>
      {description ? (
        <p id={descriptionId} className="text-xs text-muted-foreground">
          {description}
        </p>
      ) : null}
      <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
        {options.map((option) => {
          const id = `${idPrefix}-${option.id}`;
          const checked = value.includes(option.id);
          return (
            <li key={option.id} className="flex min-w-0 items-start gap-2">
              <input
                id={id}
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-primary"
                checked={checked}
                disabled={option.disabled}
                onChange={(event) => onChange(event.target.checked ? [...value, option.id] : value.filter((entry) => entry !== option.id))}
                data-testid={testIdPrefix ? `${testIdPrefix}-${option.id}` : undefined}
              />
              <label htmlFor={id} className="min-w-0 flex-1 text-sm break-words">
                {option.label}
                {option.detail ? <span className="block text-xs text-muted-foreground">{option.detail}</span> : null}
              </label>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p id={errorId} className="text-xs text-red-700">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
