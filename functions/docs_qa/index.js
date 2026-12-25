'use strict';
const Anthropic = require('@anthropic-ai/sdk');
const { createHandler } = require('./lib/app');
const { createModel } = require('./lib/claude');
const { connect } = require('./lib/store');

const list = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);

module.exports = createHandler({
  connect,
  // The client reads ANTHROPIC_API_KEY itself.
  askModel: createModel({ client: new Anthropic(), model: process.env.CLAUDE_MODEL || 'claude-opus-5-6' }),
  config: { editorRoles: list(process.env.EDITOR_ROLES) },
});
