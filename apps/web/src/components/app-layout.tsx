import type { LucideIcon } from 'lucide-react'
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router'
import {
  BarChart3,
  ChevronDown,
  KeyRound,
  LogOut,
  Menu,
  Package,
  PlugZap,
  ReceiptText,
  Settings,
  ShieldCheck,
  Tags,
  Truck,
  Users,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { AdminSessionProvider } from '@/components/admin-session-provider'
import { ThemeToggle } from '@/components/theme-toggle'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAdminSession } from '@/lib/admin-session'
import { clearToken } from '@/lib/auth'
import { useSystemSettings } from '@/lib/system-settings'
import { cn } from '@/lib/utils'

type RoutePath = '/' | '/dashboard' | '/categories' | '/users' | '/orders' | '/shipments' | '/shipping-integration' | '/settings' | '/admin-users'

interface NavItem {
  to: RoutePath
  label: string
  description: string
  icon: LucideIcon
  exact?: boolean
}

interface NavEntry extends NavItem {
  children?: NavItem[]
}

const DASHBOARD: NavItem = { to: '/dashboard', label: '数据统计', description: '经营概览与销售趋势', icon: BarChart3 }
const PRODUCTS: NavItem = { to: '/', label: '商品管理', description: '商品、规格与库存', icon: Package, exact: true }
const CATEGORIES: NavItem = { to: '/categories', label: '分类管理', description: '分类维护与展示排序', icon: Tags }
const USERS: NavItem = { to: '/users', label: '用户管理', description: '买家资料与账号状态', icon: Users }
const ORDERS: NavItem = { to: '/orders', label: '订单管理', description: '订单处理、发货与导出', icon: ReceiptText }
const SHIPMENTS: NavItem = { to: '/shipments', label: '快递管理', description: '包裹、运单与真实轨迹', icon: Truck }
const INTEGRATION: NavItem = { to: '/shipping-integration', label: '快递对接', description: '快递100服务与查询配置', icon: PlugZap }
const SETTINGS: NavItem = { to: '/settings', label: '系统设置', description: '商城品牌与基础信息', icon: Settings }
const ADMIN_USERS: NavItem = { to: '/admin-users', label: '后台用户', description: '后台登录账号与状态', icon: ShieldCheck }

const NAV_ENTRIES: NavEntry[] = [
  DASHBOARD,
  { ...PRODUCTS, children: [PRODUCTS, CATEGORIES] },
  USERS,
  ORDERS,
  { ...SHIPMENTS, children: [SHIPMENTS, INTEGRATION] },
  { ...SETTINGS, children: [SETTINGS, ADMIN_USERS] },
]

const MOBILE_SECTIONS = [
  { label: '经营概览', items: [DASHBOARD] },
  { label: '商品与库存', items: [PRODUCTS, CATEGORIES] },
  { label: '用户与订单', items: [USERS, ORDERS] },
  { label: '快递履约', items: [SHIPMENTS, INTEGRATION] },
  { label: '系统', items: [SETTINGS, ADMIN_USERS] },
] as const

const FLAT_NAV_ITEMS = NAV_ENTRIES.flatMap(entry => entry.children ?? [entry])

function isActive(pathname: string, item: NavItem): boolean {
  if (item.exact)
    return pathname === item.to
  return pathname === item.to || pathname.startsWith(`${item.to}/`)
}

function isEntryActive(pathname: string, entry: NavEntry): boolean {
  return entry.children?.some(item => isActive(pathname, item)) ?? isActive(pathname, entry)
}

function currentPageLabel(pathname: string): string {
  if (pathname === '/change-password')
    return '修改密码'
  return FLAT_NAV_ITEMS.find(item => isActive(pathname, item))?.label ?? '管理后台'
}

function navigationTriggerClass(active: boolean): string {
  return cn(
    'gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
    active
      ? 'bg-primary/10 text-primary'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
  )
}

