import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { ensureWWAuth } from '../../middlewares/weweb.middlewares.js';
import { sessionMiddleware } from '../../middlewares/auth.middlewares.js';
import { fetchWWTableView, fetchTableView } from './tableViews.controllers.js';

const app = new Hono();

app.use('*', sessionMiddleware);
export const similarityBodyLimit = bodyLimit({ maxSize: 512 * 1024 });

if (process.env.ENV === 'editor') {
    app.get('/:tableViewId', ensureWWAuth, fetchWWTableView);
    app.post('/:tableViewId', ensureWWAuth, similarityBodyLimit, fetchWWTableView);
} else {
    app.get('/:tableViewId', fetchTableView);
    app.post('/:tableViewId', similarityBodyLimit, fetchTableView);
}

export default app;
