import type { ReactNode } from 'react'
import { SectionMark, type SectionKind } from '@/components/section-mark'

export function SectionHeading({ kind, title, meta, tools, compact, className = '' }: {
  kind: SectionKind
  title: ReactNode
  meta?: ReactNode
  tools?: ReactNode
  compact?: boolean
  className?: string
}) {
  return (
    <header className={'section-heading ' + className} data-compact={compact || undefined}>
      <div className="section-identity">
        <SectionMark kind={kind} />
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
          {meta && <div className="section-meta">{meta}</div>}
        </div>
      </div>
      {tools && <div className="section-tools">{tools}</div>}
    </header>
  )
}
