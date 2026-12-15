import { type ReactNode } from 'react'

import { cn } from '@cfdm/ui/lib/utils'
import {
  Frame,
  FrameDescription,
  FrameFooter,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from '@/components/reui/frame'

interface SettingsCardProps {
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  className?: string
  contentClassName?: string
  footerClassName?: string
  headerClassName?: string
}

/** Settings section Frame — preview https://reui.io/preview/base/settings-16 · https://reui.io/preview/base/settings-3 */
export function SettingsCard({
  title,
  description,
  children,
  footer,
  className,
  contentClassName,
  footerClassName,
  headerClassName,
}: SettingsCardProps) {
  return (
    <Frame spacing="sm" className={cn('w-full settings-section', className)}>
      <FrameHeader
        className={cn('gap-0.5', headerClassName)}
      >
        <FrameTitle>{title}</FrameTitle>
        {description ? <FrameDescription>{description}</FrameDescription> : null}
      </FrameHeader>
      <FramePanel className="flex flex-col gap-0 p-0">
        <div className={cn('min-w-0', contentClassName)}>{children}</div>

        {footer ? (
          <FrameFooter
            className={cn(
              'flex-row flex-wrap justify-end gap-2 border-t border-border/50 px-5 py-3',
              footerClassName,
            )}
          >
            {footer}
          </FrameFooter>
        ) : null}
      </FramePanel>
    </Frame>
  )
}
