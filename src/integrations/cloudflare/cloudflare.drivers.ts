import { S3Driver } from 'flydrive/drivers/s3';

import { createS3StorageOptions } from '../aws-s3/s3Storage.utils.ts';

export const storageDrivers = Object.freeze({
    cloudflare: (visibility: 'public' | 'private', connection: ConnectionConfig, runtimeConfig: StorageRuntimeConfig) =>
        new S3Driver(createS3StorageOptions(visibility, connection, runtimeConfig, 'cloudflare')),
});
