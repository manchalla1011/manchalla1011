export class SecurityCheckError extends Error {
    constructor(data, status = 403) {
        super(data.error || 'Security check failed');
        this.name = 'SecurityCheckError';
        this.data = data;
        this.status = status;
    }
}

export class MissingIntegrationHookError extends Error {
    constructor(hook) {
        super(`Required authentication hook "${hook}" is unavailable`);
        this.name = 'MissingIntegrationHookError';
        this.hook = hook;
    }
}

export class WorkflowConnectionNotFoundError extends Error {
    constructor() {
        super('A workflow connection is missing. Ask the app owner to update the workflow connection.');
        this.name = 'ConnectionNotFound';
    }

    get publicData() {
        return { code: 'CONNECTION_NOT_FOUND', message: this.message };
    }
}
