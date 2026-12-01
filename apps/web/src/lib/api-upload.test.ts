import { afterEach, describe, expect, it } from 'vitest'
import { http, uploadImage } from './api'

const originalAdapter = http.defaults.adapter

afterEach(() => {
  http.defaults.adapter = originalAdapter
})

describe('uploadImage', () => {
  it.each(['avatar', 'product', 'settings'] as const)('以 multipart FormData 向 /uploads/%s 上传文件', async (type) => {
    let requestData: unknown
    let requestMethod: string | undefined
    let requestUrl: string | undefined
    let contentType = ''
    http.defaults.adapter = async (config) => {
      requestData = config.data
      requestMethod = config.method
      requestUrl = config.url
      contentType = String(config.headers?.get('Content-Type') ?? '')
      return {
        data: { url: '/uploads/icon.png' },
        status: 201,
        statusText: 'Created',
        headers: {},
        config,
      }
    }

    const file = new File(['png'], 'icon.png', { type: 'image/png' })
    await expect(uploadImage(file, type)).resolves.toBe('/uploads/icon.png')

    expect(requestMethod?.toUpperCase()).toBe('POST')
    expect(requestUrl).toBe(`/uploads/${type}`)
    expect(requestData).toBeInstanceOf(FormData)
    if (requestData instanceof FormData) {
      expect(requestData.get('file')).toBe(file)
    }
    expect(contentType).not.toContain('application/json')
  })
})
