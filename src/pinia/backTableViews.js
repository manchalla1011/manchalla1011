import { shallowReactive, reactive, ref } from 'vue';
import { defineStore } from 'pinia';
import { loadTableView } from '@/_common/helpers/code/tablesViews.js';

 
const regexUid = /^[0-9a-f]{8}\b-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-\b[0-9a-f]{12}$/;

function getPublicResultShape(tableViewData, isGrouped = false) {
    if (tableViewData?.kind === 'rows') {
        return { rows: tableViewData.rows ?? [] };
    }
    if (tableViewData?.kind === 'groups' || isGrouped) {
        return { groups: tableViewData?.groups ?? [] };
    }
    return { data: tableViewData?.data ?? [] };
}

function getResultItems(tableViewData) {
    return tableViewData?.groups ?? tableViewData?.rows ?? tableViewData?.data ?? [];
}

function appendResultPage(currentItems, newData) {
    if (newData?.kind === 'groups') {
        return { ...newData, groups: [...currentItems, ...(newData.groups ?? [])] };
    }
    if (newData?.kind === 'rows') {
        return { ...newData, rows: [...currentItems, ...(newData.rows ?? [])] };
    }
    return { ...newData, data: [...currentItems, ...(newData?.data ?? [])] };
}

function findGroup(groups, groupId) {
    for (const group of groups || []) {
        if (group?.id === groupId) return group;
        const child = findGroup(group?.children, groupId);
        if (child) return child;
    }
    return null;
}

