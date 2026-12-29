const assert = require('node:assert/strict');

module.exports = async page => {
  const dialog = page.locator('dialog.theme-store');
  const open = page.locator('[data-theme-store]');
  const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'));
  const original = await accent();
  await open.click();
  assert.equal(await dialog.locator('strong').count(), 2);
  assert.equal(await dialog.locator('a, input[type=url]').count(), 0);
  await dialog.getByRole('button', { name: /^(Preview|预览)$/ }).first().click();
  assert.notEqual(await accent(), original);
  await page.keyboard.press('Escape');
  await page.waitForFunction(value => document.documentElement.style.getPropertyValue('--accent') === value, original);
  await open.click();
  const install = theme => dialog.locator('input[type=file]').setInputFiles({
    name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(theme))
  });
  const light = { bg: '#ffffff', subtle: '#eeeeee', line: '#dddddd', text: '#222222',
    muted: '#555555', accent: '#635044', active: '#e8e0da' };
  const theme = { version: 1, name: 'Cocoa', light, dark: { ...light, accent: '#d4af97' } };
  await install({ ...theme, light: { ...light, bg: 'url(https://example.invalid)' } });
  await dialog.getByRole('status').filter({ hasText: '16 KiB' }).waitFor();
  assert.equal(await accent(), original);
  await install({ ...theme, name: 'Material' });
  await dialog.getByRole('status').filter({ hasText: /名称已使用|Name in use/ }).waitFor();
  await install(theme);
  await dialog.getByText('Cocoa', { exact: true }).waitFor();
  const mode = await page.locator('html').getAttribute('data-mode');
  assert.equal(await accent(), theme[mode || 'light'].accent);
  const remove = () => dialog.getByRole('button', { name: /^(Delete|删除)$/ }).first().click();
  await remove();
  assert.equal(await accent(), original);
  await dialog.getByRole('button', { name: /^(Use|使用)$/ }).first().click();
  assert.notEqual(await accent(), original);
  await dialog.getByRole('button', { name: /^(Close|关闭)$/ }).click();
  await page.click('#tab-panel');
  await page.selectOption('#theme', 'settings');
  assert.equal(await page.locator('#voice-preview').evaluate(el => el.style.getPropertyValue('--accent')), await accent());
  await page.click('#reload');
  await page.waitForFunction(value => document.documentElement.style.getPropertyValue('--accent') === value, original);
  await page.click('#tab-appearance');
};

module.exports.importPalettes = async page => {
  const dialog = page.locator('dialog.theme-store');
  await page.click('[data-theme-store]');
  const palette = values => Object.fromEntries(['bg','subtle','line','text','muted','accent','active']
    .map((name, i) => [name, '#' + values.split(' ')[i]]));
  for (const [name, light, dark] of [
    ['GitHub', 'ffffff f6f8fa d0d7de 1f2328 656d76 0969da ddf4ff', '0d1117 161b22 30363d e6edf3 8b949e 58a6ff 172d45'],
    ['Nord · 冰川蓝', 'eceff4 e5e9f0 c2cbd9 2e3440 596579 405f87 d8e4ef', '2e3440 3b4252 4c566a eceff4 b9c6da 91cedf 434c5e']
  ]) {
    const theme = { version: 1, name, light: palette(light), dark: palette(dark) };
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'download.json.openasr_theme', mimeType: 'application/octet-stream', buffer: Buffer.from(JSON.stringify(theme))
    });
    await dialog.getByText(name, { exact: true }).waitFor();
  }
  await page.keyboard.press('Escape');
};
