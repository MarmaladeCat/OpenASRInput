// A launcher credential creates a bounded page session; reloads never renew it.
const storageKey = 'openasrinput-settings-token';

async function signIn(access) {
  const info = await access.info;
  if (!info) throw Error('Invalid settings link');
  const get = id => document.getElementById(id);
  const dialog = get('settings-login');
  const form = dialog.querySelector('form');
  const password = get('settings-password');
  const setup = !info.initialized;
  const text = (zh, en) => document.documentElement.lang.startsWith('zh') ? zh : en;
  get('sign-in-label').textContent = text('设置密码', 'Settings password');
  get('confirm-label').textContent = text('确认密码', 'Confirm password');
  get('confirm-row').hidden = !setup;
  const remember = get('remember-password');
  get('remember-row').hidden = !info.local;
  get('remember-label').textContent = text('在本机记住密码（30 天）', 'Remember password on this computer for 30 days');
  remember.checked = info.remembered;
  password.autocomplete = setup ? 'new-password' : 'current-password';
  get('sign-in-hint').textContent = setup
    ? text('首次使用，请设置 12–1024 个字符的密码。', 'Set a password of 12–1024 characters.')
    : info.remembered ? text('已记住本机登录。', 'Sign-in remembered on this computer.')
      : text('输入密码以管理此输入法。', 'Enter your password to manage Input.');
  password.placeholder = info.remembered ? text('留空即可登录', 'Leave empty to sign in') : '';
  password.required = !info.remembered;
  get('settings-confirm').required = setup;
  get('sign-in').textContent = setup ? text('创建密码并登录', 'Create password and sign in') : text('登录', 'Sign in');
  get('cancel-settings').textContent = text('退出设置', 'Exit settings');
  get('cancel-settings').onclick = access.exit;
  dialog.oncancel = event => event.preventDefault();
  dialog.showModal();
  return new Promise(resolve => {
    form.onsubmit = async event => {
      event.preventDefault();
      get('sign-in').disabled = true;
      try {
        const response = await fetch('/_settings/login', {
          method: 'POST', headers: { ...access.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ setup, password: password.value, confirmPassword: get('settings-confirm').value,
            remember: info.local && remember.checked, remembered: info.remembered && !password.value })
        });
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        form.reset();
        dialog.close();
        resolve(body.token);
      } catch (error) {
        form.querySelector('[role=alert]').textContent = error.message;
      } finally { get('sign-in').disabled = false; }
    };
  });
}

export class SettingsSession {
  constructor(onExpire) {
    this.onExpire = onExpire;
    this.expired = false;
    this.expiresAt = null;
    this.abort = new AbortController();
    this.check = () => {
      if (this.expiresAt !== null && Date.now() >= this.expiresAt) this.expire();
      return !this.expired;
    };
  }

  async start() {
    const launchToken = new URLSearchParams(location.hash.slice(1)).get('token');
    this.token = launchToken || sessionStorage.getItem(storageKey);
    if (window.settingsAccess && !this.token) this.token = await signIn(window.settingsAccess);
    history.replaceState(null, '', location.pathname);
    if (!this.token) {
      this.expire();
      throw new Error('设置会话已失效，请重新打开设置');
    }
    const value = await this.request('settings/session', launchToken ? 'POST' : 'GET');
    if (value.token) this.token = value.token;
    if (!this.check()) return;
    sessionStorage.setItem(storageKey, this.token);
    this.timer = setInterval(this.check, 1000);
    window.addEventListener('pageshow', this.check);
    window.addEventListener('focus', this.check);
    document.addEventListener('visibilitychange', this.check);
  }

  update(session) {
    this.expiresAt = session.expiresAt;
    document.getElementById('settings-session-deadline').textContent =
      this.expiresAt === null ? '不限时' : new Date(this.expiresAt).toLocaleString();
    this.check();
  }

  expire() {
    if (this.expired) return;
    this.expired = true;
    this.token = null;
    sessionStorage.removeItem(storageKey);
    clearInterval(this.timer);
    this.abort.abort();
    window.removeEventListener('pageshow', this.check);
    window.removeEventListener('focus', this.check);
    document.removeEventListener('visibilitychange', this.check);
    this.onExpire();
  }

  async request(path, method = 'GET', body) {
    if (!this.check()) throw new Error('设置会话已失效，请重新打开设置');
    // One lifetime signal also aborts outstanding requests when the page expires.
    const controller = new AbortController();
    const cancel = () => controller.abort();
    this.abort.signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, path.startsWith('text-model/') ? 70000 : 35000);
    try {
      const response = await fetch('/api/' + path, {
        method,
        headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: controller.signal,
        redirect: 'error'
      });
      const value = await response.json();
      if (response.status === 401) this.expire();
      if (!response.ok) throw new Error(value.error || `设置请求失败（${response.status}）`);
      if (this.expired) throw new Error('设置会话已失效，请重新打开设置');
      if (value.settingsSession) this.update(value.settingsSession);
      return value;
    } finally {
      clearTimeout(timer);
      this.abort.signal.removeEventListener('abort', cancel);
    }
  }
}
