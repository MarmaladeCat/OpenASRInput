// OpenASR Theme v1. Only fixed color tokens cross the file boundary.
import { recordId } from './form-utils.mjs';
const colors = ['bg', 'subtle', 'line', 'text', 'muted', 'accent', 'active'];
function valid(theme) {
  const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));
  return exact(theme, ['version', 'name', 'light', 'dark']) && theme.version === 1
    && typeof theme.name === 'string' && /^[\p{L}\p{N} ·._-]{1,48}$/u.test(theme.name) && theme.name.trim()
    && ['light', 'dark'].every(mode => exact(theme[mode], colors)
      && colors.every(key => typeof theme[mode][key] === 'string' && /^#[0-9a-f]{6}$/i.test(theme[mode][key])));
}

const root = document.documentElement;
const open = document.querySelector('[data-theme-store]');
const storageKey = `openasr-themes-v1:${open.dataset.themeStore}`;
const dialog = document.createElement('dialog');
dialog.className = 'theme-store';
dialog.setAttribute('aria-labelledby', 'theme-title');
dialog.translate = false;
document.body.append(dialog);
const text = (zh, en) => root.lang.startsWith('zh') ? zh : en;
function element(tag, label = '') {
  const node = document.createElement(tag);
  node.textContent = label;
  return node;
}
function button(label, click) {
  const node = element('button', label);
  node.type = 'button';
  node.onclick = click;
  return node;
}
function report(message) {
  dialog.querySelector('[role=status]').textContent = message;
}

const page = document.getElementById('settings-theme');
const panel = document.getElementById('theme');
const identity = name => name.normalize('NFKC').trim().toLowerCase();
const tokens = ['background', 'surface', 'border', 'text', 'muted', 'accent', 'accentBackground'];
function expand(input) {
  const values = Object.fromEntries(tokens.map((key, i) => [key, input[colors[i]]]));
  return { ...values, keyText: input.text, waveStart: input.muted,
    successText: input.accent, successBackground: input.active };
}

export class ThemeStore {
  constructor(builtins, changed, preview) {
    Object.assign(this, { builtins, changed, preview });
    open.onclick = () => {
      this.render();
      dialog.showModal();
    };
    dialog.onclose = () => this.preview();
    new MutationObserver(() => this.preview()).observe(root, { attributes: true, attributeFilter: ['lang'] });
  }

  load(config) {
    // Older settings used preset IDs directly. Keep those selections and
    // imported presets, without preinstalling the entire website catalog.
    const enabled = new Set(['evergreen', 'material', config.settings.theme, config.overlay.theme,
      ...(config.themes.installed || [])]);
    this.catalog = new Map(this.builtins.filter(theme => enabled.has(theme.id)).map(theme => [theme.id, theme]));
    this.custom = structuredClone(config.themes.custom);
    for (const [id, theme] of Object.entries(this.custom)) this.add(id, theme);
    this.legacy = '';
    // Read the old site-local list once. Only Save commits the migration.
    if (!config.themes.migrated) {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey));
        if (Array.isArray(saved?.themes) && saved.themes.length <= 32) {
          for (const theme of saved.themes.filter(valid)) {
            const id = this.install(theme, true);
            if (theme.name === saved.active) this.legacy = id;
          }
        }
      } catch { /* Storage may be unavailable. */ }
    }
    this.options(this.legacy || config.settings.theme, config.overlay.theme);
    if (dialog.open) this.render();
  }

  draft() {
    const installed = [...this.catalog.keys()].filter(id => !this.custom[id] && !this.isDefault(id));
    return { custom: this.custom, installed, migrated: true };
  }

  isDefault(id) {
    return id === 'evergreen' || id === 'material';
  }

  add(id, theme) {
    this.custom[id] = theme;
    this.catalog.set(id, { id, title: theme.name, light: expand(theme.light), dark: expand(theme.dark) });
  }

  install(theme, migrating = false) {
    const name = identity(theme.name);
    const existing = [...this.builtins, ...this.catalog.values()].find(item =>
      [item.id, item.title, ...(this.custom[item.id] ? [] : item.title.split('·'))]
        .some(alias => identity(alias) === name));
    if (existing) {
      if (['light', 'dark'].every(mode => tokens.every((key, i) =>
        existing[mode][key].toLowerCase() === theme[mode][colors[i]].toLowerCase()))) {
        this.catalog.set(existing.id, existing);
        return existing.id;
      }
      if (!migrating) throw new Error('duplicate');
      theme = { ...theme, name: [...theme.name].slice(0, 40).join('') + ' - ' + recordId().slice(0, 5) };
    }
    if (Object.keys(this.custom).length >= 32) throw new Error('full');
    const id = 'custom-' + recordId();
    this.add(id, theme);
    return id;
  }

  options(pageId, panelId) {
    for (const select of [page, panel]) {
      select.replaceChildren();
      if (select === panel) select.add(new Option('跟随设置页面主题', 'settings'));
      for (const theme of this.catalog.values()) {
        const option = new Option(theme.title, theme.id);
        if (this.custom[theme.id]) option.translate = false;
        select.add(option);
      }
    }
    page.value = pageId;
    panel.value = panelId;
  }

  apply(theme = this.catalog.get(page.value)) {
    const mode = document.getElementById('settings-color-mode').value;
    root.dataset.theme = theme.id;
    root.dataset.mode = mode;
    for (const [key, value] of Object.entries(theme[mode])) root.style.setProperty('--' + key, value);
    open.textContent = text('管理主题', 'Manage themes');
    return panel.value === 'settings' ? theme : this.catalog.get(panel.value);
  }

  select(id, panelId = panel.value) {
    this.options(id, panelId);
    this.changed();
    this.preview();
    this.render();
  }

  render() {
    const title = element('h2', text('管理主题', 'Manage themes'));
    title.id = 'theme-title';
    const header = element('div');
    header.append(title, button(text('关闭', 'Close'), () => dialog.close()));
    const file = element('input');
    file.type = 'file';
    file.accept = '.openasr_theme,.json,application/json';
    file.hidden = true;
    file.onchange = async () => {
      const source = file.files[0];
      if (!source) return;
      file.value = '';
      try {
        if (source.size > 16384) throw new Error();
        const theme = JSON.parse(await source.text());
        if (!valid(theme)) throw new Error();
        if (dialog.open && file.isConnected) this.select(this.install(theme));
      } catch (error) {
        if (error.message === 'duplicate') return report(text('名称已使用，请重命名后再安装。', 'Name in use. Rename the theme first.'));
        if (error.message === 'full') return report(text('请先移除一个主题。', 'Remove a theme first.'));
        report(text('需要有效的 OpenASR v1 JSON 主题，最大 16 KiB。', 'Expected an OpenASR v1 JSON theme, up to 16 KiB.'));
      }
    };
    const tools = element('div');
    tools.append(button(text('导入主题', 'Import theme'), () => file.click()), file,
      button(text('恢复默认', 'Restore default'), () => this.select('evergreen')));
    const status = element('p', text('导入、切换和删除后请保存设置。页面与面板共用主题。',
      'Save settings to keep changes. The page and panel share this list.'));
    status.setAttribute('role', 'status');
    dialog.replaceChildren(header, tools, status);
    for (const theme of this.catalog.values()) {
      const row = element('div');
      const swatch = element('span');
      swatch.className = 'theme-swatch';
      swatch.style.background = `linear-gradient(90deg,${theme.light.accent} 50%,${theme.dark.accent} 50%)`;
      const use = button(text('使用', 'Use'), () => this.select(theme.id));
      if (page.value === theme.id) {
        use.textContent = text('已选择', 'Selected');
        use.disabled = true;
      }
      row.append(swatch, element('strong', theme.title), button(text('预览', 'Preview'), () => {
        this.apply(theme);
        report(text('正在预览：', 'Preview: ') + theme.title);
      }), use);
      if (!this.isDefault(theme.id)) row.append(button(text('删除', 'Delete'), () => {
        this.catalog.delete(theme.id);
        delete this.custom[theme.id];
        this.select(page.value === theme.id ? 'evergreen' : page.value,
          panel.value === theme.id ? 'material' : panel.value);
      }));
      dialog.append(row);
    }
  }
}
