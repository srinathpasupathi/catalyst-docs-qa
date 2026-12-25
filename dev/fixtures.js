'use strict';
// The tables from the README, and two people to sign in as.
const TABLES = {
  Documents: {
    revision_key: { unique: true, max: 80 }, doc_key: { max: 64 }, revision: { number: true }, doc_name: { max: 200 }, version_id: { max: 36 }, content_hash: { max: 64 },
    chunk_count: { number: true }, updated_at: { number: true }, updated_by: { max: 50 },
  },
  Chunks: {
    chunk_key: { unique: true, max: 50 }, doc_key: { max: 64 }, version_id: { max: 36 }, chunk_number: { number: true },
    heading: { max: 255 }, first_line: { number: true }, last_line: { number: true }, body: { max: 10000 },
  },
};

const person = (user_id, first_name, role_name) => ({
  user_id, first_name, last_name: 'Example', email_id: `${first_name.toLowerCase()}@example.com`, status: 'ACTIVE',
  role_details: { role_id: '1', role_name },
});
const USERS = {
  edith: person('301', 'Edith', 'Editor'),
  rahul: person('302', 'Rahul', 'App User'),
};

module.exports = { TABLES, USERS };
