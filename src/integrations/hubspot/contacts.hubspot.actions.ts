import {
    getHubspotClient,
    emptyToUndefined,
    buildSearchRequest,
    mergeProperties,
    CONTACT_PROPERTY_KEYS,
} from './hubspot.utils.ts';

export const actions = Object.freeze({
    'hubspot/contacts-create': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const client = getHubspotClient(context.connection);
        return await client.crm.contacts.basicApi.create({
            properties: mergeProperties(args, CONTACT_PROPERTY_KEYS),
            associations: emptyToUndefined(args.associations),
        });
    },
    'hubspot/contacts-update': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const client = getHubspotClient(context.connection);
        return await client.crm.contacts.basicApi.update(args.contactId, {
            properties: mergeProperties(args, CONTACT_PROPERTY_KEYS),
        });
    },
    'hubspot/contacts-upsert': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const client = getHubspotClient(context.connection);
        const response: any = await client.crm.contacts.batchApi.upsert({
            inputs: [
                {
                    idProperty: 'email',
                    id: args.email,
                    properties: mergeProperties(
                        args,
                        CONTACT_PROPERTY_KEYS.filter(key => key !== 'email')
                    ),
                },
            ],
        });
        return response.results?.[0] ?? response;
    },
    'hubspot/contacts-get': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const client = getHubspotClient(context.connection);
        return await client.crm.contacts.basicApi.getById(
            args.contactId,
            emptyToUndefined(args.properties),
            undefined,
            emptyToUndefined(args.associations)
        );
    },
    'hubspot/contacts-list': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const client = getHubspotClient(context.connection);
        return await client.crm.contacts.basicApi.getPage(
            args.limit ?? undefined,
            emptyToUndefined(args.after),
            emptyToUndefined(args.properties),
            undefined,
            emptyToUndefined(args.associations)
        );
    },
    'hubspot/contacts-search': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const client = getHubspotClient(context.connection);
        return await client.crm.contacts.searchApi.doSearch(buildSearchRequest(args));
    },
    'hubspot/contacts-delete': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const client = getHubspotClient(context.connection);
        await client.crm.contacts.basicApi.archive(args.contactId);
        return { deleted: true, id: args.contactId };
    },
});
