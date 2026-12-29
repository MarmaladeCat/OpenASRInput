import { confirm, sourceText, userOption, userText } from './i18n.mjs';
import { PersonalHotwords, wordIdentity } from './personal-hotwords.mjs';
import { ModelCards } from './model-cards.mjs';
import { ThemeStore } from './themes.mjs';
import { PortalCards } from './portal-cards.mjs';
import { AudioCalibration } from './audio-calibration.mjs';
import { SettingsSession } from './settings-session.mjs';

const byId = (id) => document.getElementById(id);
const settingsSession = new SettingsSession(expireSettings);
let statusTimer, themeStore, runningFramework;
let statusPending = false;
const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('openasrinput-config') : null;
let config,
  revision,
  configPath,
  dirty = false,
  busy = false;
let hotwords,
  hotwordsDirty = false,
  hotwordsBusy = false;
let dictionaryCatalog;
let calibration;
const modelCards = new ModelCards(
  api,
  (value) => {
    config.textEdit = value.config.textEdit;
    revision = value.revision;
    updates?.postMessage(revision);
  },
  notice,
  () => revision
);
let recommendationWords = [],
  recommendationPage = 0;
const portalCards = new PortalCards(
  api,
  (value) => {
    config.portal = value.config.portal;
    revision = value.revision;
    updates?.postMessage(revision);
    hotwords = null;
    dictionaryCatalog = null;
    byId('hotwords-form').hidden = true;
    byId('hotwords-dictionaries').hidden = true;
    byId('hotwords-status').textContent = 'Portal 卡已更新，请刷新当前连接的个人热词。';
    preview();
  },
  notice,
  () => revision,
  () => {
    if (
      dirty ||
      hotwordsDirty ||
      busy ||
      hotwordsBusy ||
      modelCards.working() ||
      calibration?.working()
    ) {
      notice('请先保存或放弃其他设置/热词修改，再切换或保存 Portal 卡。', 'error');
      return false;
    }
    return true;
  }
);
const personalTable = new PersonalHotwords('hotwords', {
  changed: hotwordsChanged,
  report: (message) => notice(message, 'error'),
  run: async (operation) => {
    if (!hotwords || busy || hotwordsBusy) return;
    hotwordWorking(true);
    try {
      await operation();
    } catch (error) {
      notice(error.message, 'error');
    } finally {
      hotwordWorking(false);
    }
  }
});
const names = {
  idle: '空闲',
  connecting: '录音中（等待后端，音频缓存）',
  listening: '录音中',
  pausing: '收尾中',
  processing: '正在按语音指令修改选区',
  paused: '待命（快捷键开始录音）',
  failed: '故障',
  stopped: '未启动'
};

function notice(message, tone = '') {
  byId('feedback').textContent = message;
  byId('feedback').dataset.tone = tone;
}

function api(path, method = 'GET', body) {
  return settingsSession.request(path, method, body);
}

function expireSettings() {
  hidePanelPreview();
  document.querySelector('dialog.theme-store[open]')?.close();
  clearInterval(statusTimer);
  document.removeEventListener('visibilitychange', trackStatus);
  byId('settings-home').disabled = true;
  byId('settings-latency').textContent = '设置页面已过期';
  calibration?.dispose();
  for (const element of document.querySelectorAll('.settings-layout, footer')) {
    element.inert = true;
    element.hidden = true;
  }
  byId('settings-expired').hidden = false;
  byId('settings-expired').focus();
  // Default-browser tabs may reject script closing. Keep an inert expired page.
  window.close();
}

function changed() {
  dirty = true;
  byId('dirty-indicator').hidden = false;
  notice('有未保存的设置。');
}

function saving(value) {
  busy = value;
  byId('save').disabled = value;
  byId('reload').disabled = value;
  document
    .querySelectorAll(
      'main input, main select, #devices-refresh, .profile-card button, #page-hotwords button, #page-text-edit button, #page-portal button'
    )
    .forEach((field) => {
      field.disabled = value;
    });
  personalTable.working(value);
  renderRecommendations();
  if (!value) {
    portalCards.refresh();
    preview();
  }
}

