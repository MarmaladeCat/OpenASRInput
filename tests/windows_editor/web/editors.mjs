import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, drawSelection, placeholder, keymap } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
import { Schema } from 'prosemirror-model';
import { EditorState as RichState, TextSelection } from 'prosemirror-state';
import { EditorView as RichView } from 'prosemirror-view';

const cm = new Map();
for (const name of ['codemirror', 'composer']) {
  const editable = new Compartment();
  const view = new EditorView({
    parent: document.getElementById(name),
    state: EditorState.create({ extensions: [
      history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorView.lineWrapping,
      editable.of(EditorView.editable.of(true)),
      EditorView.contentAttributes.of({ 'aria-label': name }),
      ...(name === 'composer' ? [
        // OpenChamber 2.7.1 keeps drawn selection/caret layers on Windows too.
        drawSelection(),
        EditorView.contentAttributes.of(view => view.state.doc.length === 0 ? { class: 'cm-composer-empty' } : null),
        EditorView.contentAttributes.of({ 'aria-placeholder': 'Type a message', style: '--composer-placeholder: "Type a message"' }),
      ] : [placeholder('Type a message')]),
      EditorView.updateListener.of(update => { if (update.docChanged) save(); }),
    ] }),
  });
  cm.set(name, { view, editable });
}
const schema = new Schema({ nodes: {
  doc: { content: 'paragraph+' },
  paragraph: { content: 'text*', toDOM: () => ['p', 0] },
  text: {},
} });
const rich = new RichView(document.getElementById('prosemirror'), {
  state: RichState.create({ schema }),
  attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'ProseMirror' },
  dispatchTransaction(transaction) { rich.updateState(rich.state.apply(transaction)); save(); },
});
function value(name) {
  if (cm.has(name)) return cm.get(name).view.state.doc.toString();
  if (name === 'prosemirror') return rich.state.doc.textBetween(0, rich.state.doc.content.size, '\n');
  const e = document.getElementById(name);
  return e.value ?? e.innerText;
}
function save() {
  chrome.webview.postMessage({
    ...Object.fromEntries(['first', 'second', 'input', 'placeholder', 'css', 'paragraph', 'codemirror', 'composer', 'prosemirror', 'ignored'].map(name => [name, value(name)])),
    passwordLength: document.getElementById('password').value.length,
    readOnly: value('readonly'),
  });
}
document.addEventListener('input', save);
addEventListener('load', save);
document.getElementById('ignored').addEventListener('beforeinput', e => e.preventDefault());
window.fixture = function(action, name, start, length, enabled, text) {
  if (cm.has(name)) {
    const { view, editable } = cm.get(name);
    if (action === 'set') view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: text.length } });
    if (action === 'readonly') view.dispatch({ effects: editable.reconfigure(EditorView.editable.of(!enabled)) });
    view.focus();
    if (action === 'select-all') view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
    if (action === 'select') view.dispatch({ selection: { anchor: start, head: start + length } });
    view.contentDOM.scrollIntoView({ block: 'center' });
  } else if (name === 'prosemirror') {
    if (action === 'set') rich.updateState(RichState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph', null, text ? [schema.text(text)] : [])]) }));
    if (action === 'readonly') rich.setProps({ editable: () => !enabled });
    rich.focus();
    if (action === 'select-all') rich.dispatch(rich.state.tr.setSelection(TextSelection.create(rich.state.doc, 1, rich.state.doc.content.size - 1)));
    if (action === 'select') rich.dispatch(rich.state.tr.setSelection(TextSelection.create(rich.state.doc, start + 1, start + length + 1)));
    rich.dom.scrollIntoView({ block: 'center' });
  } else {
    const e = document.getElementById(name);
    if (action === 'set') {
      if ('value' in e) e.value = text;
      else if (name === 'paragraph') { const p = document.createElement('p'); p.append(text || document.createElement('br')); e.replaceChildren(p); }
      else e.textContent = text;
    }
    e.focus();
    if (action === 'select-all') {
      if (e.select) e.select();
      else { const r = document.createRange(); r.selectNodeContents(e); getSelection().removeAllRanges(); getSelection().addRange(r); }
    } else if (action === 'select') {
      if (e.setSelectionRange) e.setSelectionRange(start, start + length);
      else { const r = document.createRange(); const node = e.firstChild?.nodeType === Node.TEXT_NODE ? e.firstChild : e; r.setStart(node, start); r.setEnd(node, start + length); getSelection().removeAllRanges(); getSelection().addRange(r); }
    } else if (action === 'undo') document.execCommand('undo');
    else if (action === 'readonly') { if ('readOnly' in e) e.readOnly = enabled; else e.contentEditable = String(!enabled); }
    e.scrollIntoView({ block: 'center' });
  }
  save();
};
