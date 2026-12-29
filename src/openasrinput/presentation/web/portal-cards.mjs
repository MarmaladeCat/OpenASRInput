import { confirm } from './i18n.mjs';
import { origin, recordId } from './form-utils.mjs';
const $ = (id) => document.getElementById(id);
const fields = ['id', 'name', 'url', 'apiKey', 'profileId'];
const wire = (card) => ({
  ...Object.fromEntries(fields.map((key) => [key, card[key] || ''])),
  clearApiKey: !!card.clearApiKey
});

function renderProfiles(view) {
  const list = view.form.querySelector('[data-role=profiles]');
  const { profiles = [], defaultProfileId = '' } = view.listing || {};
  const profilesLoaded = !!view.listing;
  const selectedProfileId = view.field('profileId').value;
  list.replaceChildren();
  const defaultProfile = profiles.find((profile) => profile.id === defaultProfileId);
  const choices = [
    {
      id: '',
      title: '跟随 Portal 默认',
      note: defaultProfile
        ? `当前默认：${defaultProfile.title} · 每轮录音使用 Portal 当时的默认配置`
        : profilesLoaded
          ? 'Portal 尚未设置默认配置，请到管理页设置后刷新。'
          : '不指定配置 ID；每轮录音由 Portal 选择默认配置。'
    },
    ...profiles
  ];
  if (selectedProfileId && !profiles.some((profile) => profile.id === selectedProfileId)) {
    choices.push({
      id: selectedProfileId,
      title: '当前指定配置',
      note: `${selectedProfileId} · ${profilesLoaded ? '此配置不在当前 Portal 列表中，请重新选择。' : '测试并刷新后可查看配置名称。'}`
    });
  }
  for (const profile of choices) {
    const selected = profile.id === selectedProfileId;
    const card = document.createElement('div');
    card.className = 'profile-card' + (selected ? ' selected' : '');
    const details = document.createElement('div'),
      title = document.createElement('strong'),
      note = document.createElement('p');
    title.textContent = profile.title;
    title.translate = !profiles.includes(profile);
    const phase = profile.capabilities?.recognition?.preview?.phase;
    const preview = phase === 'during_capture' ? '录音中预览'
      : ['after_commit', 'after_audio_end'].includes(phase) ? '停止后逐步出字'
      : phase === 'none' ? '停止后识别' : '预览时机未知';
    note.textContent =
      profile.note ||
      `${profile.id} · ${profile.provider} · ${preview}`;
    details.append(title, note);
    const limit = profile.capabilities?.limits?.maxRecordingMs;
    if (Number.isFinite(limit) && limit > 0) {
      const duration = document.createElement('p');
      duration.textContent = `录音上限 ${limit / 1000} 秒`;
      details.append(duration);
    }
    const button = document.createElement('button');
    button.textContent = selected ? '已选择' : '使用此配置';
    button.setAttribute('aria-pressed', String(selected));
    button.type = 'button';
    button.disabled = selected;
    button.onclick = () => {
      view.field('profileId').value = profile.id;
      view.field('profileId').dispatchEvent(new Event('input', { bubbles: true }));
    };
    card.append(details, button);
    list.append(card);
  }
}