function chooseValue(id, value, label = value) {
  const field = byId(id);
  if (
    field.tagName === 'SELECT' &&
    ![...field.options].some((option) => option.value === String(value))
  ) {
    field.add(userOption(String(label), String(value)));
  }
  field.value = String(value);
}

function appearance() {
  return {
    theme: byId('theme').value,
    colorMode: byId('color-mode').value,
    scale: Number(byId('scale').value),
    width: Number(byId('width').value),
    fontSize: Number(byId('font-size').value),
    radius: Number(byId('radius').value),
    position: byId('position').value,
    transparency: Number(byId('transparency').value)
  };
}

function keyboardPolicy() {
  const choice = byId('input-framework').value;
  const framework = choice === 'auto' ? runningFramework : choice;
  byId('keyboard-inline').disabled = busy || (!!framework && framework !== 'fcitx5');
}

let previewTimer;
function hidePanelPreview() {
  clearTimeout(previewTimer);
  byId('preview-stage').hidden = true;
}

function showPanelPreview() {
  hidePanelPreview();
  if (byId('page-panel').hidden || byId('show-preview').disabled) return;
  byId('preview-stage').hidden = false;
  preview();
  previewTimer = setTimeout(hidePanelPreview, 3000);
}

function preview() {
  const options = appearance(), theme = themeStore?.apply();
  if (!theme) return;
  keyboardPolicy();
  byId('width-value').textContent = options.width + ' px';
  byId('radius-value').textContent = options.radius + ' px';
  byId('gain-value').textContent = Number(byId('gain').value).toFixed(2) + '×';
  const card = byId('voice-preview');
  const inlineOnly = byId('voice-presentation').value === 'inline';
  byId('preview-word-count').hidden = inlineOnly;
  card.querySelector('.voice-buffer').hidden = inlineOnly;
  card.classList.toggle('slim', inlineOnly);
  byId('preview-size-text').hidden = inlineOnly;
  byId('preview-policy').hidden = inlineOnly;
  byId('font-size').disabled = inlineOnly || busy;
  for (const [key, value] of Object.entries(theme[options.colorMode])) {
    card.style.setProperty('--' + key, value);
  }
  card.style.colorScheme = options.colorMode;
  card.style.opacity = 1 - options.transparency / 100;
  const hidden = options.position === 'hidden' || options.transparency === 100;
  byId('show-preview').disabled = hidden;
  if (hidden) hidePanelPreview();
  byId('preview-stage').dataset.position = options.position;
  card.style.visibility = hidden ? 'hidden' : 'visible';
  byId('preview-layout-label').textContent = hidden ? '面板已隐藏'
    : sourceText(byId('position').selectedOptions[0]) + (inlineOnly ? ' · 两行录音提示' : ' · 三行预览');
  for (const warning of document.querySelectorAll('[data-panel-warning]')) {
    warning.hidden = !hidden;
    warning.textContent = byId('voice-presentation').value === 'panel'
      ? '面板不可见，听写初稿和选区修改指令都不会显示。定稿仍会输入。'
      : '面板不可见，选区修改指令不会显示。';
  }
  card.style.setProperty('--panel-radius', options.radius + 'px');
  card.style.setProperty('--panel-font', options.fontSize + 'px');
  const available = Math.max(1, innerWidth - 24);
  const scale = Math.min(options.scale, available / 320, (innerHeight - 24) / (inlineOnly ? 96 : 156));
  card.style.zoom = scale;
  card.style.width = Math.min(options.width, available / scale) + 'px';
}

function showPage(page, focus = true) {
  hidePanelPreview();
  document.querySelectorAll('#settings-nav [role=tab]').forEach((tab) => {
    const active = tab.dataset.page === page;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    byId('page-' + tab.dataset.page).hidden = !active;
    if (active && focus) tab.focus();
  });
  revealActiveTab();
  byId('settings-body').scrollTop = 0;
  if (page === 'appearance' || page === 'panel') preview();
}

