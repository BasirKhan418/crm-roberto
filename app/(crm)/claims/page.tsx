'use client';

import { Suspense } from 'react';

import { ClaimsPageContent } from '@/components/garage/claims/ClaimsPage';

/** Garage sector (§9): insurance claims (projects:view, garages). ?new=1&clientId&vehicleId&projectId opens the form prefilled. */
export default function ClaimsPage() {
  return (
    <Suspense fallback={null}>
      <ClaimsPageContent stage={null} />
    </Suspense>
  );
}
