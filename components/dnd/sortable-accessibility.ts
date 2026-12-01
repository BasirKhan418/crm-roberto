import type { Announcements, ScreenReaderInstructions, UniqueIdentifier } from '@dnd-kit/core';

import { translate, type TranslationLocale } from '@/lib/i18n/messages';

/**
 * M02/T7: localized dnd-kit screen-reader texts for sortable lists (keyboard reordering). dnd-kit's
 * defaults are English-only and announce internal ids; these announce the item labels in EN/FR.
 */
export function sortableAccessibility(
  locale: TranslationLocale,
  labelOf: (id: UniqueIdentifier) => string
): { announcements: Announcements; screenReaderInstructions: ScreenReaderInstructions } {
  const t = (key: string, replacements: Record<string, string>) => translate(locale, `sortable.${key}`, replacements);
  return {
    screenReaderInstructions: { draggable: translate(locale, 'sortable.instructions') },
    announcements: {
      onDragStart: ({ active }) => t('pickedUp', { label: labelOf(active.id) }),
      onDragOver: ({ active, over }) =>
        over ? t('movedOver', { label: labelOf(active.id), over: labelOf(over.id) }) : t('movedNowhere', { label: labelOf(active.id) }),
      onDragEnd: ({ active, over }) =>
        over ? t('dropped', { label: labelOf(active.id), over: labelOf(over.id) }) : t('droppedNowhere', { label: labelOf(active.id) }),
      onDragCancel: ({ active }) => t('cancelled', { label: labelOf(active.id) }),
    },
  };
}