function populate(value, preserveModelEdits = false) {
  hidePanelPreview();
  hotwords = null;
  hotwordsDirty = false;
  personalTable.load({ manualTerms: [], excludedTerms: [] });
  byId('hotwords-form').hidden = true;
  byId('hotwords-dictionaries').hidden = true;
  dictionaryCatalog = null;
  recommendationWords = [];
  recommendationPage = 0;
  byId('dictionary-search').value = '';
  byId('dictionary-report').textContent = '';
  renderRecommendations();
  byId('hotwords-status').textContent = '使用已保存的 Portal 连接，点击“刷新 Portal 热词状态”。';
  config = value.config;
  revision = value.revision;
  configPath = value.path;
  const windows = value.platform === 'win32';
  byId('tab-input').hidden = windows;
  byId('selection-hotkey').textContent = windows ? 'Alt+X' : 'Alt+Z';
  byId('socket-section').hidden = windows;
  byId('keyboard-native-section').hidden = windows;
  byId('linux-extra-keys').hidden = false;
  byId('preview-linux-keys').hidden = false;
  byId('preview-layout-label').textContent = '三行 · 20 词缓冲';
  byId('input-description').textContent = windows
    ? 'Windows 独立语音输入，保留原有键盘输入法。'
    : '统一语音输入，可自动识别或手动选择 IBus、Fcitx4、Fcitx5。';
  byId('platform-description').textContent = windows
    ? 'Windows 独立后台 · 原有输入法保留 · 悬浮预览与定稿输入'
    : '独立语音输入 · Portal v1 · IBus / Fcitx4 / Fcitx5';
  byId('keyboard-policy').textContent = windows
    ? '先结束原输入法候选再开始语音。语音面板显示时，Enter 收尾并提交剩余定稿，Esc 取消尚未提交的内容；普通字符、带修饰键的 Enter/Esc 和空闲时按键保留给原应用。'
    : '已有输入法候选时先结束候选，再开始语音。录音中普通字符与编辑键由语音模式消费；暂停收尾后恢复普通键盘输入。';
  byId('preview-policy').textContent =
    '中文按 ICU 词典分词。20 词限制只影响面板显示，完整预编辑和最终上屏内容不截断。';
  byId('preview-size-text').textContent = '第二行：最近 20 词，左到右更新';
  byId('platform-boundary').textContent = windows
    ? '本界面只管理本应用，不替换原有输入法，也不包含 Portal 服务。'
    : '本界面只管理 OpenASRInput，不安装或重启输入框架，不改动输入法方案。';
  themeStore.load(config);
  for (const [id, data] of Object.entries({
    theme: config.overlay.theme,
    'settings-theme': themeStore.legacy || config.settings.theme,
    'settings-color-mode': config.settings.colorMode,
    'settings-timeout': config.settings.timeoutMinutes,
    position: config.overlay.position,
    transparency: config.overlay.transparency,
    'color-mode': config.overlay.colorMode,
    scale: config.overlay.scale,
    width: config.overlay.width,
    'font-size': config.overlay.fontSize,
    radius: config.overlay.radius,
    'socket-path': config.runtime.socketPath,
    gain: config.audio.gain
  }))
    chooseValue(id, data);
  chooseValue('device', config.audio.deviceId || '', config.audio.deviceId || '系统默认设备');
  modelCards.load(config.textEdit, value.modelCardMetadata, preserveModelEdits ? '' : null);
  portalCards.load(config.portal, value.portalCardMetadata, preserveModelEdits);
  byId('keyboard-inline').checked = config.input.keyboardInlinePreedit;
  byId('voice-presentation').value = config.input.presentation || 'panel';
  byId('input-framework').value = config.input.framework || 'auto';
  byId('config-path').textContent = configPath;
  byId('launch-command').textContent = windows
    ? '从开始菜单启动 OpenASRInput；托盘可打开设置或退出。'
    : `python -m openasrinput daemon --config '${configPath.replaceAll("'", "'\\''")}'`;
  dirty = false;
  byId('dirty-indicator').hidden = true;
  byId('save').disabled = busy;
  preview();
  calibration?.load(config);
}

