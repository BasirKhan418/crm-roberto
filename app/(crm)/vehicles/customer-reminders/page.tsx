'use client';

import { MaintenancePage } from '@/components/vehicles/MaintenanceList';

/** Garages: « Rappels clients », the open reminders the customer is told about, with the state of their email (§13). */
export default function CustomerRemindersPage() {
  return <MaintenancePage customer />;
}
