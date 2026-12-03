import type { StockLog } from "./product.js";

export type OperationActorType = "admin" | "user" | "system" | "anonymous";
export type OperationResult = "success" | "failure" | "partial";
export type OperationScalar = string | number | boolean | null;
export type OperationJsonValue = OperationScalar | OperationJsonValue[] | { [key: string]: OperationJsonValue };

export interface OperationChange {
  field: string;
  before: OperationScalar;
  after: OperationScalar;
}

export interface OperationLog {
  id: string;
  actor_type: OperationActorType;
  actor_id: number | null;
  actor_name: string;
  module: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_name: string;
  result: OperationResult;
  request_id: string | null;
  http_method: string | null;
  route: string | null;
  error_code: string;
  error_message: string;
  changes: OperationChange[];
  metadata: Record<string, OperationJsonValue>;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface OperationLogListParams {
  page?: number;
  pageSize?: number;
  actorType?: OperationActorType;
  actorId?: number;
  module?: string;
  action?: string;
  result?: OperationResult;
  targetType?: string;
  targetId?: string;
  requestId?: string;
  startDate?: string;
  endDate?: string;
  keyword?: string;
}

export interface OperationLogListResult {
  logs: OperationLog[];
  total: number;
  page: number;
  pageSize: number;
}

export interface OperationLogDetailResult {
  log: OperationLog;
  stockLogs: StockLog[];
}
