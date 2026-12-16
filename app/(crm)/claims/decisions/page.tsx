'use client';

import { Suspense } from 'react';

import { ClaimsPageContent } from '@/components/garage/claims/ClaimsPage';

/** Garages, menu « Sinistres & Assurances » (§1): the claims of the "decisions" stage (lib/garage/claims.ts CLAIM_STAGES). */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <ClaimsPageContent stage="decisions" />
    </Suspense>
  );
}
