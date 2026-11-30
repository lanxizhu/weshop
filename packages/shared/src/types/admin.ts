/** 管理员模块类型定义（与 apps/api MySQL admins 表对应） */

export type AdminStatus = "normal" | "disabled";

export interface Admin {
  id: number;
  username: string;
  nick_name: string;
  avatar_url: string;
  status: AdminStatus;
  /** 仅初始 admin 主账号拥有后台用户管理权限 */
  is_super_admin: boolean;
  created_at: string;
  updated_at: string;
}

export interface AdminLoginResult {
  token: string;
  admin: Admin;
}

export interface AdminCreateInput {
  username: string;
  password: string;
}

export interface AdminProfileInput {
  username: string;
  nick_name: string;
  avatar_url: string;
}

export interface AdminPasswordInput {
  password: string;
}

export interface AdminStatusInput {
  status: AdminStatus;
}
