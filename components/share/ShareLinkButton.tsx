'use client';

import { useState } from 'react';

import { Link2Icon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { ShareDialog } from '@/components/share/ShareDialog';
import { Button } from '@/components/ui/button';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';

/**
 * M03/F5: "Share link" next to the send actions of a quote/invoice detail page. Rendered only when the server would
 * accept it (D35): Business Center on, documents:view and quotes:view / invoices:view.
 */
export function ShareLinkButton({ resourceType, resourceId, name, className }: { resourceType: 'quote' | 'invoice'; resourceId: string; name: string; className?: string }) {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const [open, setOpen] = useState(false);
  const access = (moduleKey: 'documents' | 'quotes' | 'invoices') => hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action: 'view' });
  const allowed = Boolean(user) && user?.featureFlags?.businessCenter !== false && access('documents') && access(resourceType === 'quote' ? 'quotes' : 'invoices');
  if (!allowed) return null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" className={className} onClick={() => setOpen(true)} data-testid="share-open">
        <Link2Icon className="size-3.5" aria-hidden />
        {translate(locale, 'share.ui.button')}
      </Button>
      {open ? <ShareDialog open={open} onOpenChange={setOpen} resource={{ resourceType: resourceType === 'quote' ? 'quote_pdf' : 'invoice_pdf', resourceId, name }} /> : null}
    </>
  );
}
