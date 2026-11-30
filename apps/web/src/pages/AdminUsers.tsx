import type { Admin } from '@weshop/shared'
import type { FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { Ban, CircleCheck, KeyRound, Pencil, Plus, ShieldCheck, Trash2, UserRound } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ProfileFormFields } from '@/components/profile-form-fields'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useLatestRequest } from '@/hooks/use-latest-request'
import { useAdminSession } from '@/lib/admin-session'
import {
  createAdminUser,
  deleteAdminUser,
  fetchAdminUsers,
  onServerRecover,
  resetAdminUserPassword,
  setAdminUserStatus,
  updateAdminUserProfile,
} from '@/lib/api'
import { setToken } from '@/lib/auth'

const fmtTime = (value: string) => value?.slice(0, 16) || '-'
const SKELETON_ROWS = Array.from({ length: 3 }, (_, index) => `admin-row-${index}`)

function PasswordFields({
  idPrefix,
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmPasswordChange,
}: {
  idPrefix: string
  password: string
  confirmPassword: string
  onPasswordChange: (value: string) => void
  onConfirmPasswordChange: (value: string) => void
}) {
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-password`}>新密码</Label>
        <Input
          id={`${idPrefix}-password`}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={event => onPasswordChange(event.target.value)}
          placeholder="至少 8 位，包含字母和数字"
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-confirm-password`}>确认新密码</Label>
        <Input
          id={`${idPrefix}-confirm-password`}
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={event => onConfirmPasswordChange(event.target.value)}
          required
        />
      </div>
    </>
  )
}

