import { getSupabaseClient } from './supabase.utils.ts';

export const hooks = Object.freeze({
    'auth-refresh/integration:supabase': async (c, { session, connection } = {}) => {
        if (!session?.access_token) return;

        const client = getSupabaseClient(connection?.config);
        const { data, error } = await client.auth.getUser(session.access_token);
        if (error) throw error;

        c.set('user', data.user);
    },
    // Debug workflows use the provider's secret key to load a user without creating an auth session.
    'auth-mock/integration:supabase': async (c, { userId, connection } = {}) => {
        const client = getSupabaseClient(connection?.config);
        const { data, error } = await client.auth.admin.getUserById(userId);
        if (error) throw error;

        c.set('user', data.user);
        c.set('session', { userId: data.user.id, impersonated: true });
    },
});
