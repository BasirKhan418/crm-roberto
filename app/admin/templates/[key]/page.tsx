'use client';

import { useState } from 'react';

import Link from 'next/link';
import { useParams } from 'next/navigation';

import { useLocale } from '@/components/providers/locale-provider';
import { useAdminTemplate } from '@/components/admin/templates/template-admin-api';
import { templateAdminMessages } from '@/components/admin/templates/template-admin-text';
import { TemplateEditor } from '@/components/admin/templates/TemplateEditor';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import type { EditorTab } from '@/lib/templates/template-editor';

/** M09/F5: Super Admin template builder for one industry template (tabs General … Modules). */
export default function AdminTemplateEditorPage() {
  const params = useParams<{ key: string }>();
  const key = typeof params?.key === 'string' ? params.key : null;
  const { locale } = useLocale();
  const t = templateAdminMessages[locale].editor;
  const { item, error, isLoading, mutate } = useAdminTemplate(key);
  const [tab, setTab] = useState<EditorTab>('general');

  if (isLoading) {
    return (
      <Card>
        <CardContent className="space-y-3 py-6" role="status" aria-label={t.back}>
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-64 w-full" />
        </CardContent>
      </Card>
    );
  }

  if (error || !item) {
    return (
      <Card>
        <CardContent className="space-y-3 py-6">
          <ErrorMessage message={error?.status === 404 ? t.notFound : error?.message || t.loadError} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t.retry}
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link href="/admin/templates">{t.back}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <TemplateEditor
      key={`${item.key}:${item.version}:${item.isPublished}:${item.updatedAt ?? ''}`}
      item={item}
      tab={tab}
      onTabChange={setTab}
      onSaved={(saved) => void mutate({ success: true, item: saved }, { revalidate: true })}
    />
  );
}
