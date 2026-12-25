import { zcAuth } from './auth.bundle.js';

const API = '/server/docs_qa';
const HOME = '/app/index.html';
const $ = (id) => document.getElementById(id);
let me;

// Everything from the server is added as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function notice(message, isBad = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('bad', isBad);
}

async function api(path, body, method = body ? 'POST' : 'GET') {
  const response = await fetch(API + path, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({ message: 'The server sent an unexpected answer.' }));
  if (!response.ok) throw new Error(data.message);
  return data;
}

async function busy(container, action) {
  const controls = container.querySelectorAll('button');
  controls.forEach((c) => { c.disabled = true; });
  try {
    await action();
  } catch (err) {
    notice(err.message, true);
  } finally {
    controls.forEach((c) => { c.disabled = false; });
  }
}

async function showDocuments() {
  const documents = await api('/documents');
  $('documents').replaceChildren(...documents.map((d) => {
    const item = el('li', {}, el('p', { textContent: d.name }),
      el('p', { className: 'small', textContent: `${d.passages} ${d.passages === 1 ? 'passage' : 'passages'}, updated ${new Date(d.updatedAt).toLocaleString()}` }));
    if (me.isEditor) {
      const remove = el('button', { type: 'button', className: 'plain', textContent: 'Delete' });
      remove.setAttribute('aria-label', `Delete ${d.name}`);
      remove.onclick = () => window.confirm(`Delete ${d.name}?`) && busy(item, async () => {
        await api(`/documents/${d.key}`, undefined, 'DELETE');
        await showDocuments();
        notice(`${d.name} deleted.`);
      });
      item.append(remove);
    }
    return item;
  }));
  if (!documents.length) $('documents').append(el('li', { textContent: 'No documents yet.' }));
}

function showAnswer({ found, parts, sources }) {
  $('answer-title').textContent = found ? 'Answer' : 'Not found in the documents';
  $('answer-text').replaceChildren(...(found
    ? parts.flatMap((p) => [p.text, ...p.sources.map((n) => el('a', { href: `#source-${n}`, textContent: `[${n}]` }))])
    : ['Try other words. The search compares words, not meanings.']));
  $('sources').replaceChildren(...sources.map((s) => el('li', { id: `source-${s.number}` },
    el('p', { textContent: `[${s.number}] ${s.document}${s.heading ? `, ${s.heading}` : ''}` }),
    el('p', { className: 'small', textContent: s.firstLine === s.lastLine ? `Line ${s.firstLine}` : `Lines ${s.firstLine} to ${s.lastLine}` }),
    ...s.quotes.map((q) => el('blockquote', { textContent: q })))));
  $('answer').hidden = false;
  $('answer-title').focus();
}

$('ask-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const question = new FormData(event.currentTarget).get('question');
  busy(event.currentTarget, async () => {
    $('answer').hidden = true;
    notice('Looking for an answer...');
    showAnswer(await api('/ask', { question }));
    notice('');
  });
});

$('add-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const files = [...form.elements.files.files];
  busy(form, async () => {
    let done = 0;
    try {
      for (const file of files) {
        notice(`Saving ${file.name}...`);
        await api('/documents', { name: file.name, markdown: await file.text() }).catch((err) => { throw new Error(`${file.name}: ${err.message}`); });
        done++;
      }
      form.reset();
      notice(`${done} saved.`);
    } finally {
      if (done) await showDocuments();
    }
  });
});

$('sign-in').onclick = () => zcAuth.hostedSignIn(HOME);
$('sign-out').onclick = () => zcAuth.signOut(HOME);

async function start() {
  await zcAuth.init(); // loads the project ID, and must come first
  const user = await zcAuth.isUserAuthenticated().catch((err) => {
    if (err.statusCode === 401) return false;
    throw err;
  });
  if (!user) {
    $('signed-out').hidden = false;
    return;
  }
  me = await api('/me');
  $('name').textContent = me.name;
  $('who').hidden = false;
  $('signed-in').hidden = false;
  $('add-form').hidden = !me.isEditor;
  await showDocuments();
}

start().catch((err) => notice(`Could not load the page: ${err.message}`, true));
