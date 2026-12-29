const browser = require('./browser.cjs');
const fs = require('node:fs'),
  path = require('node:path'),
  http = require('node:http'),
  assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(root, 'test-results', 'portal-cards-ui-'));
let server, python, win;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const js = (code) => win.evaluate(code);
async function wait(code) {
  for (let n = 0; n < 250; n++) {
    if (await js(code)) return;
    await sleep(30);
  }
  throw new Error(
    'UI timeout: ' +
      code +
      '\n' +
      (await js('document.querySelector("#portal-card-list")?.textContent'))
  );
}
async function input(selector, fields) {
  await js(
    `(()=>{const form=document.querySelector(${JSON.stringify(selector)});for(const [name,value] of Object.entries(${JSON.stringify(fields)})){const f=form.elements.namedItem(name);f.value=value;f.dispatchEvent(new Event('input',{bubbles:true}));}})()`
  );
}
async function click(selector) {
  await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
}
async function run() {
  server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (!['Bearer key-a', 'Bearer key-b'].includes(request.headers.authorization)) {
      response.statusCode = 401;
      response.end(JSON.stringify({ error: { code: 'AUTH_FAILED', message: '此 Key 已撤销' } }));
      return;
    }
    setTimeout(
      () =>
        response.end(
          JSON.stringify(
            request.url === '/v1/capabilities'
              ? {
                  protocolVersion: 1,
                  maxRecordingMs: 300000,
                  audio: { encoding: 'pcm_s16le', sampleRate: 16000, channels: 1 }
                }
              : {
                  defaultProfileId: 'local',
                  profiles: [{ id: 'local', title: '测试上游', provider: 'openlocalasr' }]
                }
          )
        ),
      20
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const config = path.join(temp, 'input.json');
  const packageRoot = process.env.OPENASRINPUT_TEST_PACKAGE_ROOT;
  python = spawn(
    packageRoot
      ? path.join(packageRoot, 'usr/bin/openasrinput')
      : process.env.OPENASRINPUT_TEST_PYTHON || 'python3',
    [
      ...(packageRoot ? ['settings-server'] : ['-B', '-m', 'openasrinput', 'settings']),
      '--no-open',
      '--port',
      '0',
      '--config',
      config
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        PYTHONPATH: packageRoot ? '' : path.join(root, 'src'),
        ...(packageRoot
          ? { OPENASRINPUT_APP_ROOT: path.join(packageRoot, 'usr/lib/openasrinput') }
          : {}),
        PYTHONDONTWRITEBYTECODE: '1'
      }
    }
  );
  python.stderr.pipe(process.stderr);
  const ready = await new Promise((resolve, reject) => {
    let out = '';
    python.stdout.on('data', (data) => {
      out += data;
      if (out.includes('\n')) resolve(JSON.parse(out.split('\n')[0]));
    });
    python.on('exit', (code) => reject(new Error('Settings exited ' + code)));
  });
  win = await browser.page(1100, 900);
  await win.goto(ready.settingsUrl);
  await require('./browser.cjs').signIn(win);
  await require('./language_ui.cjs').language(win, 'zh-CN');
  await wait('!!document.querySelector("#portal-card-new form")');
  await js(
    "document.getElementById('width').value='720'; document.getElementById('width').dispatchEvent(new Event('input',{bubbles:true}));"
  );
  await click('#save');
  await wait('document.getElementById("feedback").textContent.includes("设置已保存")');
  assert.equal(
    JSON.parse(fs.readFileSync(config)).portal.cards.length,
    0,
    'Appearance-only save must not create an empty legacy Portal card'
  );
  await click('#tab-portal');
  await input('#portal-card-new form', { name: '删除', url: origin, apiKey: 'key-a' });
  await click('#portal-card-new [data-action=test]');
  await wait(
    'document.querySelector("#portal-card-new [data-role=result]").textContent.includes("连接通过")'
  );
  await click('#portal-card-new [data-action=save]');
  await wait('document.querySelectorAll("#portal-card-list form").length===1');
  assert.equal(await js('document.querySelector("#portal-card-new input[name=apiKey]").value'), '');
  await input('#portal-card-new form', { name: '备用网关 B', url: origin, apiKey: 'key-b' });
  await click('#portal-card-new [data-action=test]');
  await wait(
    'document.querySelector("#portal-card-new [data-role=result]").textContent.includes("连接通过")'
  );
  await click('#portal-card-new [data-action=save]');
  await wait('document.querySelectorAll("#portal-card-list form").length===2');
  await click('#portal-card-list form:nth-child(2) [data-action=use]');
  await wait(
    'document.querySelector("#portal-card-list form:nth-child(2)").classList.contains("selected")'
  );
  const saved = JSON.parse(fs.readFileSync(config));
  assert.equal(saved.portal.apiKey, 'key-b');
  assert.equal(saved.portal.cards[0].apiKey, 'key-a');
  await input('#portal-card-list form:nth-child(1)', { apiKey: 'wrong-key' });
  await click('#portal-card-list form:nth-child(1) [data-action=test]');
  await wait(
    'document.querySelector("#portal-card-list form [data-role=result]").textContent.includes("连接失败")'
  );
  assert.equal(JSON.parse(fs.readFileSync(config)).portal.apiKey, 'key-b');
  await require('./language_ui.cjs').language(win, 'en');
  assert.equal(
    await js('document.querySelector("#portal-card-list form [data-role=title]").textContent'),
    '删除',
    'User card names are not interface messages'
  );
  assert.equal(
    await js('document.querySelector("#portal-card-list form input[name=apiKey]").value'),
    'wrong-key',
    'Language switch retains the unsaved key'
  );
  assert.match(
    await js('document.querySelector("#portal-card-list form [data-role=result]").textContent'),
    /This key has been revoked/
  );
  await require('./language_ui.cjs').language(win, 'zh-CN');
  await win.reload();
  await wait('document.querySelectorAll("#portal-card-list form").length===2');
  await click('#tab-portal');
  await click('#portal-card-list form:first-child [data-action=test]');
  await wait(
    'document.querySelector("#portal-card-list form [data-role=result]").textContent.includes("连接通过")'
  );
  assert.match(
    await js('document.querySelector("#portal-card-list form [data-role=result]").textContent'),
    /\d+ ms/
  );
  await js('void(window.confirm=()=>true)');
  await click('#portal-card-list form:nth-child(2) [data-action=delete]');
  await wait('document.querySelectorAll("#portal-card-list form").length===1');
  assert.equal(JSON.parse(fs.readFileSync(config)).portal.activePortalCardId, '');
  await click('#portal-card-list form [data-action=use]');
  await wait('document.querySelector("#portal-card-list form").classList.contains("selected")');
  const savedCard = '#portal-card-list form';
  assert.equal(await win.locator('.portal-card.selected').count(), 1);
  assert.equal(await win.getAttribute(`${savedCard} [data-role=admin]`, 'href'), origin + '/admin');
  fs.writeFileSync(
    path.join(root, 'test-results', 'portal-cards.png'),
    await win.screenshot()
  );
  await input(savedCard, { profileId: 'test', apiKey: 'draft', url: 'https://new.example' });
  assert.equal(await win.inputValue(`${savedCard} [name=profileId]`), '');
  assert.equal(await win.inputValue(`${savedCard} [name=apiKey]`), '');
  assert.ok(await win.locator(`${savedCard} [name=apiKey]`).evaluate(field => field.required));
  await click('#save');
  await wait('document.getElementById("feedback").textContent.includes("设置已保存")');
  assert.equal(await win.inputValue(`${savedCard} [name=url]`), 'https://new.example');
  assert.equal(JSON.parse(fs.readFileSync(config)).portal.url, origin);
  // A stale tab cannot overwrite installed palettes or the other tab's draft.
  await click('#reload');
  await wait('document.querySelector("#portal-card-list [name=url]").value === ' + JSON.stringify(origin));
  await click('#tab-appearance');
  const other = await win.context().newPage();
  await other.goto(ready.settingsUrl);
  await browser.signIn(other);
  await other.waitForSelector('#settings-theme option[value=evergreen]', {state: 'attached'});
  const palette = { bg: '#fafafa', subtle: '#eeffee', line: '#cccccc', text: '#222222',
    muted: '#444444', accent: '#335544', active: '#eeeeee' };
  const custom = { version: 1, name: 'Two tabs', light: palette, dark: { ...palette, accent: '#abcdef' } };
  await win.click('[data-theme-store]');
  await win.locator('.theme-store input[type=file]').setInputFiles({
    name: 'two.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(custom))
  });
  await win.getByText('Two tabs', { exact: true }).filter({visible:true}).first().waitFor();
  await win.keyboard.press('Escape');
  await win.click('#tab-panel');
  await win.selectOption('#theme', 'settings');
  await win.selectOption('#color-mode', 'dark');
  await win.click('#save');
  await other.waitForFunction(() => document.querySelector('#settings-theme').value.startsWith('custom-'));
  assert.equal(await other.locator('#voice-preview').evaluate(el => el.style.getPropertyValue('--accent')), '#abcdef');
  await win.click('#tab-appearance');
  await other.selectOption('#settings-theme', 'evergreen');
  await win.selectOption('#settings-theme', 'material');
  await win.click('#save');
  await wait('document.getElementById("dirty-indicator").hidden');
  await other.click('#save');
  await other.waitForFunction(() => !document.querySelector('#save').disabled);
  assert.equal(await other.inputValue('#settings-theme'), 'evergreen');
  const result = JSON.parse(fs.readFileSync(config));
  assert.equal(result.settings.theme, 'material');
  assert.deepEqual(Object.values(result.themes.custom), [custom]);
  await other.close();
  console.log(
    'PASS Portal cards: multiple connections, independent keys, per-card status/latency, active selection, failure isolation, reload and deletion'
  );
}
run()
  .then(() => finish(0))
  .catch((error) => {
    console.error(error);
    finish(1);
  });
async function finish(code) {
  if (python && python.exitCode === null && python.signalCode === null) {
    const exited = once(python, 'exit');
    if (process.platform === 'win32')
      spawnSync('taskkill', ['/PID', String(python.pid), '/T', '/F']);
    else python.kill('SIGINT');
    await Promise.race([exited, sleep(3000)]);
    if (python.exitCode === null && python.signalCode === null) {
      python.kill('SIGKILL');
      await exited;
    }
  }
  if (server) server.close();
  return browser.finish(code);
}
