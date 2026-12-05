export { defineTool, UI_VERBS } from '@hiveflow/swarm-core';
export const slugish = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