function DesktopNavigation({ pathname, isSuperAdmin }: { pathname: string, isSuperAdmin: boolean }) {
  // 普通后台账号的系统入口保持单链接，主账号才可看到后台用户子菜单
  const entries: NavEntry[] = isSuperAdmin
    ? NAV_ENTRIES
    : NAV_ENTRIES.map((entry): NavEntry => entry.to === SETTINGS.to ? SETTINGS : entry)

  return (
    <nav className="hidden min-w-0 flex-1 items-center justify-center gap-1 xl:flex" aria-label="主导航">
      {entries.map((entry) => {
        const active = isEntryActive(pathname, entry)
        if (!entry.children) {
          return (
            <Link
              key={entry.to}
              to={entry.to}
              aria-current={active ? 'page' : undefined}
              className={cn(navigationTriggerClass(active), 'inline-flex h-9 items-center whitespace-nowrap')}
            >
              <entry.icon className="h-4 w-4" aria-hidden="true" />
              {entry.label}
            </Link>
          )
        }
        return (
          <DropdownMenu key={entry.to}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className={cn('group', navigationTriggerClass(active))}
                aria-label={`${entry.label}子菜单`}
                aria-current={active ? 'page' : undefined}
              >
                <entry.icon className="h-4 w-4" aria-hidden="true" />
                {entry.label}
                <ChevronDown className="h-3.5 w-3.5 opacity-60 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" sideOffset={10} className="w-64 p-2">
              {entry.children.map(item => (
                <DropdownMenuItem key={item.to} asChild className="p-0">
                  <Link
                    to={item.to}
                    aria-current={isActive(pathname, item) ? 'page' : undefined}
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-md p-3 outline-none transition-colors',
                      isActive(pathname, item) ? 'bg-primary/10 text-primary' : 'hover:bg-muted',
                    )}
                  >
                    <item.icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{item.label}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{item.description}</span>
                    </span>
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      })}
    </nav>
  )
}

function MobileNavigation({ pathname, onLogout, isSuperAdmin }: { pathname: string, onLogout: () => void, isSuperAdmin: boolean }) {
  const [open, setOpen] = useState(false)

  return (
    <Drawer direction="right" open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1.5 xl:hidden" aria-label="打开导航菜单">
          <Menu className="h-5 w-5" aria-hidden="true" />
          <span className="hidden sm:inline">菜单</span>
        </Button>
      </DrawerTrigger>
      <DrawerContent className="h-[100dvh] w-[86vw] sm:max-w-xs">
        <DrawerHeader className="flex-row items-start justify-between border-b text-left">
          <div>
            <DrawerTitle>导航菜单</DrawerTitle>
            <DrawerDescription className="mt-1">
              当前页面：
              {currentPageLabel(pathname)}
            </DrawerDescription>
          </div>
          <DrawerClose asChild>
            <Button variant="ghost" size="icon" className="-mr-2 -mt-2" aria-label="关闭导航菜单">
              <X className="h-5 w-5" aria-hidden="true" />
            </Button>
          </DrawerClose>
        </DrawerHeader>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="移动端主导航">
          {MOBILE_SECTIONS.map(section => (
            <section key={section.label}>
              <h2 className="mb-1.5 px-3 text-xs font-medium tracking-wider text-muted-foreground">{section.label}</h2>
              <div className="space-y-1">
                {section.items.filter(item => isSuperAdmin || item.to !== ADMIN_USERS.to).map((item) => {
                  const active = isActive(pathname, item)
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active ? 'bg-primary/10 text-primary' : 'text-foreground hover:bg-muted',
                      )}
                    >
                      <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{item.label}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{item.description}</span>
                      </span>
                    </Link>
                  )
                })}
              </div>
            </section>
          ))}
        </nav>

        <DrawerFooter className="border-t bg-background">
          <Button variant="outline" asChild>
            <Link to="/change-password" onClick={() => setOpen(false)}>
              <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
              修改密码
            </Link>
          </Button>
          <Button
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => {
              setOpen(false)
              onLogout()
            }}
          >
            <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
            退出登录
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}

function AppLayoutContent() {
  const navigate = useNavigate()
  const pathname = useLocation({ select: location => location.pathname })
  const { settings } = useSystemSettings()
  const { admin } = useAdminSession()
  const isSuperAdmin = admin?.is_super_admin === true

  function logout() {
    clearToken()
    navigate({ to: '/login', replace: true })
  }

  return (
    <div className="min-h-dvh bg-muted/40">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-md bg-background px-4 py-2 text-sm shadow-md focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        跳转到主要内容
      </a>
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6">
          <Link to="/" className="flex shrink-0 items-center gap-2 rounded-md font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {settings.site_logo_url
              ? <img src={settings.site_logo_url} alt="" className="size-8 rounded-md object-contain" />
              : <Package className="h-5 w-5 text-primary" aria-hidden="true" />}
            <span className="max-w-40 truncate sm:max-w-none">
              {settings.site_name}
              {' '}
              管理后台
            </span>
          </Link>

          <DesktopNavigation pathname={pathname} isSuperAdmin={isSuperAdmin} />

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <div className="hidden items-center gap-1.5 xl:flex">
              <Button variant="ghost" size="sm" asChild>
                <Link to="/change-password" aria-label="修改密码" title="修改密码">
                  <KeyRound className="mr-1 h-4 w-4" aria-hidden="true" />
                  修改密码
                </Link>
              </Button>
              <Button variant="ghost" size="sm" onClick={logout}>
                <LogOut className="mr-1 h-4 w-4" aria-hidden="true" />
                退出登录
              </Button>
            </div>
            <ThemeToggle />
            <MobileNavigation pathname={pathname} onLogout={logout} isSuperAdmin={isSuperAdmin} />
          </div>
        </div>
      </header>
      <div id="main-content" tabIndex={-1} className="focus:outline-none">
        <Outlet />
      </div>
    </div>
  )
}

export function AppLayout() {
  return (
    <AdminSessionProvider>
      <AppLayoutContent />
    </AdminSessionProvider>
  )
}
