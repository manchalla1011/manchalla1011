<template>
    <dialog v-if="destination" ref="dialog" class="preview-link" aria-label="External link" @close="destination = null">
        <p>
            Open <strong>{{ destination.host }}</strong> in a new tab?
        </p>
        <div class="preview-link__actions">
            <button type="button" @click="dialog.close()">Cancel</button>
            <a :href="destination.href" target="_blank" rel="noopener noreferrer" @click="dialog.close()">
                Open in new tab
            </a>
        </div>
    </dialog>
</template>

<script setup>
import { nextTick, onBeforeUnmount, ref } from 'vue';

const dialog = ref(null);
const destination = ref(null);

async function prompt(url) {
    destination.value = url;
    await nextTick();
    dialog.value?.showModal();
}

wwLib.$on('canvas:externalLink', prompt);
onBeforeUnmount(() => wwLib.$off('canvas:externalLink', prompt));
</script>

<style scoped lang="scss">
.preview-link {
    margin: auto;
    max-width: min(360px, 90vw);
    padding: 20px;
    border: 0;
    border-radius: 12px;
    color: #20232b;
    background: white;
    font:
        14px/1.5 system-ui,
        sans-serif;
    overflow-wrap: anywhere;

    &::backdrop {
        background: rgb(0 0 0 / 35%);
    }

    p {
        margin: 0 0 16px;
    }

    &__actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 8px;
    }

    button,
    a {
        border: 0;
        padding: 8px 12px;
        border-radius: 6px;
        cursor: pointer;
        font: inherit;
        color: inherit;
        background: #f0f1f4;
    }

    a {
        color: white;
        background: #2755cd;
        text-decoration: none;
    }
}
</style>
