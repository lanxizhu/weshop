import type { OrderStatus } from "./order.js";
import type { ShippingCarrierCode } from "../constants/shipping.js";

export interface ShipmentTrack {
  id: number;
  shipment_id: number;
  time: string;
  ftime: string;
  context: string;
  status: string;
  status_code: string;
  location: string;
  sort_order: number;
  created_at: string;
}

/** 一单一包裹的快递录单信息；公司与运单号均为发货时的快照 */
export interface Shipment {
  id: number;
  order_id: number;
  carrier_code: ShippingCarrierCode;
  carrier_name: string;
  tracking_no: string;
  /** 快递100返回的原始物流状态值，展示文案由前端映射 */
  track_state: string;
  track_queried_at: string | null;
  track_synced_at: string | null;
  track_error: string;
  created_at: string;
  updated_at: string;
  /** 仅订单/快递详情返回，列表为避免大数据量可不携带 */
  tracks?: ShipmentTrack[];
}

export interface ShipmentInput {
  carrier_code: ShippingCarrierCode;
  tracking_no: string;
}

/** 管理端快递列表项，附带关联订单与买家摘要 */
export interface AdminShipment extends Shipment {
  order_no: string;
  order_status: OrderStatus;
  nick_name: string;
  receiver: string;
  phone: string;
  shipped_at: string | null;
}

export interface AdminShipmentListParams {
  /** 按运单号 / 订单号 / 收货人 / 买家昵称模糊搜索 */
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminShipmentListResult {
  shipments: AdminShipment[];
  total: number;
  page: number;
  pageSize: number;
}

/** 快递100非敏感配置；customer/key 仅由服务端环境变量提供 */
export interface ShippingIntegration {
  provider: "kuaidi100";
  provider_name: string;
  endpoint: string;
  enabled: boolean;
  cache_seconds: number;
  credentials_configured: boolean;
  updated_at: string | null;
}

export interface ShippingIntegrationInput {
  enabled: boolean;
  cache_seconds: number;
}