async function save() {
  if (busy || !config) return;
  if (modelCards.working() || portalCards.working()) return;
  if (hotwordsBusy) return;
  if (hotwordsDirty) {
    notice('请先保存热词设置，或刷新热词以放弃编辑，再保存应用设置。', 'error');
    return;
  }
  saving(true);
  try {
    const value = await api('config', 'PATCH', {
      revision,
      patch: {
        overlay: appearance(),
        settings: {
          theme: byId('settings-theme').value,
          colorMode: byId('settings-color-mode').value,
          timeoutMinutes: byId('settings-timeout').valueAsNumber
        },
        themes: themeStore.draft(),
        audio: { deviceId: byId('device').value || null, gain: Number(byId('gain').value) },
        runtime: { socketPath: byId('socket-path').value.trim() },
        input: {
          presentation: byId('voice-presentation').value,
          keyboardInlinePreedit: byId('keyboard-inline').checked,
          framework: byId('input-framework').value
        }
      }
    });
    populate(value, true);
    updates?.postMessage(value.revision);
    notice(
      '设置已保存。外观按后端能力更新，识别与设备参数在下一轮录音生效；Linux 输入框架更改需执行 openasrinput start。',
      'success'
    );
    await refreshStatus();
  } catch (error) {
    notice(error.message, 'error');
  } finally {
    saving(false);
  }
}

function trackStatus() {
  clearInterval(statusTimer);
  if (document.hidden || settingsSession.expired) return;
  refreshStatus();
  statusTimer = setInterval(refreshStatus, 2000);
}

