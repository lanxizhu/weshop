/** 商家发货可选承运商及快递100官方公司编码映射 */
export const SHIPPING_CARRIERS = [
  { code: "sf", name: "顺丰速运", kuaidi100_code: "shunfeng" },
  { code: "jd", name: "京东物流", kuaidi100_code: "jd" },
  { code: "zto", name: "中通快递", kuaidi100_code: "zhongtong" },
  { code: "yto", name: "圆通速递", kuaidi100_code: "yuantong" },
  { code: "sto", name: "申通快递", kuaidi100_code: "shentong" },
  { code: "yunda", name: "韵达快递", kuaidi100_code: "yunda" },
  { code: "jt", name: "极兔速递", kuaidi100_code: "jtexpress" },
  { code: "ems", name: "中国邮政 EMS", kuaidi100_code: "ems" },
  { code: "postal", name: "中国邮政", kuaidi100_code: "youzhengguonei" },
  { code: "db", name: "德邦快递", kuaidi100_code: "debangkuaidi" },
] as const;

export type ShippingCarrierCode = (typeof SHIPPING_CARRIERS)[number]["code"];

/** 快递100要求同一单号至少间隔半小时查询，缓存配置不得低于该值 */
export const MIN_TRACKING_CACHE_SECONDS = 1800;
export const MAX_TRACKING_CACHE_SECONDS = 86400;
export const DEFAULT_TRACKING_CACHE_SECONDS = MIN_TRACKING_CACHE_SECONDS;

export const SHIPMENT_TRACK_STATE_TEXT: Record<string, string> = {
  "0": "在途",
  "1": "已揽收",
  "2": "疑难件",
  "3": "已签收",
  "4": "已退签",
  "5": "派送中",
  "6": "退回中",
  "7": "已转投",
  "8": "清关中",
  "10": "待清关",
  "11": "清关中",
  "12": "已清关",
  "13": "清关异常",
  "14": "已拒签",
};