export const useBackTableViewsStore = defineStore('backTableViews', () => {
    let tableViews;
    /* wwFront:start */
    // eslint-disable-next-line no-undef
    tableViews = {"3613c2d4-8e99-4450-9c70-9d4dfdbd0146":{"id":"3613c2d4-8e99-4450-9c70-9d4dfdbd0146","name":"technicians_list","tableId":"2aced071-1235-4c60-bde4-ab2f794e30a7","parameters":[{"name":"availability_status","type":"text","value":"","description":"Filter by availability status (available, busy, off_duty, on_leave)"},{"name":"employment_type","type":"text","value":"","description":"Filter by employment type (full_time, part_time, contractor)"},{"name":"search","type":"text","value":"","description":"Search by full name, email, phone, specialization, certifications, or city"}],"security":{"accessRule":"authenticated"},"config":{"sort":[{"field":["full_name"],"direction":"ASC"}],"count":"exact","limit":25,"columns":"*","filters":{"link":"$and","conditions":[{"field":["availability_status"],"value":{"code":"return context.parameters['availability_status'] || ''","__wwtype":"js"},"operator":"$eq"},{"field":["employment_type"],"value":{"code":"return context.parameters['employment_type'] || ''","__wwtype":"js"},"operator":"$eq"},{"link":"$or","conditions":[{"field":["full_name"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["email"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["phone"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["specialization"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["certifications"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["city"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"}]}]}},"isPersistentOnNav":false},"abd79eac-3245-4fd9-83e9-38dbcefe3acc":{"id":"abd79eac-3245-4fd9-83e9-38dbcefe3acc","name":"customers_list","tableId":"85d0e83e-061c-4d08-a2e1-7d00028e4e82","parameters":[{"name":"search","type":"text","value":"","description":"Search customers by name, phone, email or address"}],"security":{"accessRule":"authenticated"},"config":{"sort":[{"field":["created_at"],"direction":"DESC"}],"count":"exact","limit":25,"columns":"*","filters":{"link":"$and","conditions":[{"link":"$or","conditions":[{"field":["full_name"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["phone"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["email"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["address"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"}]}]}},"isPersistentOnNav":false},"365744d7-19a4-458e-9405-3edaf46c89ee":{"id":"365744d7-19a4-458e-9405-3edaf46c89ee","name":"appointments_list","tableId":"1affdbdd-723c-403a-a15f-3a09f75fdcf8","parameters":[{"name":"status","type":"text","value":"","description":"Filter by appointment status (requested, confirmed, rescheduled, in_progress, completed, cancelled, no_show)"},{"name":"technician_id","type":"text","value":"","description":"Filter by assigned technician UUID"},{"name":"search","type":"text","value":"","description":"Search by service type, description, technician name, address, or notes"}],"security":{"accessRule":"authenticated"},"config":{"sort":[{"field":["scheduled_start"],"direction":"ASC"}],"count":"exact","limit":25,"columns":{"id":true,"city":true,"notes":true,"status":true,"lead_id":true,"province":true,"timezone":true,"created_at":true,"business_id":true,"customer_id":true,"description":true,"postal_code":true,"service_type":true,"reminder_sent":true,"scheduled_end":true,"technician_id":true,"scheduled_start":true,"service_address":true,"technician_name":true,"technician_phone":true,"confirmation_sent":true,"customer_id__customers":{"$alias":"customers","$value":{"id":true,"city":true,"email":true,"phone":true,"address":true,"province":true,"full_name":true,"postal_code":true},"$relation":"customers!appointments_customer_id_fkey"}},"filters":{"link":"$and","conditions":[{"field":["status"],"value":{"code":"return context.parameters['status'] || ''","__wwtype":"js"},"operator":"$eq"},{"field":["technician_id"],"value":{"code":"return context.parameters['technician_id'] || ''","__wwtype":"js"},"operator":"$eq"},{"link":"$or","conditions":[{"field":["service_type"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["description"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["technician_name"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["service_address"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["notes"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"}]}]}},"isPersistentOnNav":false},"ce349db5-274d-4257-991b-c93387c279b3":{"id":"ce349db5-274d-4257-991b-c93387c279b3","name":"current_business","tableId":"fffe3ca6-f47f-41b3-a819-65d524f97725","parameters":[],"security":{"accessRule":"authenticated"},"config":{"sort":[{"field":["created_at"],"direction":"ASC"}],"count":"exact","limit":10,"columns":"*"},"isPersistentOnNav":false},"834125bc-d56a-44f5-a681-5e8380b94fcb":{"id":"834125bc-d56a-44f5-a681-5e8380b94fcb","name":"business_team","tableId":"fa46d38a-3ceb-49c8-8334-6289e86faa72","parameters":[],"security":{"accessRule":"authenticated"},"config":{"sort":[{"field":["created_at"],"direction":"ASC"}],"count":"exact","limit":50,"columns":"*"},"isPersistentOnNav":false},"70af069c-44a0-484c-8004-cf2f704ec474":{"id":"70af069c-44a0-484c-8004-cf2f704ec474","name":"jobs_list","tableId":"56d3611a-1150-4ffc-a27f-10b89bc1611e","parameters":[{"name":"status","type":"text","value":"","description":"Filter by job status (new, assigned, scheduled, in_progress, on_hold, completed, cancelled)"},{"name":"priority","type":"text","value":"","description":"Filter by job priority (low, normal, high, emergency)"},{"name":"technician_id","type":"text","value":"","description":"Filter by assigned technician UUID"},{"name":"search","type":"text","value":"","description":"Search by job title, service type, description, technician name, address, or notes"}],"security":{"accessRule":"authenticated"},"config":{"sort":[{"field":["created_at"],"direction":"DESC"}],"count":"exact","limit":25,"columns":{"id":true,"city":true,"notes":true,"status":true,"lead_id":true,"priority":true,"province":true,"job_title":true,"created_at":true,"assigned_at":true,"business_id":true,"customer_id":true,"description":true,"postal_code":true,"actual_start":true,"completed_at":true,"service_type":true,"technician_id":true,"appointment_id":true,"materials_used":true,"work_performed":true,"follow_up_notes":true,"scheduled_start":true,"service_address":true,"technician_name":true,"completion_notes":true,"technician_phone":true,"follow_up_required":true,"customer_id__customers":{"$alias":"customers","$value":{"id":true,"city":true,"email":true,"phone":true,"address":true,"province":true,"full_name":true,"postal_code":true},"$relation":"customers!jobs_customer_id_fkey"}},"filters":{"link":"$and","conditions":[{"field":["status"],"value":{"code":"return context.parameters['status'] || ''","__wwtype":"js"},"operator":"$eq"},{"field":["priority"],"value":{"code":"return context.parameters['priority'] || ''","__wwtype":"js"},"operator":"$eq"},{"field":["technician_id"],"value":{"code":"return context.parameters['technician_id'] || ''","__wwtype":"js"},"operator":"$eq"},{"link":"$or","conditions":[{"field":["job_title"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["service_type"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["description"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["technician_name"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["service_address"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["notes"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"}]}]}},"isPersistentOnNav":false},"82c15d72-f8f3-4fbb-9c70-ea53a7fb32cf":{"id":"82c15d72-f8f3-4fbb-9c70-ea53a7fb32cf","name":"leads_list","tableId":"abbcdc2d-8f5e-47eb-93f8-1a57cd0a10e5","parameters":[{"name":"status","type":"text","value":"","description":"Filter by enquiry status (new, contacted, qualified, appointment_requested, booked, in_progress, completed, lost, cancelled)"},{"name":"urgency","type":"text","value":"","description":"Filter by urgency (low, normal, high, emergency)"},{"name":"source","type":"text","value":"","description":"Filter by lead source (ai_voice, missed_call, sms, website, manual)"},{"name":"search","type":"text","value":"","description":"Search by service type, description, notes, or AI summary"}],"security":{"accessRule":"authenticated"},"config":{"sort":[{"field":["created_at"],"direction":"DESC"}],"count":"exact","limit":25,"columns":{"id":true,"notes":true,"source":true,"status":true,"urgency":true,"ai_summary":true,"created_at":true,"updated_at":true,"assigned_to":true,"business_id":true,"customer_id":true,"description":true,"follow_up_at":true,"service_type":true,"preferred_date":true,"preferred_time":true,"customer_id__customers":{"$alias":"customers","$value":{"id":true,"city":true,"email":true,"phone":true,"address":true,"province":true,"full_name":true,"postal_code":true},"$relation":"customers!leads_customer_id_fkey"}},"filters":{"link":"$and","conditions":[{"field":["status"],"value":{"code":"return context.parameters['status'] || ''","__wwtype":"js"},"operator":"$eq"},{"field":["urgency"],"value":{"code":"return context.parameters['urgency'] || ''","__wwtype":"js"},"operator":"$eq"},{"field":["source"],"value":{"code":"return context.parameters['source'] || ''","__wwtype":"js"},"operator":"$eq"},{"link":"$or","conditions":[{"field":["service_type"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["description"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["notes"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["ai_summary"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"}]}]}},"isPersistentOnNav":false},"4fa6b73e-d524-4899-99ac-f643533a2042":{"id":"4fa6b73e-d524-4899-99ac-f643533a2042","name":"calls_list","tableId":"71df5ae6-8527-417c-8e3f-c10dd161d0fd","parameters":[{"name":"call_status","type":"text","value":"","description":"Filter by call status (initiated, ringing, answered, completed, missed, failed)"},{"name":"direction","type":"text","value":"","description":"Filter by direction (inbound, outbound)"},{"name":"answered_by","type":"text","value":"","description":"Filter by who answered (ai, human, none)"},{"name":"sms_recovery_status","type":"text","value":"","description":"Filter by SMS recovery status (not_needed, pending, sent, replied, failed, suppressed)"},{"name":"search","type":"text","value":"","description":"Search by caller phone number, AI summary, notes, or transcript"}],"security":{"accessRule":"authenticated"},"config":{"sort":[{"field":["started_at"],"direction":"DESC"}],"count":"exact","limit":25,"columns":{"id":true,"notes":true,"lead_id":true,"ended_at":true,"direction":true,"ai_summary":true,"created_at":true,"started_at":true,"transcript":true,"answered_at":true,"answered_by":true,"business_id":true,"call_status":true,"customer_id":true,"caller_number":true,"recording_url":true,"business_number":true,"duration_seconds":true,"escalation_required":true,"sms_recovery_status":true,"sms_recovery_sent_at":true,"customer_id__customers":{"$alias":"customers","$value":{"id":true,"email":true,"phone":true,"full_name":true},"$relation":"customers!calls_customer_id_fkey"}},"filters":{"link":"$and","conditions":[{"field":["call_status"],"value":{"code":"return context.parameters['call_status'] || ''","__wwtype":"js"},"operator":"$eq"},{"field":["direction"],"value":{"code":"return context.parameters['direction'] || ''","__wwtype":"js"},"operator":"$eq"},{"field":["answered_by"],"value":{"code":"return context.parameters['answered_by'] || ''","__wwtype":"js"},"operator":"$eq"},{"field":["sms_recovery_status"],"value":{"code":"return context.parameters['sms_recovery_status'] || ''","__wwtype":"js"},"operator":"$eq"},{"link":"$or","conditions":[{"field":["caller_number"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["ai_summary"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["notes"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"},{"field":["transcript"],"value":{"code":"return context.parameters['search'] || ''","__wwtype":"js"},"operator":"$iLike:contains"}]}]}},"isPersistentOnNav":false}};
    /* wwFront:end */
     const currentNavigationId = ref(undefined);
     const backTablesStore = wwLib.store.backTables;
    const latestFetchParameters = reactive({});
    const groupPagination = reactive({});
    const states = reactive({});
    const data = reactive(
        new Proxy(
            {},
            {
                get(target, key) {
                    if (typeof key === 'string' && regexUid.test(key) && !(key in target)) {
                        const isGrouped = !!getGroupingDepth(key);
                        if (
                            currentNavigationId.value === wwLib.globalVariables._navigationId &&
                            !states[key]?.isLoading &&
                            !states[key]?.isLoaded
                        )
                            fetchData(key).catch(() => null);

                        let metadata = {};
                        if (tableViews[key]?.tableId) {
                            const table = backTablesStore.integrationTables[tableViews[key].tableId];
                         }
                        return {
                            ...getPublicResultShape(null, isGrouped),
                            metadata,
                            isLoading: states[key]?.isLoading || false,
                            isLoaded: states[key]?.isLoaded || false,
                            error: states[key]?.error || null,
                        };
                    }
                    if (typeof key === 'string' && regexUid.test(key)) {
                        return {
                            ...getPublicResultShape(target[key], !!getGroupingDepth(key)),
                            metadata: target[key]?.metadata,
                            isLoading: states[key]?.isLoading,
                            isLoaded: states[key]?.isLoaded,
                            error: states[key]?.error || null,
                        };
                    } else {
                        return target[key];
                    }
                },
            }
        )
    );

    function resetData(resetPersistant) {
        currentNavigationId.value = wwLib.globalVariables._navigationId;
        const shouldKeep = key =>
            !resetPersistant && tableViews[key]?.isPersistentOnNav && (states[key]?.isLoaded || states[key]?.isLoading);
        for (const key in data) if (!shouldKeep(key)) delete data[key];
        for (const key in states) if (!shouldKeep(key)) delete states[key];
        for (const key in latestFetchParameters) if (!shouldKeep(key)) delete latestFetchParameters[key];
        for (const key in groupPagination) if (!shouldKeep(key)) delete groupPagination[key];
    }

    function setData(tableViewId, newData) {
        data[tableViewId] = newData;
    }

    function startLoading(tableViewId) {
        if (!states[tableViewId]) {
            states[tableViewId] = { isLoading: true, isLoaded: false, error: null };
            return;
        }

        states[tableViewId].isLoading = true;
        states[tableViewId].error = null;
    }

    function finishLoadingSuccess(tableViewId) {
        states[tableViewId].isLoaded = true;
        states[tableViewId].isLoading = false;
    }

    function finishLoadingError(tableViewId, error) {
        states[tableViewId].isLoaded = true;
        states[tableViewId].isLoading = false;
        states[tableViewId].error = error;
    }

    function getGroupingDepth(tableViewId) {
        return tableViews[tableViewId]?.config?.groupBy?.length || tableViews[tableViewId]?.groupingDepth || 0;
    }

    function captureGroupPagination(tableViewId, groups) {
        groupPagination[tableViewId] ||= {};

        const capture = group => {
            const pageInfo = group?.childrenPageInfo;
            if (pageInfo?.startCursor) {
                groupPagination[tableViewId][group.id] = {
                    startCursor: pageInfo.startCursor,
                    nextCursor: pageInfo.nextCursor,
                    limit: pageInfo.limit,
                    offset: pageInfo.offset,
                    total: pageInfo.total,
                    hasMore: pageInfo.hasMore,
                };
            }
            if (pageInfo) delete pageInfo.startCursor;
            for (const child of group?.children || []) capture(child);
        };

        for (const group of groups || []) capture(group);
    }

    function getSelectedGroup(tableViewId, group) {
        return group?.id ? findGroup(data[tableViewId]?.groups, group.id) : null;
    }

    function getPaginationOptions(tableViewId, { group } = {}) {
        const tableViewData = data[tableViewId];
        const isGrouped = !!getGroupingDepth(tableViewId);
        if (!isGrouped) return tableViewData?.metadata;

        if (!group) {
            const metadata = tableViewData?.metadata;
            if (!metadata) return null;
            return {
                limit: metadata.limit,
                offset: metadata.offset,
                total: metadata.levelTotal,
                hasMore: metadata.hasMore,
            };
        }

        const selectedGroup = getSelectedGroup(tableViewId, group);
        const pagination = selectedGroup && groupPagination[tableViewId]?.[selectedGroup.id];
        if (!pagination) return null;
        return {
            limit: pagination.limit,
            offset: pagination.offset,
            total: pagination.total,
            hasMore: pagination.hasMore,
        };
    }

    async function fetchData(
        tableViewId,
        { parameters = {}, cursor, noLog = false, mode = 'offset', groupId = null } = {}
    ) {
        if (!groupId) latestFetchParameters[tableViewId] = parameters;
        startLoading(tableViewId);
         try {
            let loadOptions = getGroupingDepth(tableViewId)
                ? {
                      fetchGroupedRows: true,
                      ...(cursor == null ? {} : { cursor }),
                      ...(groupId ? { requestKey: `group:${groupId}` } : {}),
                  }
                : undefined;
             const newData = await loadTableView(tableViewId, parameters, loadOptions);
             if (!newData) {
                 return;
            }

            if (!groupId && mode !== 'load-more') groupPagination[tableViewId] = {};
            if (groupId) {
                const group = findGroup(data[tableViewId]?.groups, groupId);
                if (!group || !['rows', 'groups'].includes(newData.kind))
                    throw new Error('The selected group is no longer available.');
                const currentRows = newData.kind === 'rows' ? group.rows || [] : group.children || [];
                if (newData.kind === 'groups') {
                    // The initial hydration may overlap the first child page. Keep its loaded descendants.
                    const children = new Map((mode === 'load-more' ? currentRows : []).map(child => [child.id, child]));
                    for (const child of newData.groups || [])
                        children.set(
                            child.id,
                            children.has(child.id) ? { ...child, ...children.get(child.id) } : child
                        );
                    group.children = [...children.values()];
                    captureGroupPagination(tableViewId, group.children);
                } else {
                    group.rows = mode === 'load-more' ? [...currentRows, ...(newData.rows || [])] : newData.rows;
                }
                group.childrenPageInfo = {
                    ...group.childrenPageInfo,
                    hasMore: newData.metadata?.hasMore,
                    nextCursor: newData.metadata?.nextCursor,
                    limit: newData.metadata?.limit,
                    offset: newData.metadata?.offset ?? (mode === 'load-more' ? currentRows.length : 0),
                    total: newData.metadata?.levelTotal,
                };
                groupPagination[tableViewId][groupId] = {
                    ...groupPagination[tableViewId][groupId],
                    nextCursor: newData.metadata?.nextCursor,
                    limit: newData.metadata?.limit,
                    offset: newData.metadata?.offset ?? (mode === 'load-more' ? currentRows.length : 0),
                    total: newData.metadata?.levelTotal,
                    hasMore: newData.metadata?.hasMore,
                };
            } else {
                captureGroupPagination(tableViewId, newData.groups);
                setData(
                    tableViewId,
                    mode === 'load-more' ? appendResultPage(getResultItems(data[tableViewId]), newData) : newData
                );
            }
            finishLoadingSuccess(tableViewId);
             return newData;
        } catch (error) {
             finishLoadingError(tableViewId, error);
             throw error;
        }
    }

    async function fetchMore(tableViewId, { parameters = {}, noLog = false, group } = {}) {
        const metadata = data[tableViewId]?.metadata;
        const isGrouped = !!getGroupingDepth(tableViewId);
        const nextParameters = {
            ...latestFetchParameters[tableViewId],
            ...parameters,
        };

        if (isGrouped) {
            if (group) {
                const selectedGroup = getSelectedGroup(tableViewId, group);
                if (!selectedGroup) throw new Error('The selected group is no longer available.');
                const pagination = groupPagination[tableViewId]?.[selectedGroup.id];
                if (pagination?.nextCursor == null || !pagination.hasMore) throw new Error('No more data to load.');
                return fetchData(tableViewId, {
                    parameters: {
                        ...nextParameters,
                        limit: parameters.limit ?? pagination.limit,
                        offset: 0,
                    },
                    cursor: pagination.nextCursor,
                    groupId: selectedGroup.id,
                    mode: 'load-more',
                    noLog,
                });
            }
            const cursor = metadata?.nextCursor;
            if (cursor == null) throw new Error('No more data to load.');
            delete nextParameters.offset;
            return fetchData(tableViewId, {
                parameters: nextParameters,
                cursor,
                mode: 'load-more',
                noLog,
            });
        }

        const nextOffset = metadata?.nextOffset;
        if (nextOffset == null) throw new Error('No more data to load.');
        return fetchData(tableViewId, {
            parameters: { ...nextParameters, offset: nextOffset },
            mode: 'load-more',
            noLog,
        });
    }

    async function setOffset(tableViewId, offset, { group } = {}) {
        if (!group) {
            return fetchData(tableViewId, {
                parameters: { ...latestFetchParameters[tableViewId], offset },
                noLog: true,
            });
        }

        const selectedGroup = getSelectedGroup(tableViewId, group);
        if (!selectedGroup) throw new Error('The selected group is no longer available.');
        const pagination = groupPagination[tableViewId]?.[selectedGroup.id];
        if (!pagination?.startCursor) throw new Error('The selected group is no longer available.');

        return fetchData(tableViewId, {
            parameters: {
                ...latestFetchParameters[tableViewId],
                limit: pagination.limit,
                offset,
            },
            cursor: pagination.startCursor,
            groupId: selectedGroup.id,
            noLog: true,
        });
    }

 
    return {
        tableViews,
        states,
        data,
        resetData,
        setData,
        fetchData,
        fetchMore,
        getPaginationOptions,
        setOffset,
        latestFetchParameters,
     };
});
