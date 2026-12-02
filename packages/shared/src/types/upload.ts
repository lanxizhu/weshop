export type UploadResourceType = "avatar" | "product" | "settings";

export type UploadResourceReferenceSource =
  | "product_image"
  | "product_sku"
  | "order_item"
  | "user_avatar"
  | "admin_avatar"
  | "system_setting"
  | "system_setting_default";

export interface UploadResourceReference {
  source: UploadResourceReferenceSource;
  count: number;
}

export interface UploadResource {
  type: UploadResourceType;
  objectName: string;
  url: string;
  size: number;
  lastModified: string;
  inUse: boolean;
  referenceCount: number;
  references: UploadResourceReference[];
}

export interface UploadResourceStats {
  total: number;
  used: number;
  unused: number;
  totalBytes: number;
  unusedBytes: number;
  cleanupEligible: number;
}

export interface UploadResourceListParams {
  keyword?: string;
  type?: UploadResourceType | "all";
  usage?: "all" | "used" | "unused";
  page?: number;
  pageSize?: number;
}

export interface UploadResourceListResult {
  resources: UploadResource[];
  /** 当前筛选条件下的资源总数 */
  total: number;
  page: number;
  pageSize: number;
  /** 三个桶的全局统计，不随筛选条件变化 */
  stats: UploadResourceStats;
  orphanMinAgeSeconds: number;
}
