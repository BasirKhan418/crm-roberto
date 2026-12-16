'use client';

import { useState } from 'react';

import { ChevronDownIcon, HistoryIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';
import { useSWRConfig } from 'swr';

import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useProjectBilling } from '@/hooks/useProjectBilling';
import { formatCents } from '@/lib/construction/billing-ui';
import { sendWorkflowRequest, useActiveWorkflow, useWorkflowHistory, workflowHistoryKey, type WorkflowItem } from '@/hooks/useWorkflows';
import { hasModuleActionAccess } from '@/lib/route-access';
import { MAX_WORKFLOW_COMMENT_LENGTH, WORKFLOW_ENTITY_MODULE, type WorkflowEntity } from '@/lib/workflows/constants';
import { allowedNextSteps, effectiveStep, findStep, withFreeMoves } from '@/lib/workflows/engine';
import { cn } from '@/lib/utils';

import { localizedName, resolveWorkflowMessage, workflowText, WorkflowStepBadge, type Locale } from './workflow-ui';

type RecordEntity = WorkflowEntity;

function stepLabel(workflow: WorkflowItem, key: string | null, locale: Locale): string {
  if (!key) return '';
  const step = findStep(workflow, key);
  return step ? localizedName(step.label, locale) || key : key;
}

function formatDateTime(value: string | null, locale: Locale): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function HistoryList({ entity, recordId, workflow, locale }: { entity: RecordEntity; recordId: string; workflow: WorkflowItem; locale: Locale }) {
  const t = workflowText(locale);
  const { history, isLoading, error } = useWorkflowHistory(entity, recordId);
  if (isLoading) return <Skeleton className="h-16 w-full" />;
  if (error) return <p className="text-sm text-destructive">{t('loadFailed')}</p>;
  if (history.length === 0) return <p className="text-sm text-muted-foreground">{t('historyEmpty')}</p>;
  return (
    <ol className="max-h-72 space-y-3 overflow-y-auto pr-1" data-testid="wf-history-list">
      {[...history].reverse().map((entry, index) => (
        <li key={`${entry.at ?? ''}-${index}`} className="space-y-0.5 border-l-2 border-border pl-3 text-sm" data-testid="wf-history-item">
          <p className="font-medium">
            {entry.from
              ? `${stepLabel(workflow, entry.from, locale)} → ${stepLabel(workflow, entry.to, locale)}`
              : t('historyStart', { step: stepLabel(workflow, entry.to, locale) })}
          </p>
          <p className="text-xs text-muted-foreground">
            {formatDateTime(entry.at, locale)} · {t('historyBy', { name: entry.by?.name || t('unknownUser') })}
          </p>
          {entry.comment ? <p className="whitespace-pre-wrap text-xs italic text-foreground/80">“{entry.comment}”</p> : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * M02/F6: internal workflow step of a record (client, supplier, quote, invoice). Shown only when the
 * entity has an active workflow. It offers ONLY the next steps the user's role may use (engine
 * allowedNextSteps), asks for a comment when the move requires one and waits for the server (no
 * optimistic update). Independent of the record's standard status (e.g. the quote StatusChanger).
 */
export function WorkflowStepControl({
  entity,
  recordId,
  workflowStep,
  locale,
  onChanged,
  className,
  label,
}: {
  entity: RecordEntity;
  recordId: string;
  workflowStep: string | null | undefined;
  locale: Locale;
  onChanged?: () => void | Promise<void>;
  className?: string;
  /** Caption before the step; default "Internal step". */
  label?: string;
}) {
  const t = workflowText(locale);
  const { user } = useAuthMe();
  const { workflow } = useActiveWorkflow(entity);
  const { mutate: globalMutate } = useSWRConfig();
  // Step confirmed by the server for the current prop value (dropped as soon as the parent reloads the record).
  const [confirmed, setConfirmed] = useState<{ base: string | null | undefined; step: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [commentFor, setCommentFor] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Client report B8: closing a project is confirmed, with what is still unpaid or not invoiced.
  const [closeFor, setCloseFor] = useState<{ to: string; requireComment: boolean } | null>(null);
  const { summary: closeBilling } = useProjectBilling(entity === 'project' && closeFor ? recordId : null);

  if (!workflow) return null;

  const stored = confirmed && confirmed.base === workflowStep ? confirmed.step : workflowStep;
  const current = effectiveStep(workflow, stored);
  const currentStep = findStep(workflow, current);
  const hasEditPermission = hasModuleActionAccess({
    role: user?.role,
    modulePermissions: user?.modulePermissions,
    moduleKey: WORKFLOW_ENTITY_MODULE[entity],
    action: 'edit',
  });
  const options = user ? allowedNextSteps({ def: entity === 'project' ? withFreeMoves(workflow) : workflow, from: current, role: user.role, hasEditPermission }) : [];

  async function move(to: string, text: string | null) {
    setPending(true);
    try {
      const result = await sendWorkflowRequest<{ item?: { workflowStep?: string } }>('/api/workflows/transition', 'POST', {
        entity,
        recordId,
        to,
        comment: text,
      });
      if (!result.ok) {
        const message = resolveWorkflowMessage(locale, result.message, t('moveFailed'));
        if (result.issues.some((issue) => issue.field === 'comment')) {
          setCommentFor(to);
          setCommentError(message);
        } else {
          toast.error(message);
        }
        return;
      }
      const next = result.data?.item?.workflowStep ?? to;
      setConfirmed({ base: workflowStep, step: next });
      setCommentFor(null);
      setComment('');
      setCommentError(null);
      toast.success(t('moved', { step: stepLabel(workflow!, next, locale) }));
      await globalMutate(workflowHistoryKey(entity, recordId));
      await onChanged?.();
    } catch {
      toast.error(t('moveFailed'));
    } finally {
      setPending(false);
    }
  }

  function choose(to: string, requireComment: boolean, confirmed = false) {
    if (!confirmed && entity === 'project' && findStep(workflow!, to)?.isFinal) {
      setCloseFor({ to, requireComment });
      return;
    }
    if (requireComment) {
      setComment('');
      setCommentError(null);
      setCommentFor(to);
      return;
    }
    void move(to, null);
  }

  const commentStep = commentFor ? stepLabel(workflow, commentFor, locale) : '';

  return (
    <div
      data-testid="wf-control"
      className={cn('flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 px-2.5 py-1.5 print:hidden', className)}
    >
      <span className="text-xs font-medium text-muted-foreground">{label ?? t('internalStep')}</span>
      <WorkflowStepBadge
        label={currentStep ? localizedName(currentStep.label, locale) || currentStep.key : '—'}
        color={currentStep?.color}
        testId="wf-current"
      />
      {options.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="h-8" disabled={pending} data-testid="wf-move">
              {pending ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
              {t('moveTo')}
              <ChevronDownIcon className="size-3.5" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto min-w-48">
            {options.map((option) => (
              <DropdownMenuItem key={option.step.key} data-testid={`wf-next-${option.step.key}`} onSelect={() => choose(option.step.key, option.requireComment)}>
                <WorkflowStepBadge label={localizedName(option.step.label, locale) || option.step.key} color={option.step.color} />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : user ? (
        <span className="text-xs text-muted-foreground" data-testid="wf-no-next">
          {t('noNextStep')}
        </span>
      ) : null}
      <Popover open={historyOpen} onOpenChange={setHistoryOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2" aria-label={t('history')} data-testid="wf-history">
            <HistoryIcon className="size-4" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] space-y-2">
          <p className="text-sm font-semibold">{t('history')}</p>
          {historyOpen ? <HistoryList entity={entity} recordId={recordId} workflow={workflow} locale={locale} /> : null}
        </PopoverContent>
      </Popover>

      <AlertDialog open={closeFor !== null} onOpenChange={(open) => !open && setCloseFor(null)}>
        <AlertDialogContent data-testid="wf-close-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('closeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('closeDescription', { step: closeFor ? stepLabel(workflow, closeFor.to, locale) : '' })}</AlertDialogDescription>
          </AlertDialogHeader>
          {closeBilling ? (
            <ul className="space-y-1 text-sm" data-testid="wf-close-billing">
              {closeBilling.OUT > 0 ? <li className="font-medium text-destructive">{t('closeUnpaid', { amount: formatCents(locale, closeBilling.OUT) })}</li> : null}
              {closeBilling.WNI > 0 ? <li className="font-medium text-amber-700 dark:text-amber-400">{t('closeNotInvoiced', { amount: formatCents(locale, closeBilling.WNI) })}</li> : null}
              {closeBilling.OUT <= 0 && closeBilling.WNI <= 0 ? <li className="text-muted-foreground">{t('closeAllSettled')}</li> : null}
            </ul>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{t('closeKeep')}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="wf-close-confirm"
              onClick={() => {
                const target = closeFor;
                setCloseFor(null);
                if (target) choose(target.to, target.requireComment, true);
              }}
            >
              {t('closeConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={commentFor !== null} onOpenChange={(open) => !open && !pending && setCommentFor(null)}>
        <DialogContent>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!commentFor) return;
              if (!comment.trim()) {
                setCommentError(t('commentHint'));
                return;
              }
              void move(commentFor, comment.trim());
            }}
          >
            <DialogHeader>
              <DialogTitle>{t('commentTitle', { step: commentStep })}</DialogTitle>
              <DialogDescription>{t('commentHint')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="wf-comment">{t('commentLabel')}</Label>
              <Textarea
                id="wf-comment"
                data-testid="wf-comment"
                value={comment}
                maxLength={MAX_WORKFLOW_COMMENT_LENGTH}
                aria-invalid={commentError ? true : undefined}
                aria-describedby={commentError ? 'wf-comment-error' : undefined}
                onChange={(event) => {
                  setComment(event.target.value);
                  if (commentError) setCommentError(null);
                }}
                rows={4}
              />
              {commentError ? (
                <p id="wf-comment-error" className="text-sm text-destructive" data-testid="wf-comment-error">
                  {commentError}
                </p>
              ) : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCommentFor(null)} disabled={pending}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={pending} data-testid="wf-comment-submit">
                {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                {t('confirmMove')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