export default function AdminUsers() {
  const { admin: currentAdmin, loading: sessionLoading, error: sessionError, refresh: refreshSession } = useAdminSession()
  const isSuperAdmin = currentAdmin?.is_super_admin === true
  const [admins, setAdmins] = useState<Admin[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [creating, setCreating] = useState(false)
  const [resetTarget, setResetTarget] = useState<Admin | null>(null)
  const [resetPassword, setResetPassword] = useState('')
  const [resetConfirmPassword, setResetConfirmPassword] = useState('')
  const [resetting, setResetting] = useState(false)
  const [statusTarget, setStatusTarget] = useState<Admin | null>(null)
  const [changingStatus, setChangingStatus] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Admin | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [profileTarget, setProfileTarget] = useState<Admin | null>(null)
  const [profileUsername, setProfileUsername] = useState('')
  const [profileNickName, setProfileNickName] = useState('')
  const [profileAvatarUrl, setProfileAvatarUrl] = useState('')
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileUploading, setProfileUploading] = useState(false)
  const runLatest = useLatestRequest()

  const load = useCallback(async () => {
    if (!isSuperAdmin)
      return
    setLoading(true)
    try {
      const result = await runLatest(() => fetchAdminUsers())
      if (!result)
        return
      setAdmins(result.admins)
      setLoading(false)
    }
    catch (error) {
      setLoading(false)
      throw error
    }
  }, [isSuperAdmin, runLatest])

  useEffect(() => {
    if (isSuperAdmin)
      load().catch(error => toast.error(error instanceof Error ? error.message : '后台用户加载失败'))
  }, [isSuperAdmin, load])

  useEffect(() => {
    if (!isSuperAdmin)
      return
    return onServerRecover(() => {
      load().catch(error => toast.error(error instanceof Error ? error.message : '后台用户加载失败'))
    })
  }, [isSuperAdmin, load])

  function openCreateDialog() {
    setUsername('')
    setPassword('')
    setConfirmPassword('')
    setCreateOpen(true)
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault()
    if (password !== confirmPassword) {
      toast.error('两次输入的密码不一致')
      return
    }
    setCreating(true)
    try {
      const result = await createAdminUser({ username: username.trim(), password })
      setAdmins(previous => [...previous, result.admin])
      setCreateOpen(false)
      toast.success(`后台用户「${result.admin.username}」已创建`)
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '创建失败')
    }
    finally {
      setCreating(false)
    }
  }

  function openProfileDialog(admin: Admin) {
    setProfileTarget(admin)
    setProfileUsername(admin.username)
    setProfileNickName(admin.nick_name || admin.username)
    setProfileAvatarUrl(admin.avatar_url)
    setProfileUploading(false)
  }

  async function handleSaveProfile(event: FormEvent) {
    event.preventDefault()
    if (!profileTarget)
      return
    setProfileSaving(true)
    try {
      const result = await updateAdminUserProfile(profileTarget.id, {
        username: profileUsername.trim(),
        nick_name: profileNickName.trim(),
        avatar_url: profileAvatarUrl.trim(),
      })
      setAdmins(previous => previous.map(admin => admin.id === result.admin.id ? result.admin : admin))
      if (currentAdmin?.id === result.admin.id)
        void refreshSession()
      toast.success(`「${result.admin.nick_name}」的资料已更新`)
      setProfileTarget(null)
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '资料保存失败')
    }
    finally {
      setProfileSaving(false)
    }
  }

  function openResetDialog(admin: Admin) {
    setResetTarget(admin)
    setResetPassword('')
    setResetConfirmPassword('')
  }

  async function handleResetPassword(event: FormEvent) {
    event.preventDefault()
    if (!resetTarget)
      return
    if (resetPassword !== resetConfirmPassword) {
      toast.error('两次输入的密码不一致')
      return
    }
    setResetting(true)
    try {
      const result = await resetAdminUserPassword(resetTarget.id, resetPassword)
      if (result.token)
        setToken(result.token)
      setAdmins(previous => previous.map(admin => admin.id === result.admin.id ? result.admin : admin))
      toast.success(`「${resetTarget.username}」的密码已重置，其他登录态已失效`)
      setResetTarget(null)
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '密码重置失败')
    }
    finally {
      setResetting(false)
    }
  }

  async function handleSetStatus() {
    if (!statusTarget)
      return
    const nextStatus = statusTarget.status === 'disabled' ? 'normal' : 'disabled'
    setChangingStatus(true)
    try {
      const result = await setAdminUserStatus(statusTarget.id, nextStatus)
      setAdmins(previous => previous.map(admin => admin.id === result.admin.id ? result.admin : admin))
      toast.success(nextStatus === 'disabled' ? `已禁用「${statusTarget.username}」` : `已恢复「${statusTarget.username}」`)
      setStatusTarget(null)
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '状态更新失败')
    }
    finally {
      setChangingStatus(false)
    }
  }

  async function handleDelete() {
    if (!deleteTarget)
      return
    setDeleting(true)
    try {
      await deleteAdminUser(deleteTarget.id)
      setAdmins(previous => previous.filter(admin => admin.id !== deleteTarget.id))
      toast.success(`后台用户「${deleteTarget.username}」已删除`)
      setDeleteTarget(null)
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '删除失败')
    }
    finally {
      setDeleting(false)
    }
  }

  if (sessionLoading) {
    return (
      <main className="mx-auto max-w-6xl space-y-6 px-6 py-6">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-72 w-full" />
      </main>
    )
  }

  if (!isSuperAdmin) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16 text-center">
        <ShieldCheck className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />
        <h1 className="mt-4 text-2xl font-semibold">无权访问后台用户管理</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {sessionError || '此页面仅允许 admin 主账号访问，其他后台账号无法查看或管理登录账号。'}
        </p>
        <Button asChild className="mt-6"><Link to="/">返回商品管理</Link></Button>
      </main>
    )
  }

  return (
    <>
      <main className="mx-auto max-w-6xl space-y-6 px-6 py-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">后台用户管理</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              创建用于登录管理后台的账号。仅 admin 主账号可以进入本页面，普通账号可使用其他后台功能。
            </p>
          </div>
          <Button onClick={openCreateDialog}>
            <Plus className="mr-1 h-4 w-4" />
            新增后台用户
          </Button>
        </div>

        <div className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          主管理员不可禁用或删除；禁用、重置密码后，目标账号的旧登录令牌会立即失效。
        </div>

        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <Table className="min-w-[960px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[80px]">ID</TableHead>
                  <TableHead>管理员</TableHead>
                  <TableHead>账号权限</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>创建时间</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading
                  ? SKELETON_ROWS.map(row => (
                      <TableRow key={row}>
                        {Array.from({ length: 6 }, (_, index) => (
                          <TableCell key={`${row}-cell-${index}`}><Skeleton className="h-5 w-full max-w-32" /></TableCell>
                        ))}
                      </TableRow>
                    ))
                  : admins.map(admin => (
                      <TableRow key={admin.id}>
                        <TableCell className="text-muted-foreground">{admin.id}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <Avatar className="size-9 border">
                              <AvatarImage src={admin.avatar_url || undefined} alt={admin.nick_name || admin.username} className="object-cover" />
                              <AvatarFallback><UserRound className="h-4 w-4 text-muted-foreground" /></AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <div className="truncate font-medium">{admin.nick_name || admin.username}</div>
                              <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                                @
                                {admin.username}
                              </div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          {admin.is_super_admin
                            ? (
                                <Badge>
                                  <ShieldCheck className="mr-1 h-3 w-3" />
                                  主管理员
                                </Badge>
                              )
                            : <Badge variant="outline">普通管理员</Badge>}
                        </TableCell>
                        <TableCell>
                          {admin.status === 'disabled'
                            ? <Badge variant="destructive">已禁用</Badge>
                            : <Badge variant="outline">正常</Badge>}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{fmtTime(admin.created_at)}</TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            <Button variant="ghost" size="sm" onClick={() => openProfileDialog(admin)}>
                              <Pencil className="mr-1 h-4 w-4" />
                              编辑资料
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => openResetDialog(admin)}>
                              <KeyRound className="mr-1 h-4 w-4" />
                              重置密码
                            </Button>
                            {!admin.is_super_admin && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className={admin.status === 'disabled' ? undefined : 'text-destructive hover:text-destructive'}
                                  onClick={() => setStatusTarget(admin)}
                                >
                                  {admin.status === 'disabled'
                                    ? (
                                        <>
                                          <CircleCheck className="mr-1 h-4 w-4" />
                                          恢复
                                        </>
                                      )
                                    : (
                                        <>
                                          <Ban className="mr-1 h-4 w-4" />
                                          禁用
                                        </>
                                      )}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-destructive hover:text-destructive"
                                  onClick={() => setDeleteTarget(admin)}
                                >
                                  <Trash2 className="mr-1 h-4 w-4" />
                                  删除
                                </Button>
                              </>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
              </TableBody>
            </Table>
          </div>
          <div className="border-t px-4 py-3 text-sm text-muted-foreground">
            共
            {admins.length}
            {' '}
            个后台账号
          </div>
        </Card>
      </main>

      <Dialog
        open={!!profileTarget}
        onOpenChange={open => !open && !profileSaving && !profileUploading && setProfileTarget(null)}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>编辑管理员资料</DialogTitle>
            <DialogDescription>
              修改登录名称、昵称和头像；保存后立即同步到列表与当前账号信息。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-admin-username">登录名称</Label>
              <Input
                id="edit-admin-username"
                value={profileUsername}
                disabled={profileTarget?.is_super_admin || profileSaving}
                onChange={event => setProfileUsername(event.target.value)}
                placeholder="3~32 位，以字母开头"
                required
              />
              <p className="text-xs text-muted-foreground">
                {profileTarget?.is_super_admin ? '主管理员登录名固定为 admin。' : '修改后需使用新登录名称登录，当前会话不受影响。'}
              </p>
            </div>
            <ProfileFormFields
              idPrefix="edit-admin-profile"
              nickName={profileNickName}
              avatarUrl={profileAvatarUrl}
              disabled={profileSaving}
              onNickNameChange={setProfileNickName}
              onAvatarUrlChange={setProfileAvatarUrl}
              onUploadingChange={setProfileUploading}
            />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={profileSaving || profileUploading} onClick={() => setProfileTarget(null)}>取消</Button>
              <Button type="submit" disabled={profileSaving || profileUploading}>{profileSaving ? '保存中…' : '保存资料'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={createOpen} onOpenChange={open => !creating && setCreateOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新增后台用户</DialogTitle>
            <DialogDescription>新账号可登录管理后台，但没有后台用户管理权限。</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="create-admin-username">用户名</Label>
              <Input
                id="create-admin-username"
                autoComplete="off"
                value={username}
                onChange={event => setUsername(event.target.value)}
                placeholder="3~32 位，以字母开头"
                required
              />
              <p className="text-xs text-muted-foreground">仅支持字母、数字、下划线和连字符。</p>
            </div>
            <PasswordFields
              idPrefix="create-admin"
              password={password}
              confirmPassword={confirmPassword}
              onPasswordChange={setPassword}
              onConfirmPasswordChange={setConfirmPassword}
            />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={creating} onClick={() => setCreateOpen(false)}>取消</Button>
              <Button type="submit" disabled={creating}>{creating ? '创建中…' : '创建用户'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!resetTarget} onOpenChange={open => !open && !resetting && setResetTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重置密码</DialogTitle>
            <DialogDescription>
              为「
              {resetTarget?.username}
              」设置新密码，该账号其他设备的登录态将全部失效。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleResetPassword} className="space-y-4">
            <PasswordFields
              idPrefix="reset-admin"
              password={resetPassword}
              confirmPassword={resetConfirmPassword}
              onPasswordChange={setResetPassword}
              onConfirmPasswordChange={setResetConfirmPassword}
            />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={resetting} onClick={() => setResetTarget(null)}>取消</Button>
              <Button type="submit" disabled={resetting}>{resetting ? '重置中…' : '确认重置'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!statusTarget} onOpenChange={open => !open && !changingStatus && setStatusTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{statusTarget?.status === 'disabled' ? '确认恢复该后台用户？' : '确认禁用该后台用户？'}</AlertDialogTitle>
            <AlertDialogDescription>
              {statusTarget?.status === 'disabled'
                ? `恢复后「${statusTarget.username}」可以重新登录管理后台。`
                : `禁用后「${statusTarget?.username}」将无法登录，现有登录态也会立即失效。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={changingStatus}>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleSetStatus}
              disabled={changingStatus}
              className={statusTarget?.status === 'disabled' ? undefined : 'bg-destructive text-destructive-foreground hover:bg-destructive/90'}
            >
              {statusTarget?.status === 'disabled' ? '恢复' : '禁用'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => !open && !deleting && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除该后台用户？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后「
              {deleteTarget?.username}
              」将无法登录管理后台，此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
