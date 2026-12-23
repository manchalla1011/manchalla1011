import { S3Driver } from 'flydrive/drivers/s3';

import { createS3StorageOptions } from '../aws-s3/s3Storage.utils.ts';

export const storageDrivers = Object.freeze({
    's3-compatible': (visibility, connection, runtimeConfig) =>
        new S3Driver(createS3StorageOptions(visibility, connection, runtimeConfig, 's3-compatible')),
});
