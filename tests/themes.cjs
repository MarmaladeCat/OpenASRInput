const assert = require('node:assert/strict');

module.exports = async page => {
  const dialog = page.locator('dialog.theme-store');
  const open = page.locator('[data-theme-store]');
  const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'));
  const original = await accent();
  await open.click();
  await dialog.getByRole('button', { name: /^(Preview|预览)$/ }).first().click();
  assert.notEqual(await accent(), original);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.documentElement.style.getPropertyValue('--accent'));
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
  await install(theme);
  await dialog.getByText('Cocoa', { exact: true }).waitFor();
  const mode = await page.locator('html').getAttribute('data-mode');
  assert.equal(await accent(), theme[mode || 'light'].accent);
  const remove = () => dialog.getByRole('button', { name: /^(Remove|移除)$/ }).first().click();
  await remove();
  assert.equal(await accent(), original);
  await dialog.getByRole('button', { name: /^(Install|安装)$/ }).first().click();
  assert.notEqual(await accent(), original);
  await remove();
  await dialog.getByRole('button', { name: /^(Close|关闭)$/ }).click();
};
