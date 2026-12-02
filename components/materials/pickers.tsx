'use client';

import { useEffect, useState, type ReactNode } from 'react';

import { PlusIcon } from 'lucide-react';

import { SearchCombobox, type ComboboxOption } from '@/components/materials/SearchCombobox';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { useMaterials, type MaterialItem } from '@/hooks/useMaterials';
import { useSupplierOptions } from '@/hooks/useSupplierOptions';
import { translate } from '@/lib/i18n/messages';
import { formatQuantityWithUnit } from '@/lib/materials/ui-format';

/** Debounced copy of a value (300 ms), so typing does not fire one request per key. */
function useDebounced(value: string, delay = 300): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export type PickedMaterial = Pick<MaterialItem, '_id' | 'name' | 'unit' | 'sku' | 'available'>;

/**
 * M06/F1–F2: material combobox (search by name or SKU among active materials, free stock shown as a hint).
 * `onCreate` adds the "Create material “…”" inline action (only passed when the user has materials:create).
 */
export function MaterialCombobox({
  inputId,
  selected,
  onSelect,
  onCreate,
  invalid,
  describedBy,
  testId,
}: {
  inputId: string;
  selected: PickedMaterial | null;
  onSelect: (material: PickedMaterial | null) => void;
  onCreate?: (name: string) => void;
  invalid?: boolean;
  describedBy?: string;
  testId?: string;
}): ReactNode {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const [query, setQuery] = useState('');
  const search = useDebounced(query);
  const { materials, isLoading } = useMaterials({ search, isActive: 'true', limit: 20 });
  const byId = new Map(materials.map((material) => [material._id, material]));
  const options: ComboboxOption[] = materials.map((material) => ({
    id: material._id,
    label: material.sku ? `${material.name} · ${material.sku}` : material.name,
    hint: t('availableHint', { quantity: formatQuantityWithUnit(locale, material.available, material.unit) }),
  }));
  const selectedOption = selected ? { id: selected._id, label: selected.sku ? `${selected.name} · ${selected.sku}` : selected.name } : null;
  const trimmed = query.trim();
  return (
    <SearchCombobox
      inputId={inputId}
      query={query}
      onQueryChange={setQuery}
      options={options}
      loading={isLoading}
      selected={selectedOption}
      onSelect={(option) => {
        const material = option ? byId.get(option.id) : null;
        onSelect(material ? { _id: material._id, name: material.name, unit: material.unit, sku: material.sku, available: material.available } : null);
      }}
      placeholder={t('materialSearchPlaceholder')}
      emptyText={isLoading ? t('searching') : t('noMaterialMatch')}
      clearLabel={t('clearMaterial')}
      invalid={invalid}
      describedBy={describedBy}
      testId={testId}
      footer={
        onCreate && trimmed ? (
          <Button type="button" variant="ghost" size="sm" className="min-h-11 w-full justify-start sm:min-h-9" onClick={() => onCreate(trimmed)} data-testid={testId ? `${testId}-create` : undefined}>
            <PlusIcon className="size-4" aria-hidden />
            <span className="truncate">{t('createNamed', { name: trimmed })}</span>
          </Button>
        ) : null
      }
    />
  );
}

/** M06/F1–F2: supplier combobox (GET /api/suppliers, needs suppliers:view). */
export function SupplierCombobox({
  inputId,
  selected,
  onSelect,
  testId,
}: {
  inputId: string;
  selected: { id: string; label: string } | null;
  onSelect: (supplier: { id: string; label: string; email: string | null } | null) => void;
  testId?: string;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `materials.ui.${key}`);
  const [query, setQuery] = useState('');
  const search = useDebounced(query);
  const { suppliers, isLoading } = useSupplierOptions(search);
  const byId = new Map(suppliers.map((supplier) => [supplier._id, supplier]));
  return (
    <SearchCombobox
      inputId={inputId}
      query={query}
      onQueryChange={setQuery}
      options={suppliers.map((supplier) => ({ id: supplier._id, label: supplier.name || supplier._id, hint: supplier.email ?? undefined }))}
      loading={isLoading}
      selected={selected}
      onSelect={(option) => {
        const supplier = option ? byId.get(option.id) : null;
        onSelect(supplier ? { id: supplier._id, label: supplier.name, email: supplier.email } : null);
      }}
      placeholder={t('supplierSearchPlaceholder')}
      emptyText={isLoading ? t('searching') : t('noSupplierMatch')}
      clearLabel={t('clearSupplier')}
      testId={testId}
    />
  );
}
