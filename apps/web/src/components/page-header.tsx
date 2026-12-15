import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const PageActions = createContext<HTMLDivElement | null>(null)

interface PageHeaderProps {
  title: string
  description?: string
  actions?: ReactNode
}

export function PageHeader({ title, description, actions }: PageHeaderProps) {
  const target = useContext(PageActions)
  if (!target || !actions) return null
  return createPortal(<div role="group" aria-label={title} title={description}>{actions}</div>,target)
}
