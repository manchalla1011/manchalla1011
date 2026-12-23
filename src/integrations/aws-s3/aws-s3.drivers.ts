import { S3Driver } from 'flydrive/drivers/s3';

import { createS3StorageOptions } from './s3Storage.utils.ts';

export const storageDrivers = Object.freeze({
    'aws-s3': (visibility, connection, runtimeConfig) =>
        new S3Driver(createS3StorageOptions(visibility, connection, runtimeConfig)),
});