async function refreshStatus() {
  if (statusPending || settingsSession.expired) return;
  statusPending = true;
  try {
    const started = performance.now();
    const status = await api('status');
    runningFramework = status.running ? status.inputFramework : '';
    keyboardPolicy();
    byId('settings-latency').textContent = `设置服务 · ${Math.round(performance.now() - started)} ms`;
    byId('settings-latency').dataset.tone = '';
    byId('framework-status').textContent =
      `当前后端：${status.running ? status.inputFramework || '原生桥接' : '未运行'}` +
      (status.frameworkRestartRequired ? ' · 配置已更改，请执行 openasrinput start' : '') +
      (status.inputFramework === 'ibus' && !status.nativeContext?.focused
        ? ' · 等待激活 IBus 语音输入源并聚焦输入框'
        : '');
    const panel = status.nativeContext?.panel;
    let panelStatus = status.running
      ? '保存后实时应用，无需重启输入法。'
      : '输入服务未运行；设置将在启动时应用。';
    if (panel) {
      const label =
        sourceText(
          [...byId('position').options].find((option) => option.value === panel.position) ||
            document.createElement('span')
        ) || panel.position;
      panelStatus = `原生面板：${panel.backend} · ${label} · 透明度 ${panel.transparency}%`;
      if (!panel.active) panelStatus += ' · 当前没有显示会话';
      if (panel.backend === 'xwayland-status' && !panel.gnomeLayoutV2)
        panelStatus += ' · GNOME 面板未提供新版布局接口，使用独立 XWayland 面板';
      if (['x11', 'xwayland-status'].includes(panel.backend) && !panel.x11Alpha)
        panelStatus += ' · 当前 X11 合成环境不支持透明通道';
    }
    byId('panel-live-status').textContent =
      panel?.backend === 'ibus'
        ? '自定义面板暂不可用，已回退至 IBus 系统辅助面板。请检查面板组件或桌面扩展。'
        : panelStatus;
    byId('daemon-dot').classList.toggle('running', status.running);
    byId('daemon-state').textContent = status.running
      ? '输入服务 · ' + (names[status.state] || status.state)
      : '输入服务未启动';
    byId('runtime-status').textContent = status.running
      ? `守护进程正在运行 · ${names[status.state] || status.state}${status.pendingConnection ? ' · 连接设置等待下一轮生效' : ''}`
      : '守护进程未启动。保存的设置会在下一次启动时读取。';
    if (status.running && ['connecting', 'listening', 'pausing'].includes(status.state)) {
      const preview = { during_capture: '录音中预览', after_audio_end: '停止后逐步出字',
        after_commit: '停止后逐步出字', none: '停止后识别' };
      byId('runtime-status').textContent += ` · ${preview[status.previewPhase] || '预览时机未知'}`;
      if (status.recordingLimitMs)
        byId('runtime-status').textContent += ` · 录音上限 ${status.recordingLimitMs / 1000} 秒`;
    }
    byId('runtime-error').textContent =
      status.error ||
      (status.overrides?.length ? '命令行覆盖项：' + status.overrides.join('、') : '');
    if (status.audioCalibration)
      byId('runtime-error').textContent += ' · ' + status.audioCalibration;
    const reasons = {
      shortcut: '再次按下快捷键',
      enter: '按下 Enter 收尾',
      'context-lost': '输入焦点或输入上下文失效',
      'target-unavailable': '当前不是可输入目标',
      'recording-limit': '达到录音时限',
      'remote-finished': 'Portal 主动结束会话',
      cancelled: '取消录音',
      error: '连接、设备或协议错误'
    };
    byId('stop-reason').textContent = status.stopReason
      ? '最近停止原因：' + (reasons[status.stopReason] || status.stopReason)
      : '';
    const nativeReasons = {
      'focus-out': '输入框失焦',
      destroyed: '输入框销毁',
      'input-method-switch': '切换输入法',
      'not-editable': '输入框不可编辑'
    };
    if (status.stopReason === 'context-lost' && status.nativeContext?.lastInvalidation)
      byId('stop-reason').textContent +=
        ' · 原生事件：' +
        (nativeReasons[status.nativeContext.lastInvalidation] ||
          status.nativeContext.lastInvalidation);
    byId('runtime-events').textContent = (status.transitions || [])
      .map(
        (item) => `${item.at.toFixed(3)} · ${item.cause} · ${item.state} · 第 ${item.generation} 轮`
      )
      .join('\n');
  } catch (error) {
    if (settingsSession.expired) return;
    byId('settings-latency').textContent = '设置服务不可用';
    byId('settings-latency').dataset.tone = 'error';
    byId('daemon-dot').classList.remove('running');
    byId('daemon-state').textContent = '输入服务状态未知';
    for (const id of ['runtime-status', 'framework-status', 'panel-live-status'])
      byId(id).textContent = '无法读取输入服务状态';
    byId('runtime-error').textContent = error.message;
  } finally {
    statusPending = false;
  }
}

byId('settings-home').onclick = () => {
  if (!settingsSession.expired) showPage('appearance');
};
byId('open-panel').onclick = () => showPage('panel');
byId('show-preview').onclick = showPanelPreview;
byId('page-panel').addEventListener('change', showPanelPreview);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hidePanelPreview();
});
const compactNavigation = window.matchMedia('(max-width: 760px)');
function revealActiveTab() {
  const navigation = byId('settings-nav');
  const active = navigation.querySelector('[aria-selected="true"]');
  if (!active) return;
  const viewport = navigation.getBoundingClientRect();
  const item = active.getBoundingClientRect();
  // Scroll only the navigation viewport, without moving the document or its footer.
  const right = viewport.left + navigation.clientWidth;
  const bottom = viewport.top + navigation.clientHeight;
  if (item.left < viewport.left) navigation.scrollLeft -= viewport.left - item.left;
  else if (item.right > right) navigation.scrollLeft += item.right - right;
  if (item.top < viewport.top) navigation.scrollTop -= viewport.top - item.top;
  else if (item.bottom > bottom) navigation.scrollTop += item.bottom - bottom;
}
function updateNavigation() {
  byId('settings-nav').setAttribute(
    'aria-orientation', compactNavigation.matches ? 'horizontal' : 'vertical'
  );
  revealActiveTab();
}
compactNavigation.addEventListener('change', updateNavigation);
updateNavigation();

