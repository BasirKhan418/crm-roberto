'use client';

import { Skeleton } from '@/components/ui/skeleton';
import { useClaimDocuments, type ClaimItem } from '@/hooks/useClaims';

import { PortalAccessPanel } from './PortalAccessPanel';

/** Garage portal (§18): read-only insurer / expert links of a claim, sharing only the documents chosen. */
export function ClaimPortalTab({ claim, canEdit }: { claim: ClaimItem; canEdit: boolean }) {
  const { documents, isLoading } = useClaimDocuments(claim._id);
  if (isLoading) return <Skeleton className="h-40 w-full rounded-2xl" />;
  return (
    <PortalAccessPanel
      target={{ kind: 'claim', claimId: claim._id }}
      canEdit={canEdit}
      claim={{
        documents: (documents ?? []).map((document) => ({ _id: document._id, name: document.name, kind: document.kind })),
        insurerEmail: claim.insurerEmail,
        expertEmail: claim.expertEmail,
        hasInsurer: Boolean(claim.insurer),
        hasExpert: Boolean(claim.expert),
      }}
    />
  );
}
