import './core/env.core.js';
import app from './core/app.core.js';
import { getLambdaHandlerFactory } from './services/lambdaHandler.service.ts';

import { executeJobs, wakeJobsAfterResponse } from './jobs/runtime.ts';
import { settleBackgroundWork } from './services/backgroundWork.service.ts';
import { flushWorkflowLogs } from './services/weweb.service.js';

export const handler = getLambdaHandlerFactory({
    // A run's hooks (an agent's approval request, its run-finished workflows) go on in the background: the invocation
    // waits for them before it can be frozen, after the response and after the jobs it runs.
    afterResponse: async context => {
        await settleBackgroundWork();
        await wakeJobsAfterResponse(context);
        await settleBackgroundWork();
    },
    flushLogs: flushWorkflowLogs,
    runJobs: async (event, context) => {
        context.callbackWaitsForEmptyEventLoop = false;
        await executeJobs({
            installationId: event.installationId,
            deadline: Date.now() + context.getRemainingTimeInMillis(),
        });
        await settleBackgroundWork();
    },
})(app);
