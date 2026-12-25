'use strict';
const { createDocuments } = require('./documents');
const { AppError } = require('./errors');

const MAX_BODY_BYTES = 512 * 1024;

function createHandler({ connect, askModel, config, now, log = console }) {
  return async (req, res) => {
    try {
      const [first, key, ...rest] = new URL(req.url, 'http://local').pathname.split('/').filter(Boolean);
      const catalyst = connect(req);
      // Every route needs a signed-in user. There is no public route.
      const user = await catalyst.getUser();
      const route = `${req.method} /${first || ''}${key ? '/:key' : ''}${rest.length ? '/...' : ''}`;
      if (route === 'GET /me') return send(res, 200, { name: user.name, isEditor: config.editorRoles.includes(user.role) });

      const documents = createDocuments({ store: await catalyst.getStore(), askModel, config, now, log });
      switch (route) {
        case 'GET /documents':
          return send(res, 200, await documents.list());
        case 'POST /documents':
          return send(res, 200, await documents.save(user, await readJson(req)));
        case 'DELETE /documents/:key':
          return send(res, 200, await documents.remove(user, key));
        case 'POST /ask':
          return send(res, 200, await documents.ask(await readJson(req)));
        default:
          throw new AppError(404, 'not_found', 'No such route');
      }
    } catch (err) {
      if (err instanceof AppError) return send(res, err.status, { error: err.code, message: err.message });
      // Only these fields. An error object from an SDK can contain request headers with tokens.
      log.error(`docs_qa failed: ${err && (err.statusCode || err.status || '')} ${err && (err.code || err.name || '')} ${err && err.message}`);
      return send(res, 500, { error: 'server_error', message: 'Something went wrong. Please try again.' });
    }
  };
}

async function readJson(req) {
  // A form on another site cannot send this content type without a CORS preflight.
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new AppError(415, 'not_json', 'Send Content-Type: application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new AppError(413, 'too_large', 'Body is too large');
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AppError(400, 'invalid_json', 'Body is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'invalid_json', 'Body must be a JSON object');
  return body;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

module.exports = { createHandler };
