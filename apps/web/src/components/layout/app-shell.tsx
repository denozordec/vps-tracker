import {
  LayoutDashboard,
  Server,
  ServerCog,
  Building2,
  Wallet,
  CreditCard,
  Coins,
  ChartColumnBig,
  ChartBar,
  Settings,
  RefreshCwIcon,
  FolderKanbanIcon,
  HistoryIcon,
  UsersIcon,
  Network,
  ShieldAlert,
  Globe,
  ChevronDownIcon, SearchIcon,
} from 'lucide-react'

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@cfdm/ui/components/sidebar'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@cfdm/ui/components/collapsible'
import { TooltipProvider } from '@cfdm/ui/components/tooltip'

import { Link, useRouterState } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useState, useEffect, type CSSProperties, type ReactNode } from 'react'

import { SystemMonitorPopover } from '@/components/layout/system-monitor-popover'
import { SpaceSwitcher } from '@/components/layout/space-switcher'
import { NavUser } from '@/components/layout/nav-user'
import { AppSwitcher } from '@/components/app-switcher'
import { GlobalSearch, useGlobalSearchHotkey } from '@/components/global-search'
import { dashboardStatsQueryOptions } from '@/queries/dashboard'
import { snapshotKeys } from '@/queries/snapshot'
import {
  can,
  permissionForPath,
} from '@/lib/auth'
import { SpaceProvider, useSpaceId } from '@/lib/space'
import { PageActions } from '@/components/page-header'
import { PageCrumbContext } from '@/lib/page-crumb'
import { SKIP_TO_CONTENT_CLASS } from '@/lib/ui-surface'
import { cn } from '@cfdm/ui/lib/utils'

interface NavItem {
  to: string
  label: string
  icon: typeof LayoutDashboard
  /** Problem dot (design `pdot`): destructive / warning. */
  dot?: { tone: 'destructive' | 'warning'; label: string }
}

interface NavGroup {
  label: string
  heading?: string
  items: NavItem[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Обзор',
    items: [{ to: '/dashboard', label: 'Дашборд', icon: LayoutDashboard }],
  },
  {
    label: 'Серверы',
    items: [
      { to: '/vps', label: 'VPS', icon: Server },
      { to: '/projects', label: 'Проекты', icon: FolderKanbanIcon },
      { to: '/topology', label: 'Схема', icon: Network },
    ],
  },
  {
    label: 'Наблюдение',
    items: [
      { to: '/blocking', label: 'Статус блокировок', icon: ShieldAlert },
      { to: '/geo', label: 'GeoIP', icon: Globe },
    ],
  },
  {
    heading: 'Учёт',
    label: 'Провайдеры',
    items: [
      { to: '/providers', label: 'Хостеры', icon: Building2 },
      { to: '/accounts', label: 'Аккаунты хостеров', icon: Wallet },
      { to: '/tariffs', label: 'Активные тарифы', icon: ServerCog },
    ],
  },
  {
    label: 'Финансы',
    items: [
      { to: '/payments', label: 'Платежи', icon: CreditCard },
      { to: '/balance', label: 'Баланс и списания', icon: Coins },
    ],
  },
  {
    label: 'Аналитика',
    items: [
      { to: '/reports', label: 'Отчёты', icon: ChartColumnBig },
      { to: '/resources', label: 'Ресурсы', icon: ChartBar },
      { to: '/renewals', label: 'Продления', icon: RefreshCwIcon },
    ],
  },
  {
    heading: 'Управление',
    label: 'Журналы',
    items: [
      { to: '/sync-journal', label: 'Синхронизация', icon: HistoryIcon },
      { to: '/audit', label: 'Журнал изменений', icon: HistoryIcon },
    ],
  },
  {
    label: 'Система',
    items: [
      { to: '/settings', label: 'Настройки', icon: Settings },
      { to: '/spaces', label: 'Пространство', icon: UsersIcon },
    ],
  },
]

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items)

/** Shared ops chrome — etalon EvoBGP. @see docs/ui-design-contract.md */
export function AppShell({ children }: { children: ReactNode }) {
  return <SpaceProvider><SpaceShell>{children}</SpaceShell></SpaceProvider>
}

