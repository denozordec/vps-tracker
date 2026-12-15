import type { ReactElement, ReactNode } from 'react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@cfdm/ui/components/sheet'
import { LoadingButton } from './loading-button'

interface FormSheetProps {
  trigger?: ReactElement | null
  title: string
  description?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onSubmit?: () => void
  submitLabel?: string
  submitting?: boolean
  submitDisabled?: boolean
  children: ReactNode
}

export function FormSheet({
  trigger,
  title,
  description,
  open,
  onOpenChange,
  onSubmit,
  submitLabel = 'Сохранить',
  submitting,
  submitDisabled,
  children,
}: FormSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {trigger ? <SheetTrigger render={trigger} /> : null}
      <SheetContent
        side="right"
        className="w-full gap-0 overflow-hidden p-0 sm:max-w-md"
      >
        <SheetHeader className="shrink-0 gap-1 border-b pr-12 sm:pl-5">
          <SheetTitle className="font-semibold tracking-tight">{title}</SheetTitle>
          {description ? <SheetDescription className="text-[13px] leading-5">{description}</SheetDescription> : null}
        </SheetHeader>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault()
            onSubmit?.()
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-5">
            {children}
          </div>
          {onSubmit ? (
            <SheetFooter className="shrink-0 border-t bg-muted/25 sm:flex-row sm:justify-end sm:px-5">
              <LoadingButton type="submit" loading={submitting} disabled={submitDisabled}>
                {submitLabel}
              </LoadingButton>
            </SheetFooter>
          ) : null}
        </form>
      </SheetContent>
    </Sheet>
  )
}