export class PortalCards {
  constructor(api, committed, report, revision, canChange = () => true) {
    Object.assign(this, {
      api,
      committed,
      report,
      revision,
      canChange,
      cards: [],
      active: '',
      views: new Map(),
      saving: false
    });
  }
  isDirty() {
    return [...this.views.values()].some((view) => view.dirty);
  }
  working() {
    return this.saving;
  }
  refresh() {
    for (const view of this.views.values()) this.selection(view);
  }
  load(config, metadata = {}, preserve = false) {
    this.cards = structuredClone(config.cards || []);
    this.active = config.activePortalCardId || '';
    const old = this.views;
    this.views = new Map();
    $('portal-card-list').replaceChildren();
    for (const card of this.cards) {
      const view =
        preserve && old.get(card.id)?.dirty
          ? old.get(card.id)
          : this.create(card, metadata[card.id]);
      this.views.set(card.id, view);
      this.selection(view);
      $('portal-card-list').append(view.form);
    }
    if (!this.cards.length)
      $('portal-card-list').textContent =
        '暂无 Portal 卡，请在下方新增；联合安装会自动添加本机 Portal。';
    const view =
      preserve && old.get('new')?.dirty
        ? old.get('new')
        : this.create(
            {
              id: recordId(),
              name: '',
              url: 'http://127.0.0.1:10087',
              apiKey: '',
              profileId: ''
            },
            {},
            true
          );
    this.views.set('new', view);
    this.selection(view);
    $('portal-card-new').replaceChildren(view.form);
    for (const view of old.values())
      if (![...this.views.values()].includes(view)) view.generation++;
  }
  create(card, metadata = {}, isNew = false) {
    const form = $('portal-card-template').content.firstElementChild.cloneNode(true);
    const view = {
      form,
      id: card.id,
      original: card,
      isNew,
      dirty: false,
      pending: false,
      generation: 0
    };
    form.dataset.cardId = card.id;
    const field = (name) => form.elements.namedItem(name);
    view.field = field;
    for (const name of ['name', 'url', 'profileId']) field(name).value = card[name] || '';
    view.origin = origin(card.url);
    view.listing = metadata?.ok ? metadata : null;
    field('clearApiKey').parentElement.hidden = !card.hasApiKey;
    renderProfiles(view);
    form.querySelector('[data-role=title]').textContent = isNew ? '配置新 Portal 卡' : card.name;
    form.querySelector('[data-role=title]').translate = isNew;
    form.querySelector('[data-action=save]').textContent = isNew
      ? '保存并新增 Portal 卡'
      : '保存此卡';
    for (const action of ['use', 'delete'])
      form.querySelector(`[data-action=${action}]`).hidden = isNew;
    this.message(view, metadata?.ok !== undefined ? this.resultText(metadata) : '尚未测试');
    form.oninput = ({target}) => {
      view.dirty = true;
      view.generation++;
      if (target.name === 'url') {
        const next = origin(target.value);
        if (next !== view.origin) {
          field('apiKey').value = '';
          field('profileId').value = '';
          field('clearApiKey').checked = false;
          view.origin = next;
        }
      }
      if (['url', 'apiKey', 'clearApiKey'].includes(target.name)) view.listing = null;
      if (target.name === 'clearApiKey') field('apiKey').value = '';
      if (target.name !== 'name') renderProfiles(view);
      this.message(view, '配置已修改，请重新测试并保存。');
      this.selection(view);
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!this.valid(view)) return;
      const value = this.value(view);
      const cards = isNew
        ? [...this.cards, value]
        : this.cards.map((card) => (card.id === view.id ? value : card));
      const active = value.clearApiKey
        ? (this.active === value.id ? '' : this.active) : this.active || value.id;
      this.persist(cards, active, view);
    };
    form.querySelector('[data-action=test]').onclick = () => this.test(view);
    form.querySelector('[data-action=use]').onclick = () => {
      if (view.dirty) return this.message(view, '请先保存此卡，再使用。');
      this.persist(this.cards, view.id, view);
    };
    form.querySelector('[data-action=delete]').onclick = () => {
      if (
        !confirm(
          this.active === view.id
            ? '删除当前 Portal 卡？删除后需要选择其他卡才能录音。'
            : '删除此 Portal 卡？'
        )
      )
        return;
      this.persist(
        this.cards.filter((card) => card.id !== view.id),
        this.active === view.id ? '' : this.active,
        view
      );
    };
    return view;
  }
  value(view) {
    return {
      id: view.id,
      clearApiKey: view.field('clearApiKey').checked,
      ...Object.fromEntries(
        ['name', 'url', 'apiKey', 'profileId'].map((name) => [name, view.field(name).value.trim()])
      )
    };
  }
  valid(view) {
    const value = this.value(view);
    if (!value.name || !value.url || (!value.apiKey && view.field('apiKey').required)) {
      this.message(view, '请填写名称、Portal 地址和此卡的识别 Key。');
      return false;
    }
    return view.form.reportValidity();
  }
  message(view, text) {
    view.form.querySelector('[data-role=result]').textContent = text;
  }
  resultText(result) {
    const at = result.updatedAt ? ' · ' + new Date(result.updatedAt * 1000).toLocaleString() : '';
    return (
      (result.ok
        ? `连接通过 · ${result.elapsedMs} ms`
        : `连接失败 · ${result.elapsedMs} ms · ${result.error}`) + at
    );
  }
  selection(view) {
    const active = !view.isNew && view.id === this.active;
    view.form.classList.toggle('selected', active);
    view.form.querySelector('[data-role=active]').textContent = active ? '当前使用' : '';
    const use = view.form.querySelector('[data-action=use]');
    use.textContent = active ? '当前使用' : '使用此 Portal';
    use.hidden = view.isNew || active;
    use.disabled = active || view.dirty || this.saving || !view.original.hasApiKey;
    const key = view.field('apiKey');
    const clear = view.field('clearApiKey').checked;
    const retain = view.original.hasApiKey && view.origin === origin(view.original.url);
    key.required = !retain && !clear;
    key.disabled = clear || this.saving;
    key.placeholder = clear ? '清除已保存的接入 Key' : retain ? '已保存；留空保留本卡 Key'
      : view.original.hasApiKey ? '服务地址已更改，请重新填写 Key' : '此 Portal 的独立识别 Key';
    const admin = view.form.querySelector('[data-role=admin]');
    admin.hidden = !view.origin;
    if (view.origin) admin.href = view.origin + '/admin';
    else admin.removeAttribute('href');
    view.form.querySelector('[data-action=test]').disabled = clear || view.pending || this.saving;
    for (const button of view.form.querySelectorAll('.profile-card button'))
      button.disabled = this.saving || button.getAttribute('aria-pressed') === 'true';
  }
  async persist(cards, active, view) {
    if (this.saving || !this.canChange()) return;
    this.saving = true;
    for (const item of this.views.values())
      item.form.querySelectorAll('button,input').forEach((control) => (control.disabled = true));
    try {
      const value = await this.api('config', 'PATCH', {
        revision: this.revision(),
        patch: { portal: { cards: cards.map(wire), activePortalCardId: active } }
      });
      // Preserve other unsaved cards, but not the card just committed/deleted.
      view.dirty = false;
      this.committed(value);
      this.load(value.config.portal, value.portalCardMetadata, true);
      this.report('Portal 卡已保存，当前选择在下一轮录音生效。', 'success');
    } catch (error) {
      this.message(view, error.message);
      this.report(error.message, 'error');
    } finally {
      this.saving = false;
      for (const item of this.views.values()) {
        item.form.querySelectorAll('button,input').forEach((control) => (control.disabled = false));
        this.selection(item);
      }
    }
  }
  async test(view) {
    if (view.pending || this.saving || !this.valid(view)) return;
    const generation = ++view.generation;
    view.pending = true;
    const button = view.form.querySelector('[data-action=test]');
    button.disabled = true;
    this.message(view, '正在测试连接与 HTTP 往返时延…');
    try {
      const result = await this.api('portal/test', 'POST', {
        revision: this.revision(),
        card: this.value(view)
      });
      if (generation !== view.generation) return;
      this.message(view, this.resultText({ ...result, updatedAt: Date.now() / 1000 }));
      if (result.ok) {
        view.listing = result;
        renderProfiles(view);
        view.form.querySelector('details').open = true;
      }
    } catch (error) {
      if (generation === view.generation) this.message(view, error.message);
    } finally {
      view.pending = false;
      this.selection(view);
    }
  }
}
