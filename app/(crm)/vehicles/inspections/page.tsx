'use client';

import { MaintenancePage } from '@/components/vehicles/MaintenanceList';

/** Garages: « Contrôles techniques », the open technical inspection reminders of the company. */
export default function VehicleInspectionsPage() {
  return <MaintenancePage kind="inspection" />;
}