const tabs = [...document.querySelectorAll('#settings-nav [role=tab]')];
tabs.forEach((tab) => {
  tab.onclick = () => showPage(tab.dataset.page);
  tab.onkeydown = (event) => {
    const offset = ['ArrowDown', 'ArrowRight'].includes(event.key)
      ? 1
      : ['ArrowUp', 'ArrowLeft'].includes(event.key)
        ? -1
        : 0;
    if (!offset && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const visible = tabs.filter(item => !item.hidden);
    const index = visible.indexOf(tab);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? visible.length - 1
          : (index + offset + visible.length) % visible.length;
    showPage(visible[next].dataset.page);
  };
});
document.querySelectorAll('main input, main select').forEach((field) => {
  if (field.closest('#page-hotwords')) return;
  field.addEventListener('input', () => {
    changed();
    preview();
  });
  field.addEventListener('change', () => {
    changed();
    preview();
  });
});
byId('save').onclick = save;
if (updates) updates.onmessage = async ({ data }) => {
  const before = revision;
  const editing = () => busy || dirty || hotwordsDirty || hotwordsBusy || calibration?.working() ||
    modelCards.isDirty() || modelCards.working() || portalCards.isDirty() || portalCards.working();
  if (!config || data === before || settingsSession.expired) return;
  if (editing()) return notice('设置已在其他窗口修改，请重新载入后保存', 'error');
  try {
    const next = await api('config');
    if (before === revision && !editing()) populate(next);
  } catch (error) {
    notice(error.message, 'error');
  }
};
byId('reload').onclick = async () => {
  if (hotwordsBusy || calibration?.working()) return;
  if (hotwordsDirty) {
    notice('请先保存热词设置，或刷新热词以放弃编辑，再重新载入应用设置。', 'error');
    return;
  }
  try {
    populate(await api('config'));
    notice('已重新载入保存的设置。');
  } catch (error) {
    notice(error.message, 'error');
  }
};
byId('devices-refresh').onclick = async () => {
  const button = byId('devices-refresh'),
    selected = byId('device').value;
  button.disabled = true;
  try {
    const result = await api('audio/devices', 'POST', {});
    byId('device').replaceChildren(new Option('系统默认设备', ''));
    result.devices.forEach((device) => byId('device').add(userOption(device.title, device.id)));
    chooseValue('device', selected);
    byId('devices-status').textContent =
      `已读取 ${result.devices.length} 个设备。设备列表不触发录音。`;
  } catch (error) {
    byId('devices-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
function renderHotwords(value) {
  hotwords = value;
  hotwordsDirty = false;
  const settings = value.settings;
  byId('hotwords-form').hidden = false;
  byId('hotwords-enabled').checked = settings.enabled;
  personalTable.load(settings);
  const selection = value.selection;
  byId('hotwords-status').textContent =
    `Portal 热词${settings.enabled ? '已开启' : '已关闭'} · 版本 ${value.revision} · ${selection ? `${value.profileId} · ${selection.capability.note}` : '尚无默认识别配置，个人表仍可保存。'}`;
  byId('hotwords-selection').textContent = selection
    ? `Portal 当前保存状态：上游选用 ${selection.appliedCount} 个，未选用 ${selection.omitted.length} 个。实际选词受总开关、逐词状态及上游格式和容量限制。`
    : '配置上游后可查看实际选词。';
  byId('hotwords-dictionaries').hidden = !value.dictionarySupport;
  renderRecommendations();
}

function renderRecommendations() {
  const query = wordIdentity(byId('dictionary-search').value);
  const words = recommendationWords.filter((word) => wordIdentity(word.text).includes(query));
  const pages = Math.max(1, Math.ceil(words.length / 50));
  recommendationPage = Math.min(recommendationPage, pages - 1);
  const selected = new Set(personalTable.terms.map((term) => wordIdentity(term.text)));
  byId('dictionary-count').textContent =
    `${words.length} 个推荐词 · 第 ${recommendationPage + 1} / ${pages} 页 · 状态以当前个人表编辑为准`;
  byId('dictionary-recommendations').replaceChildren();
  for (const term of words.slice(recommendationPage * 50, (recommendationPage + 1) * 50)) {
    const row = document.createElement('div');
    row.className = 'profile-card';
    row.dataset.word = term.text;
    const label = document.createElement('span');
    const enabled = selected.has(wordIdentity(term.text));
    label.append(
      userText(term.text),
      ` · 权重 ${term.weight || 4} · ${enabled ? '已在热词表中' : '候选词'}`
    );
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.textContent = enabled ? '已加入' : '加入热词表';
    toggle.disabled = busy || hotwordsBusy || enabled;
    toggle.onclick = () => {
      try {
        personalTable.add(term);
      } catch (error) {
        notice(error.message, 'error');
      }
    };
    row.append(label, toggle);
    byId('dictionary-recommendations').append(row);
  }
  if (!words.length)
    byId('dictionary-recommendations').textContent = recommendationWords.length
      ? '没有匹配的候选词。'
      : '选择公共推荐表，加载后在此查看候选词。';
  byId('dictionary-prev').disabled = busy || hotwordsBusy || recommendationPage === 0;
  byId('dictionary-next').disabled = busy || hotwordsBusy || recommendationPage >= pages - 1;
}
function showRecommendations(result) {
  if (!Array.isArray(result.words))
    throw new Error('此 Portal 尚不支持完整推荐列表，请升级 Portal');
  recommendationWords = result.words;
  recommendationPage = 0;
  byId('dictionary-search').value = '';
  renderRecommendations();
}
byId('dictionary-search').oninput = () => {
  recommendationPage = 0;
  renderRecommendations();
};
byId('dictionary-prev').onclick = () => {
  recommendationPage--;
  renderRecommendations();
};
byId('dictionary-next').onclick = () => {
  recommendationPage++;
  renderRecommendations();
};

async function loadDictionaryCatalog(force = false) {
  if (!hotwords?.dictionarySupport || (dictionaryCatalog && !force)) return;
  const previous = byId('dictionary-source').value;
  dictionaryCatalog = await api('portal/hotwords/catalog');
  byId('dictionary-source').replaceChildren(new Option('选择公共推荐表', ''));
  for (const source of dictionaryCatalog.sources.filter(
    (source) => source.kind === 'portal-public'
  ))
    byId('dictionary-source').add(userOption(source.title, source.id));
  if (dictionaryCatalog.sources.some((source) => source.id === previous))
    byId('dictionary-source').value = previous;
  byId('dictionary-source').onchange();
}

function dictionaryReport(report) {
  return `有效 ${report.wordCount} 词，忽略 ${report.skipped} 行，去重 ${report.duplicates} 行。${report.warnings.join('；')} 样例：${report.sample.map((word) => word.text).join('、')}`;
}

async function loadRecommendations(sourceId) {
  if (!hotwords || hotwordsBusy || busy) return;
  hotwordWorking(true);
  try {
    const result = await api('portal/hotwords/dictionaries', 'POST', {
      sourceId,
      preview: true,
      configRevision: hotwords.configRevision
    });
    showRecommendations(result);
    byId('dictionary-report').replaceChildren(
      userText(result.source.title),
      ` · ${dictionaryReport(result.report)}`
    );
    notice('推荐表已载入候选区，点击“加入热词表”后保存生效。');
  } catch (error) {
    notice(error.message, 'error');
    byId('dictionary-report').textContent = error.message;
  } finally {
    hotwordWorking(false);
  }
}
byId('dictionary-source').onchange = () => {
  const source = dictionaryCatalog?.sources.find(
    (value) => value.id === byId('dictionary-source').value
  );
  byId('dictionary-source-note').textContent = source
    ? `${source.description} · ${source.license}`
    : '';
  byId('dictionary-source-note').translate = false;
};
byId('dictionary-online').onclick = () => {
  const sourceId = byId('dictionary-source').value;
  if (!sourceId) {
    notice('请选择公开词库来源', 'error');
    return;
  }
  loadRecommendations(sourceId);
};

function hotwordWorking(value) {
  hotwordsBusy = value;
  document
    .querySelectorAll('#page-hotwords button, #page-hotwords input, #page-hotwords select')
    .forEach((control) => (control.disabled = value));
  personalTable.working(value);
  renderRecommendations();
}

async function hotwordAction(method = 'GET') {
  if (busy || hotwordsBusy) return;
  hotwordWorking(true);
  try {
    let body;
    if (method !== 'GET') {
      if (!hotwords) throw new Error('请先查询热词');
      body = { configRevision: hotwords.configRevision };
      if (method === 'PATCH') {
        body.revision = hotwords.revision;
        body.settings = {
          enabled: byId('hotwords-enabled').checked,
          ...personalTable.patch()
        };
      }
    }
    const value = await api('portal/hotwords', method, body);
    if (method === 'GET') {
      recommendationWords = [];
      recommendationPage = 0;
      byId('dictionary-search').value = '';
      byId('dictionary-report').textContent = '';
    }
    renderHotwords(value);
    await loadDictionaryCatalog(method === 'GET');
    notice(method === 'PATCH' ? '热词设置已保存，下一轮录音生效。' : '个人热词已刷新。', 'success');
  } catch (error) {
    byId('hotwords-status').textContent = error.message;
    notice(error.message, 'error');
  } finally {
    hotwordWorking(false);
  }
}
function hotwordsChanged(message = '热词已编辑，点击“保存热词设置”生效。') {
  hotwordsDirty = true;
  renderRecommendations();
  byId('hotwords-selection').textContent =
    '有未保存的修改；保存后更新 Portal 状态，下一轮录音生效。';
  notice(message);
}
byId('hotwords-enabled').onchange = () => hotwordsChanged();
byId('hotwords-refresh').onclick = () => hotwordAction();
byId('hotwords-form').onsubmit = (event) => {
  event.preventDefault();
  hotwordAction('PATCH');
};
window.addEventListener('resize', preview);
window.addEventListener('beforeunload', (event) => {
  if (settingsSession.expired) return;
  if (
    dirty ||
    hotwordsDirty ||
    modelCards.isDirty() ||
    portalCards.isDirty() ||
    calibration?.working()
  ) {
    event.preventDefault();
    event.returnValue = '';
  }
});
for (let index = 0; index < 48; index++) {
  const bar = document.createElement('span');
  bar.style.height = 3 + 21 * Math.sin((Math.PI * index) / 47) ** 3 + 'px';
  byId('preview-wave').append(bar);
}

try {
  await settingsSession.start();
  const [value, themeData] = await Promise.all([api('config'), api('themes')]);
  themeStore = new ThemeStore(themeData.themes, changed, preview);
  populate(value);
  calibration = new AudioCalibration(api, {
    ready: () => {
      if (
        busy ||
        dirty ||
        hotwordsDirty ||
        modelCards.isDirty() ||
        portalCards.isDirty() ||
        hotwordsBusy ||
        modelCards.working() ||
        portalCards.working()
      ) {
        notice('请先保存或放弃其他设置修改，再运行校准。', 'error');
        return false;
      }
      return true;
    },
    revision: () => revision,
    saved: (value) => {
      populate(value, true);
      updates?.postMessage(value.revision);
    },
    notice,
    lock: (value) => {
      if (busy !== value) saving(value);
    }
  });
  calibration.load(config);
  notice('设置已载入。');
  document.addEventListener('visibilitychange', trackStatus);
  trackStatus();
} catch (error) {
  notice(error.message, 'error');
}
