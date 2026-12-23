import { GCSDriver } from 'flydrive/drivers/gcs';

export const storageDrivers = Object.freeze({
    'google-cloud-storage': (
        visibility: 'public' | 'private',
        connection: ConnectionConfig,
        runtimeConfig: StorageRuntimeConfig
    ) =>
        new GCSDriver({
            credentials: {
                project_id: connection?.projectId,
                client_email: connection?.clientEmail,
                private_key: connection?.privateKey,
            },
            bucket: visibility === 'private' ? runtimeConfig?.privateBucket : runtimeConfig?.publicBucket,
            visibility,
            usingUniformAcl: true,
        }),
});
