'use client';

import { useMemo } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { TableCell, TableHead } from '@/components/ui/table';
import { useCustomFields, type CustomFieldDefinitionItem } from '@/hooks/useCustomFields';
import type { CustomFieldEntity } from '@/lib/custom-fields/constants';
import { formatCustomValue } from '@/lib/custom-fields/values';

type Locale = 'en' | 'fr';
export type RecordWithCustomFields = { customFields?: Record<string, unknown> | null };

/**
 * A column for one `showInList` definition. Structurally a @tanstack/react-table ColumnDef
 * (id + header + accessorFn + cell), and also used directly by the plain shadcn tables of the lists.
 */
export type CustomFieldColumn<T extends RecordWithCustomFields> = {
  id: string;
  header: string;
  definition: CustomFieldDefinitionItem;
  accessorFn: (row: T) => string;
  cell: (context: { row: { original: T } }) => string;
};

export function customFieldColumns<T extends RecordWithCustomFields>(definitions: CustomFieldDefinitionItem[], locale: Locale): CustomFieldColumn<T>[] {
  return definitions
    .filter((def) => def.showInList && !def.archivedAt)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((definition) => {
      const accessorFn = (row: T) => formatCustomValue(definition, row.customFields?.[definition.key], locale);
      return {
        id: `cf.${definition.key}`,
        header: definition.label?.[locale] || definition.label?.en || definition.key,
        definition,
        accessorFn,
        cell: ({ row }: { row: { original: T } }) => accessorFn(row.original),
      };
    });
}

/** Loads the entity's definitions and returns its list columns in the current locale. */
export function useCustomFieldColumns<T extends RecordWithCustomFields>(entity: CustomFieldEntity) {
  const { locale } = useLocale();
  const { definitions } = useCustomFields(entity);
  return useMemo(() => customFieldColumns<T>(definitions, locale), [definitions, locale]);
}

export function CustomFieldHeads<T extends RecordWithCustomFields>({ columns }: { columns: CustomFieldColumn<T>[] }) {
  return (
    <>
      {columns.map((column) => (
        <TableHead key={column.id} data-testid={`cf-col-${column.definition.key}`}>
          {column.header}
        </TableHead>
      ))}
    </>
  );
}

export function CustomFieldCells<T extends RecordWithCustomFields>({ columns, row }: { columns: CustomFieldColumn<T>[]; row: T }) {
  return (
    <>
      {columns.map((column) => (
        <TableCell key={column.id} className="max-w-48 truncate" data-testid={`cf-cell-${column.definition.key}`}>
          {column.accessorFn(row) || '—'}
        </TableCell>
      ))}
    </>
  );
}

/** Mobile/card views: up to 2 custom values under the title (only non-empty ones). */
export function CustomFieldCardValues<T extends RecordWithCustomFields>({ columns, row, max = 2 }: { columns: CustomFieldColumn<T>[]; row: T; max?: number }) {
  const items = columns
    .map((column) => ({ column, text: column.accessorFn(row) }))
    .filter((item) => item.text)
    .slice(0, max);
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      {items.map(({ column, text }) => (
        <span key={column.id} className="truncate" data-testid={`cf-card-${column.definition.key}`}>
          <span className="font-medium text-foreground/70">{column.header}:</span> {text}
        </span>
      ))}
    </div>
  );
}
