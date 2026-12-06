'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';

import { AlertTriangleIcon, CameraIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import type { UploaderMode } from '@/components/projects/media/MediaUploader';
import { Button } from '@/components/ui/button';
import { useAuthMe } from '@/hooks/useAuthMe';
import { showsConstruction } from '@/lib/industry/modules';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';

// The uploader (form + upload queue) loads only when a button is pressed: /field stays light on phones.
const MediaUploaderPanel = dynamic(() => import('@/components/projects/media/MediaUploader').then((module) => module.MediaUploaderPanel), { ssr: false });

/** projectMedia:create with the construction feature (the buttons are hidden otherwise). */
export function useCanCreateProjectMedia(): boolean {
  const { user } = useAuthMe();
  return showsConstruction(user) && hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projectMedia', action: 'create' });
}

/**
 * M06/F3: the two big /field buttons of an assigned project: "Take photo" (the uploader with the camera button and the
 * picker) and "Report a problem" (defect / incident / unexpected, comment required; managers are notified by the API).
 */
export function FieldMediaActions({ projectId, projectLabel, online }: { projectId: string; projectLabel: string; online: boolean }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `projectMedia.ui.field.${key}`);
  const [mode, setMode] = useState<UploaderMode | null>(null);
  return (
    <div className="grid grid-cols-2 gap-2" data-testid={`field-media-actions-${projectId}`}>
      <Button type="button" className="min-h-14 w-full whitespace-normal" disabled={!online} onClick={() => setMode('standard')} data-testid="field-take-photo">
        <CameraIcon className="size-5 shrink-0" aria-hidden />
        {t('takePhoto')}
      </Button>
      <Button type="button" variant="outline" className="min-h-14 w-full whitespace-normal" disabled={!online} onClick={() => setMode('problem')} data-testid="field-report-problem">
        <AlertTriangleIcon className="size-5 shrink-0" aria-hidden />
        {t('reportProblem')}
      </Button>
      {mode ? (
        <MediaUploaderPanel
          open
          onOpenChange={(open) => {
            if (!open) setMode(null);
          }}
          projectId={projectId}
          projectLabel={projectLabel}
          mode={mode}
        />
      ) : null}
    </div>
  );
}
