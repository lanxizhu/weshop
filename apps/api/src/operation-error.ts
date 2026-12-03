/** 可预期的业务拒绝：对外返回安全文案，审计只保存稳定错误码。 */
export class BusinessError extends Error {
  readonly statusCode: number
  readonly errorCode: string
  readonly publicMessage: string

  constructor(statusCode: number, errorCode: string, publicMessage: string) {
    super(publicMessage)
    this.name = 'BusinessError'
    this.statusCode = statusCode
    this.errorCode = errorCode
    this.publicMessage = publicMessage
  }
}
