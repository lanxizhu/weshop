import type { ShippingCarrierCode } from '@weshop/shared'
import { SHIPPING_CARRIERS } from '@weshop/shared'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface ShipmentFormFieldsProps {
  idPrefix: string
  carrierCode: ShippingCarrierCode | ''
  trackingNo: string
  disabled?: boolean
  onCarrierCodeChange: (value: ShippingCarrierCode) => void
  onTrackingNoChange: (value: string) => void
}

/** 发货与快递修正共用的录单字段；仅选择承运商，不请求第三方轨迹服务 */
export function ShipmentFormFields({
  idPrefix,
  carrierCode,
  trackingNo,
  disabled = false,
  onCarrierCodeChange,
  onTrackingNoChange,
}: ShipmentFormFieldsProps) {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-carrier`}>快递公司</Label>
        <Select
          value={carrierCode}
          disabled={disabled}
          onValueChange={value => onCarrierCodeChange(value as ShippingCarrierCode)}
        >
          <SelectTrigger id={`${idPrefix}-carrier`} className="w-full" aria-label="快递公司">
            <SelectValue placeholder="请选择快递公司" />
          </SelectTrigger>
          <SelectContent>
            {SHIPPING_CARRIERS.map(carrier => (
              <SelectItem key={carrier.code} value={carrier.code}>{carrier.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-tracking-no`}>运单号</Label>
        <Input
          id={`${idPrefix}-tracking-no`}
          value={trackingNo}
          disabled={disabled}
          maxLength={64}
          autoComplete="off"
          placeholder="请输入 4~64 位字母、数字或连字符"
          onChange={event => onTrackingNoChange(event.target.value)}
        />
      </div>
    </div>
  )
}
