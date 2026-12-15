import { createContext, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, Outlet, useRouterState } from '@tanstack/react-router'
import {
  BellIcon,
  PlugIcon,
  RefreshCwIcon,
  SaveIcon,
  SettingsIcon,
} from 'lucide-react'

import { PageShell } from '@/components/page-shell'
import { PageHeader } from '@/components/page-header'
import { SectionHeading } from '@/components/section-heading'
import { LoadingButton } from '@/components/loading-button'
import { Tabs, TabsList, TabsTrigger } from '@cfdm/ui/components/tabs'
import '@/styles/settings.css'

const SaveTarget = createContext<HTMLDivElement | null>(null)

export function SettingsSave({ dirty, loading }: { dirty: boolean; loading: boolean }) {
  const target = useContext(SaveTarget)
  return target && createPortal(
    <LoadingButton type="submit" form="settings-form" size="sm" loading={loading} disabled={!dirty}>
      {!loading && <SaveIcon data-icon="inline-start" aria-hidden />}
      Сохранить
    </LoadingButton>,
    target,
  )
}

export interface SettingsTabConfig {
  id: string
  to: string
  label: string
  description?: string
  icon?: ReactNode
  exact?: boolean
}

const DEFAULT_TABS: SettingsTabConfig[] = [
  {
    id: 'general',
    to: '/settings',
    label: 'Общие',
    description: 'Валюта, поля VPS и резервные копии',
    exact: true,
    icon: <SettingsIcon className="size-4" aria-hidden="true" />,
  },
  {
    id: 'sync',
    to: '/settings/sync',
    label: 'Синхронизация',
    description: 'Расписание обновлений от хостеров',
    icon: <RefreshCwIcon className="size-4" aria-hidden="true" />,
  },
  {
    id: 'notifications',
    to: '/settings/notifications',
    label: 'Уведомления',
    description: 'Каналы, события и история доставки',
    icon: <BellIcon className="size-4" aria-hidden="true" />,
  },
  {
    id: 'integrations',
    to: '/settings/integrations',
    label: 'Интеграции',
    description: 'Меню приложений и привязка доменов к VPS',
    icon: <PlugIcon className="size-4" aria-hidden="true" />,
  },
]

interface SettingsShellProps {
  title?: string
  description?: string
  tabs?: SettingsTabConfig[]
}

/** Settings shell — line tabs on top (design «VPS-Tracker»); sections: https://reui.io/preview/base/settings-16 */
export function SettingsShell({
  title = 'Настройки',
  description = 'Параметры приложения и связи с другими сервисами',
  tabs = DEFAULT_TABS,
}: SettingsShellProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [saveTarget, setSaveTarget] = useState<HTMLDivElement | null>(null)
  const active =
    tabs.find((tab) =>
      tab.exact ? pathname === tab.to || pathname === `${tab.to}/` : pathname.startsWith(tab.to),
    ) ?? tabs[0]

  return (
    <PageShell className="settings-shell">
      <PageHeader title={title} description={description} />
      <SectionHeading
        kind="settings"
        title={title}
        meta={active?.description ?? description}
        tools={<div ref={setSaveTarget} className="empty:hidden" />}
      />
      {tabs.length > 1 ? (
        <Tabs value={active?.id}>
          <TabsList variant="line" aria-label="Разделы настроек">
            {tabs.map((tab) => (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                nativeButton={false}
                render={<Link to={tab.to} />}
              >
                {tab.icon}
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : null}
      <SaveTarget.Provider value={saveTarget}>
        <Outlet />
      </SaveTarget.Provider>
    </PageShell>
  )
}
