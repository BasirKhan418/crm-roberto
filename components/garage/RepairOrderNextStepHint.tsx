'use client';

import { useState } from 'react';
import { ArrowRightIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { sendWorkflowRequest, useActiveWorkflow } from '@/hooks/useWorkflows';
import { resolveWorkflowMessage } from '@/components/workflows/workflow-ui';
import { translate } from '@/lib/i18n/messages';

/** Repair-order steps before the vehicle is ready (GARAGE_REPAIR_ORDER_STEPS order). */
const BEFORE_READY = ['scheduled', 'received', 'diagnosis', 'quote_sent', 'awaiting_insurance', 'waiting_parts', 'repairing', 'quality_control'];

/**
 * Garage report 18 Dec 2026 (RG4): the repair order's step follows the work. When an invoice is issued, or every
 * workshop task is finished while the order is being repaired, the order proposes « Prêt à récupérer » (one click,
 * through the normal step change and its history). Pure suggestion: nothing moves without the click.
 */
export function suggestReadyReason(input: {
  status: string;
  step: string | null | undefined;
  issuedInvoices: number;
  openTasks: number;
  tasks: number;
}): 'invoiced' | 'tasksDone' | null {
  if (!['draft', 'planned', 'in_progress'].includes(input.status)) return null;
  const step = input.step ?? 'scheduled';
  if (!BEFORE_READY.includes(step)) return null;
  if (input.issuedInvoices > 0) return 'invoiced';
  if (input.tasks > 0 && input.openTasks === 0 && (step === 'repairing' || step === 'quality_control')) return 'tasksDone';
  return null;
}

export function RepairOrderNextStepHint({
  projectId,
  status,
  step,
  issuedInvoices,
  openTasks,
  tasks,
  canEdit,
  onChanged,
}: {
  projectId: string;
  status: string;
  step: string | null | undefined;
  issuedInvoices: number;
  openTasks: number;
  tasks: number;
  canEdit: boolean;
  onChanged: () => Promise<unknown> | void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.repairOrder.nextStep.${key}`, vars);
  const { workflow } = useActiveWorkflow('project');
  const [pending, setPending] = useState(false);
  const ready = workflow?.steps.find((item) => item.key === 'ready');
  const reason = suggestReadyReason({ status, step, issuedInvoices, openTasks, tasks });
  if (!canEdit || !ready || !reason) return null;
  const label = (locale === 'fr' ? ready.label.fr : ready.label.en) || ready.label.en || ready.key;

  async function move() {
    setPending(true);
    const result = await sendWorkflowRequest('/api/workflows/transition', 'POST', { entity: 'project', recordId: projectId, to: 'ready', comment: null });
    setPending(false);
    if (!result.ok) {
      toast.error(resolveWorkflowMessage(locale, result.message, t('move', { step: label })));
      return;
    }
    toast.success(t('moved', { step: label }));
    await onChanged();
  }

  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100" data-testid="repair-order-next-step">
      <span>{t(reason)}</span>
      <Button type="button" size="sm" disabled={pending} onClick={() => void move()} data-testid="repair-order-next-step-move">
        {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <ArrowRightIcon className="size-4" aria-hidden />}
        {t('move', { step: label })}
      </Button>
    </div>
  );
}
