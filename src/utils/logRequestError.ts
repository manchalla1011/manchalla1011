import { redactDeep } from '../services/workflowDiagnostics/logRedaction.ts';

export type RequestLogContext = {
    get?: (key: 'canvasAccessToken' | '_requestId') => string | undefined;
};

// Downstream errors can include the entire provider request. Keep the diagnostic
// fields and mask copies of the verified token, including after streaming starts.
export function logRequestError(c: RequestLogContext, error: unknown) {
    const accessToken = c.get?.('canvasAccessToken');
    if (!accessToken) return console.error(error);

    const diagnostic = {
        requestId: c.get('_requestId'),
        message: error instanceof Error ? error.message : 'Canvas request failed',
        stack: error instanceof Error ? error.stack : undefined,
        status: error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : undefined,
    };
    console.error(redactDeep(diagnostic, { secretValues: [accessToken] }));
}