function SpaceShell({ children }: { children: ReactNode }) {
  const { spaceId } = useSpaceId()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [searchOpen, setSearchOpen] = useState(false)
  useGlobalSearchHotkey(() => setSearchOpen(true))
  const activeItem =
    ALL_NAV_ITEMS.find((i) => pathname === i.to || pathname.startsWith(`${i.to}/`)) ??
    ALL_NAV_ITEMS[0]
  const [pageCrumb, setPageCrumb] = useState<string | null>(null)
  // Detail routes (design: «VPS / 203.0.113.21»): section links back, page shows the record title.
  const isDetail = pageCrumb != null && pathname !== activeItem.to
  const section = NAV_GROUPS.find(g => g.items.includes(activeItem))?.label
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const [expanded, setExpanded] = useState(() => window.innerWidth >= 1100)
  useEffect(() => {
    const wide = matchMedia('(min-width:1100px)')
    const update = () => setExpanded(wide.matches)
    wide.addEventListener('change', update)
    return () => wide.removeEventListener('change', update)
  }, [])

  const { data: stats } = useQuery(dashboardStatsQueryOptions(spaceId))

  const navGroups: NavGroup[] = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items
      .filter((item) => {
        const perm = permissionForPath(item.to)
        return !perm || can(perm)
      })
      .map((item): NavItem => {
        if (item.to === '/dashboard' && stats?.issuesCount) {
          return {
            ...item,
            dot: { tone: 'destructive', label: `Проблем в инвентаре: ${stats.issuesCount}` },
          }
        }
        if (item.to === '/accounts' && stats?.lowBalanceAccountCount) {
          return {
            ...item,
            dot: {
              tone: 'warning',
              label: `Низкий баланс: ${stats.lowBalanceAccountCount}`,
            },
          }
        }
        return item
      }),
  })).filter((g) => g.items.length > 0)

  return (
    <TooltipProvider delay={0} closeDelay={0}>
      <SidebarProvider open={expanded} onOpenChange={setExpanded}
        style={
          {
            '--sidebar-width': '240px', '--sidebar-width-icon': '60px',
          } as CSSProperties
        }
      >
        <a href="#main-content" className={SKIP_TO_CONTENT_CLASS} onClick={(event) => {
          event.preventDefault()
          document.getElementById('main-content')?.focus()
        }}>
          К содержимому
        </a>
        <Sidebar collapsible="icon">
          <SidebarHeader>
            <AppSwitcher />
            <SearchButton onSearch={() => setSearchOpen(true)} />
          </SidebarHeader>
          <SidebarContent>
            {navGroups.map((group) => (
              <NavGroupSection key={group.label} group={group} pathname={pathname} />
            ))}
          </SidebarContent>
          <SidebarFooter>
            <NavUser />
          </SidebarFooter>
        </Sidebar>
        <SidebarInset id="main-content" tabIndex={-1}>
          <header className="console-top">
            <SidebarTrigger />
            <nav aria-label="Хлебные крошки" className="console-crumbs">
              {activeItem.to !== '/dashboard' && <>
                <Link to="/dashboard">Главная</Link><span>/</span>
                <span className="console-parent">{section}</span><span>/</span>
              </>}
              {isDetail && <><Link className="console-parent" to={activeItem.to}>{activeItem.label}</Link><span>/</span></>}
              <h1>{isDetail ? pageCrumb : activeItem.label}</h1>
            </nav>
            <div className="console-actions" ref={setActions} />
            <div className="console-tools"><SpaceSwitcher /><SystemMonitorPopover /></div>
          </header>
          <div className="console-body" data-page={activeItem.to.slice(1)} data-detail={isDetail || undefined}>
            <PageCrumbContext.Provider value={setPageCrumb}>
              <PageActions.Provider value={actions}>
                <SpaceScopedMain>{children}</SpaceScopedMain>
              </PageActions.Provider>
            </PageCrumbContext.Provider>
          </div>
        </SidebarInset>
        <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} />
      </SidebarProvider>
    </TooltipProvider>
  )
}

function SearchButton({ onSearch }: { onSearch: () => void }) {
  const { isMobile, setOpenMobile } = useSidebar()
  return (
    <SidebarMenuButton className="console-search" tooltip="Быстрый поиск" aria-label="Быстрый поиск" onClick={() => {
      if (isMobile) setOpenMobile(false)
      onSearch()
    }}>
      <SearchIcon aria-hidden/><span>Быстрый поиск…</span><kbd>Ctrl K</kbd>
    </SidebarMenuButton>
  )
}

function NavGroupSection({ group, pathname }: { group: NavGroup; pathname: string }) {
  const { state, isMobile, setOpenMobile } = useSidebar()
  const rail = state === 'collapsed' && !isMobile
  const current = (item: NavItem) => pathname === item.to || pathname.startsWith(item.to + '/')
  const active = group.items.some(current)
  const [open, setOpen] = useState(active)
  useEffect(() => { setOpen(active) }, [active, pathname])
  const Icon = group.items[0].icon
  const nested = !rail && group.items.length > 1
  const dot = group.items.find(i => i.dot)?.dot
  const mark = (item?: NavItem['dot']) => item && <span role="img" aria-label={item.label}
    className={cn('console-dot',item.tone === 'destructive' ? 'bg-destructive' : 'bg-warning')} />
  const items = <SidebarMenu className={nested ? 'console-sub' : 'console-menu'}>
    {group.items.map(item => (
      <SidebarMenuItem key={item.to}>
        <SidebarMenuButton
          render={<Link to={item.to} activeOptions={{exact: item.to === '/dashboard'}} />}
          isActive={current(item)} tooltip={item.label} aria-label={item.label}
          onClick={() => { if (isMobile) setOpenMobile(false) }}>
          {!nested && <item.icon aria-hidden/>}
          {!rail && <span>{item.label}</span>}
          {mark(item.dot)}
        </SidebarMenuButton>
      </SidebarMenuItem>
    ))}
  </SidebarMenu>
  if (!nested) return items
  return (
    <Collapsible className="console-group" open={open} onOpenChange={setOpen}>
      {group.heading && <div className="console-label">{group.heading}</div>}
      <CollapsibleTrigger className="console-category">
        <Icon aria-hidden/><span>{group.label}</span>
        {!open && mark(dot)}<ChevronDownIcon aria-hidden/>
      </CollapsibleTrigger>
      <CollapsibleContent>{items}</CollapsibleContent>
    </Collapsible>
  )
}

/** Remount route content when space changes so snapshot queries pick new X-Space-Id. */
function SpaceScopedMain({ children }: { children: ReactNode }) {
  const { spaceId } = useSpaceId()
  return (
    <div key={snapshotKeys.space(spaceId)[1]} className="flex min-w-0 flex-1 flex-col gap-4">
      {children}
    </div>
  )
}
