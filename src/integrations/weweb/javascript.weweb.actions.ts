import { evaluateCodeAsync, createCodeContext, createWwFormulas } from '../../services/tmp/codeEval/utils.js';
import { buildIntegrationBindings, prepareIntegrationBindings } from '../../services/integrationInstances.service.ts';

type CustomJSActionParams = { code: string } & ActionParams;

export const actions = Object.freeze({
    'custom-js': async (action: CustomJSActionParams, context: ActionContext) => {
        await prepareIntegrationBindings(context);
        const codeContext = createCodeContext(context);
        const wwFormulas = createWwFormulas(context);
        const integrations = buildIntegrationBindings(context);

        return await evaluateCodeAsync({ code: action.code, context: codeContext, wwFormulas, integrations });
    },
});
