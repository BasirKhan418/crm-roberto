'use client';

import { SiteReminderRules } from '@/components/settings/site-reminder-rules';

/** M05/F4: site reminders (assignment start / departure, checklist not completed); access in app/settings/layout.tsx. */
export default function SiteRemindersSettingsPage() {
  return <SiteReminderRules />;
}
