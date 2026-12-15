'use client';

/**
 * Test report v3 (I6, I15, I23): the shared unit suggestions, rendered once per page as a <datalist>. A unit
 * input points at it with list={UNIT_DATALIST_ID}: the user picks forfait, pièce, m²… or types their own.
 */
import { unitLabels } from '@/lib/units/catalog';

export const UNIT_DATALIST_ID = 'roby-unit-options';

export function UnitDatalist({ locale, id = UNIT_DATALIST_ID }: { locale: 'en' | 'fr'; id?: string }) {
  return (
    <datalist id={id}>
      {unitLabels(locale).map((label) => (
        <option key={label} value={label} />
      ))}
    </datalist>
  );
}
