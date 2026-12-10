import { InternalServerErrorException } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'

const mockGetSignedUrl = vi.fn()
const mockFile = vi.fn(() => ({ getSignedUrl: mockGetSignedUrl }))
const mockBucket = vi.fn(() => ({ file: mockFile }))
const storageConstructorCalls: Array<Record<string, unknown>> = []

vi.mock('@google-cloud/storage', () => ({
    Storage: class MockStorage {
        constructor(options: Record<string, unknown>) {
            storageConstructorCalls.push(options)
        }

        bucket = mockBucket
    },
}))

import { GcsStorageService } from './gcs.service'

describe('GcsStorageService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        storageConstructorCalls.length = 0
    })

    it('initializes with ADC when GCS_KEYFILE_PATH is omitted', () => {
        const config = {
            get: vi.fn((key: string) => {
                if (key === 'PRIVATE_GCS_BUCKET') return 'vgmq-assets'
                if (key === 'PRIVATE_GCS_PROJECT_ID') return 'vgmq-prod'
                return undefined
            }),
        } as unknown as ConfigService

        new GcsStorageService(config, 'PRIVATE')

        expect(storageConstructorCalls).toEqual([{ projectId: 'vgmq-prod' }])
    })

    it('passes keyFilename when GCS_KEYFILE_PATH is provided', () => {
        const config = {
            get: vi.fn((key: string) => {
                if (key === 'PRIVATE_GCS_BUCKET') return 'vgmq-assets'
                if (key === 'PRIVATE_GCS_PROJECT_ID') return 'vgmq-prod'
                if (key === 'PRIVATE_GCS_KEYFILE_PATH') return '/tmp/key.json'
                return undefined
            }),
        } as unknown as ConfigService

        new GcsStorageService(config, 'PRIVATE')

        expect(storageConstructorCalls).toEqual([
            { projectId: 'vgmq-prod', keyFilename: '/tmp/key.json' },
        ])
    })

    it('throws when projectId or bucketName is missing', () => {
        const config = {
            get: vi.fn().mockReturnValue(undefined),
        } as unknown as ConfigService

        expect(() => new GcsStorageService(config, 'PRIVATE')).toThrow(InternalServerErrorException)
    })

    it('generates v4 write signed URLs with contentType', async () => {
        const config = {
            get: vi.fn((key: string) => {
                if (key === 'PRIVATE_GCS_BUCKET') return 'vgmq-assets'
                if (key === 'PRIVATE_GCS_PROJECT_ID') return 'vgmq-prod'
                return undefined
            }),
        } as unknown as ConfigService
        mockGetSignedUrl.mockResolvedValue(['https://storage.googleapis.com/signed-put'])

        const service = new GcsStorageService(config, 'PRIVATE')
        const url = await service.getSignedUploadUrl('zelda/track.mp3', 'audio/mpeg')

        expect(url).toBe('https://storage.googleapis.com/signed-put')
        expect(mockBucket).toHaveBeenCalledWith('vgmq-assets')
        expect(mockFile).toHaveBeenCalledWith('zelda/track.mp3')
        expect(mockGetSignedUrl).toHaveBeenCalledWith({
            version: 'v4',
            action: 'write',
            expires: expect.any(Number),
            contentType: 'audio/mpeg',
        })
    })
})
