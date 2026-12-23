import { describe, it, expect } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { Chart, animator } from 'chart.js';
import WwElement from '../../src/wwElement.vue';

const content = {
    type: 'bar',
    data: { labels: ['A', 'B'], datasets: [{ label: 'Units', data: [3, 5] }] },
    options: {},
};

describe('a chart removed while it animates', () => {
    // Stored as a Vue Proxy, the chart was destroyed through the Proxy and stayed in Chart.js's shared animator: a
    // chart hidden by a `v-if` while it animated was then drawn with no context, and every chart of the page went blank.
    it('leaves the shared animator of Chart.js', async () => {
        const wrapper = mount(WwElement, { props: { uid: 'raw', content, wwEditorState: { isEditing: false } }, attachTo: document.body });
        await flushPromises();
        const chart = Chart.getChart(wrapper.element.querySelector('canvas'));
        expect(chart).toBeTruthy();
        expect(animator.has(chart)).toBe(true);
        wrapper.unmount();
        expect(animator.has(chart)).toBe(false);
    });
});
