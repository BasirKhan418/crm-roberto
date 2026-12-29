"use client"

import * as React from "react"
import { Dialog as SheetPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { useWindowGuard, useWindowGuardRef, WindowGuardProvider, type WindowGuardOption } from "@/components/ui/window-guard"
import { XIcon } from "lucide-react"

/** `guard`: see components/ui/window-guard.tsx (asks before closing a window that was changed). */
function Sheet({ open, defaultOpen, onOpenChange, guard, children, ...props }: React.ComponentProps<typeof SheetPrimitive.Root> & { guard?: WindowGuardOption }) {
  const state = useWindowGuard({ open, defaultOpen, onOpenChange, guard })
  return (
    <WindowGuardProvider attach={state.attach}>
      <SheetPrimitive.Root data-slot="sheet" {...props} open={state.open} onOpenChange={state.onOpenChange}>
        {children}
      </SheetPrimitive.Root>
    </WindowGuardProvider>
  )
}

function SheetTrigger({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ref,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
}) {
  const contentRef = useWindowGuardRef(ref)
  return (
    <SheetPortal>
      <SheetOverlay className={side === "right" ? "md:bg-black/30" : undefined} />
      <SheetPrimitive.Content
        ref={contentRef}
        data-slot="sheet-content"
        data-side={side}
        className={cn(
          "fixed z-50 flex flex-col gap-4 bg-popover bg-clip-padding text-sm text-popover-foreground shadow-lg transition duration-200 ease-in-out data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:max-h-[var(--app-viewport-height)] data-[side=bottom]:border-t data-[side=bottom]:pb-[calc(var(--app-safe-area-bottom)+var(--app-keyboard-inset-height))] data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-[var(--app-viewport-height)] data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-x-0 data-[side=right]:bottom-0 data-[side=right]:mx-auto data-[side=right]:h-auto data-[side=right]:max-h-[calc(var(--app-viewport-height)-0.75rem)] data-[side=right]:w-full data-[side=right]:overflow-y-auto data-[side=right]:rounded-t-2xl data-[side=right]:border-t data-[side=right]:pb-[calc(var(--app-safe-area-bottom)+var(--app-keyboard-inset-height))] data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:max-h-[var(--app-viewport-height)] data-[side=top]:border-b data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm scroll-pb-[calc(5rem+var(--app-keyboard-inset-height))] data-open:animate-in data-open:fade-in-0 data-[side=bottom]:data-open:slide-in-from-bottom-10 data-[side=left]:data-open:slide-in-from-left-10 data-[side=right]:data-open:slide-in-from-bottom-10 data-[side=top]:data-open:slide-in-from-top-10 data-closed:animate-out data-closed:fade-out-0 data-[side=bottom]:data-closed:slide-out-to-bottom-10 data-[side=left]:data-closed:slide-out-to-left-10 data-[side=right]:data-closed:slide-out-to-bottom-10 data-[side=top]:data-closed:slide-out-to-top-10",
          // A "right" panel is a bottom sheet on phones and, from md (768 px) up, a centred dialog that fits its
          // content. Callers keep setting the width (sm:max-w-*).
          "data-[side=right]:md:right-auto data-[side=right]:md:bottom-auto data-[side=right]:md:top-1/2 data-[side=right]:md:left-1/2 data-[side=right]:md:-translate-x-1/2 data-[side=right]:md:-translate-y-1/2 data-[side=right]:md:max-h-[calc(var(--app-viewport-height)-4rem)] data-[side=right]:md:w-[calc(100%-3rem)] data-[side=right]:md:rounded-2xl data-[side=right]:md:border data-[side=right]:md:pb-0 data-[side=right]:md:shadow-2xl data-[side=right]:md:data-open:[--tw-enter-translate-y:0] data-[side=right]:md:data-open:zoom-in-95 data-[side=right]:md:data-closed:[--tw-exit-translate-y:0] data-[side=right]:md:data-closed:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close data-slot="sheet-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-3 right-3"
              size="icon-sm"
            >
              <XIcon
              />
              <span className="sr-only">Close</span>
            </Button>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  )
}

/** Client report 27 Dec 2026 BUG-05: the right padding keeps a long title clear of the close button (12 + 28 px). */
function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex min-w-0 flex-col gap-0.5 p-4 pr-14", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn(
        "min-w-0 font-heading text-base font-medium [overflow-wrap:anywhere] text-foreground",
        className
      )}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
