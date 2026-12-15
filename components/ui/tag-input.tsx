'use client';
/**
 * Tags as chips (test report v3 I8): type a tag and press Enter or a comma to add it, × to remove it, and pick from the
 * company's existing tags (suggestions) so the same tag is not written three ways.
 */
import { XIcon } from 'lucide-react';
import { useId, useState, type KeyboardEvent } from 'react';

import { Input } from '@/components/ui/input';

const MAX_TAG_LENGTH = 40;

const clean = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH);

/** Adds `value` to `tags` unless it is empty or already there (case ignored). */
export function addTag(tags: readonly string[], value: string): string[] {
  const tag = clean(value);
  if (!tag || tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) return [...tags];
  return [...tags, tag];
}

export function TagInput({
  id,
  value,
  onChange,
  suggestions = [],
  removeLabel,
  describedBy,
  testId,
  disabled,
}: {
  id?: string;
  value: readonly string[];
  onChange: (tags: string[]) => void;
  suggestions?: readonly string[];
  /** "Remove {tag}" in the user's language. */
  removeLabel: (tag: string) => string;
  describedBy?: string;
  testId?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const listId = useId();
  const offered = suggestions.filter((tag) => !value.some((existing) => existing.toLowerCase() === tag.toLowerCase()));

  const commit = (text: string) => {
    const next = addTag(value, text);
    if (next.length !== value.length) onChange(next);
    setDraft('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      commit(draft);
    } else if (event.key === 'Backspace' && !draft && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className="space-y-2" data-testid={testId}>
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={describedBy ? undefined : 'tags'}>
          {value.map((tag) => (
            <li key={tag} className="inline-flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 pr-1 pl-2.5 text-xs" data-testid={testId ? `${testId}-chip` : undefined}>
              {tag}
              <button
                type="button"
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={removeLabel(tag)}
                disabled={disabled}
                onClick={() => onChange(value.filter((existing) => existing !== tag))}
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        id={id}
        value={draft}
        list={offered.length > 0 ? listId : undefined}
        maxLength={MAX_TAG_LENGTH}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => {
          const text = event.target.value;
          // A suggestion picked from the list, or a pasted "a, b, c", is added at once.
          if (text.includes(',')) {
            let next = [...value];
            for (const part of text.split(',')) next = addTag(next, part);
            onChange(next);
            setDraft('');
            return;
          }
          // Picked from the suggestion list (not merely typed): added at once.
          const inputType = (event.nativeEvent as InputEvent).inputType;
          if ((inputType === 'insertReplacementText' || inputType === undefined) && offered.some((tag) => tag === text)) {
            commit(text);
            return;
          }
          setDraft(text);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => (draft.trim() ? commit(draft) : undefined)}
      />
      {offered.length > 0 ? (
        <datalist id={listId}>
          {offered.map((tag) => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
      ) : null}
    </div>
  );
}
