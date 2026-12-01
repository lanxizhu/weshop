import type { ChangeEvent } from 'react'
import { Upload, UserRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { uploadImage } from '@/lib/api'

interface ProfileFormFieldsProps {
  idPrefix: string
  nickName: string
  avatarUrl: string
  disabled?: boolean
  onNickNameChange: (value: string) => void
  onAvatarUrlChange: (value: string) => void
  onUploadingChange: (uploading: boolean) => void
}

/** 管理员与买家资料编辑共用的昵称、头像字段；上传完成后仍需保存资料 */
export function ProfileFormFields({
  idPrefix,
  nickName,
  avatarUrl,
  disabled = false,
  onNickNameChange,
  onAvatarUrlChange,
  onUploadingChange,
}: ProfileFormFieldsProps) {
  const [uploading, setUploading] = useState(false)

  async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file)
      return

    setUploading(true)
    onUploadingChange(true)
    try {
      const url = await uploadImage(file, 'avatar')
      onAvatarUrlChange(url)
      toast.success('头像已上传，保存资料后生效')
    }
    catch (error) {
      toast.error(error instanceof Error ? error.message : '头像上传失败')
    }
    finally {
      setUploading(false)
      onUploadingChange(false)
    }
  }

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-nickname`}>昵称</Label>
        <Input
          id={`${idPrefix}-nickname`}
          value={nickName}
          maxLength={24}
          disabled={disabled}
          onChange={event => onNickNameChange(event.target.value)}
          placeholder="请输入昵称"
          required
        />
        <p className="text-xs text-muted-foreground">1~24 个字符，用于后台和用户资料展示。</p>
      </div>

      <div className="space-y-3">
        <Label htmlFor={`${idPrefix}-avatar-url`}>头像</Label>
        <div className="flex items-start gap-3">
          <Avatar className="size-16 border">
            <AvatarImage src={avatarUrl || undefined} alt="头像预览" className="object-cover" />
            <AvatarFallback><UserRound className="h-7 w-7 text-muted-foreground" /></AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 space-y-2">
            <Input
              id={`${idPrefix}-avatar-url`}
              value={avatarUrl}
              maxLength={2048}
              disabled={disabled}
              onChange={event => onAvatarUrlChange(event.target.value)}
              placeholder="https://… 或 /uploads/…"
            />
            <Input
              id={`${idPrefix}-avatar-file`}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp,image/avif"
              disabled={disabled || uploading}
              onChange={handleUpload}
              className="h-auto cursor-pointer py-2 text-xs file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-primary-foreground"
            />
          </div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs leading-5 text-muted-foreground">
            {uploading ? '头像上传中…' : '可填写图片地址，或上传 JPG、PNG、GIF、WebP、AVIF 图片。'}
          </p>
          {avatarUrl && (
            <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onAvatarUrlChange('')}>
              移除头像
            </Button>
          )}
        </div>
        {!avatarUrl && !uploading && (
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            上传后请点击保存资料
          </div>
        )}
      </div>
    </>
  )
}
