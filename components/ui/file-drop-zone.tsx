'use client';

import { useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * QA A-09: the dashed upload area shared by every uploader (documents, tenders, project media).
 * - A click anywhere on the area opens the file picker (`onPick`); clicks on the controls inside it (buttons, links,
 *   inputs, labels) keep their own action, so "Take a photo" still opens the camera.
 * - Drag-and-drop works as before (`onFiles`), with the highlighted state while a file is over the area, also over
 *   its children (no flicker).
 * - Keyboard users keep the visible "Choose a file" button inside the area: the area itself is not a second button
 *   (no nested interactive controls).
 */
export function FileDropZone({
  onFiles,
  onPick,
  disabled = false,
  className,
  children,
  testId,
}: {
  onFiles: (files: FileList | null) => void;
  onPick: () => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
  testId?: string;
}) {
  const [dragging, setDragging] = useState(false);

  function onClick(event: MouseEvent<HTMLDivElement>) {
    if (disabled) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, select, textarea, label, [role="button"]')) return;
    onPick();
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!disabled) setDragging(true);
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    // Leaving for a child of the area is not leaving the area.
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setDragging(false);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (!disabled) onFiles(event.dataTransfer.files ?? null);
  }

  return (
    <div
      onClick={onClick}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      data-testid={testId}
      data-dragging={dragging ? 'true' : undefined}
      className={cn(
        'rounded-lg border-2 border-dashed text-center text-sm transition-colors',
        disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:border-primary/60 hover:bg-muted/40',
        dragging ? 'border-primary bg-primary/5' : 'border-border',
        className
      )}
    >
      {children}
    </div>
  );
}
