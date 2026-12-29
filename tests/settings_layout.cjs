// Browser layout acceptance only: real settings service, no native input or microphone.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { language } = require('./language_ui.cjs');

async function verifyLayout(window) {
  const output = fs.mkdtempSync(path.join(__dirname, '../test-results/settings-layout-'));
  const js = (code) => window.evaluate(code);
  const paint = () => js('document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))');
  const report = {
    scope: 'Linux Xvfb / Chromium; disposable settings service; synthetic upstreams; no native or package acceptance',
    captures: [],
    layouts: []
  };
  for (const locale of ['zh-CN', 'en']) {
    await language(window, locale);
    for (const mode of ['light', 'dark']) {
      for (const viewport of [
        { name: 'desktop', width: 1280, height: 900, zoom: 1 },
        { name: 'narrow', width: 360, height: 800, zoom: 1 },
        { name: 'zoom150', width: 1280, height: 1000, zoom: 1.5 },
        { name: 'short150', width: 1280, height: 720, zoom: 1.5 }
      ]) {
        await window.resize(viewport.width, viewport.height);
        await window.resize(undefined, undefined, viewport.zoom);
        // Chromium applies resize/zoom asynchronously; assert the actual CSS viewport.
        for (let attempt = 0; attempt < 100; attempt++) {
          const width = await js('innerWidth');
          if (Math.abs(width - viewport.width / viewport.zoom) <= 1) break;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.ok(Math.abs(await js('innerWidth') - viewport.width / viewport.zoom) <= 1,
          `${locale}-${mode}-${viewport.name}: requested zoom applied`);
        await js(`for (const [id, value] of [['settings-theme', 'material'], ['settings-color-mode', '${mode}']]) {
          const input = document.getElementById(id);
          input.value = value;
          input.dispatchEvent(new Event('input', {bubbles:true}));
        }`);
        for (const page of await js(`Array.from(document.querySelectorAll('#settings-nav [role=tab]:not([hidden])'), t=>t.dataset.page)`)) {
          await js(`document.getElementById('tab-${page}').click()`);
          await paint();
          const layout = await js(`(() => {
            const main = document.getElementById('settings-body');
            const footer = document.querySelector('footer').getBoundingClientRect();
            const nav = document.getElementById('settings-nav');
            const tab = document.querySelector('#settings-nav [aria-selected=true]').getBoundingClientRect();
            const bounds = nav.getBoundingClientRect();
            const version = document.querySelector('.version').getBoundingClientRect();
            const sidebar = document.querySelector('.settings-sidebar').getBoundingClientRect();
            return {
              viewport: [innerWidth, innerHeight], pageWidth: document.documentElement.scrollWidth,
              contentWidth: main.clientWidth, contentScrollWidth: main.scrollWidth,
              footerBottom: footer.bottom, footerTop: footer.top,
              versionVisible: version.width > 0 && version.top >= sidebar.top &&
                version.bottom <= Math.min(innerHeight, sidebar.bottom),
              versionBounds: [version.top, version.bottom, sidebar.bottom],
              selectedTabVisible: tab.left >= bounds.left - 1 &&
                tab.right <= bounds.left + nav.clientWidth + 1 &&
                tab.top >= bounds.top - 1 &&
                tab.bottom <= bounds.top + nav.clientHeight + 1,
              selectedTabBounds: [tab.left, tab.top, tab.right, tab.bottom],
              navigationViewport: [bounds.left, bounds.top, nav.clientWidth, nav.clientHeight],
              orientation: nav.getAttribute('aria-orientation'),
              expectedOrientation: matchMedia('(max-width: 760px)').matches ? 'horizontal' : 'vertical'
            };
          })()`);
          const name = `${locale}-${mode}-${viewport.name}-${page}`;
          report.layouts.push({ name, ...layout });
          fs.writeFileSync(path.join(output, 'layout.json'), JSON.stringify(report, null, 2));
          assert.ok(layout.pageWidth <= layout.viewport[0] + 1, name + ': page overflow');
          assert.ok(layout.contentScrollWidth <= layout.contentWidth + 1, name + ': content overflow');
          assert.ok(layout.footerBottom <= layout.viewport[1] + 1 && layout.footerTop >= 0, name + ': footer reachable');
          assert.ok(layout.versionVisible, name + ': version visible ' + JSON.stringify(layout.versionBounds));
          assert.ok(layout.selectedTabVisible, name + ': active navigation visible');
          assert.equal(layout.orientation, layout.expectedOrientation, name + ': navigation accessibility');
          const controls = await js(`(() => {
            return ['settings-home', 'reload', 'save'].map(id => {
              const element = document.getElementById(id);
              element.focus({preventScroll: true});
              const rect = element.getBoundingClientRect();
              const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
              return { id, reachable: !element.disabled && document.activeElement === element &&
                rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.top >= 0 &&
                rect.right <= innerWidth && rect.bottom <= innerHeight &&
                (hit === element || element.contains(hit)) };
            });
          })()`);
          for (const control of controls)
            assert.ok(control.reachable, name + ': control reachable: ' + control.id);
          report.layouts.at(-1).controls = controls;
          if (['appearance', 'portal', 'input', 'panel', 'shortcuts'].includes(page)) {
            const image = await window.screenshot();
            const file = name + '.png';
            fs.writeFileSync(path.join(output, file), image);
            report.captures.push({ file, sha256: crypto.createHash('sha256').update(image).digest('hex') });
          }
        }
      }
    }
  }
  // All existing theme choices still produce distinct readable light/dark surfaces.
  for (const theme of ['github', 'material', 'nord', 'evergreen']) {
    const surfaces = [];
    for (const mode of ['light', 'dark']) {
      await js(`for (const [id, value] of [['settings-theme', '${theme}'], ['settings-color-mode', '${mode}']]) {
        const input = document.getElementById(id);
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles:true}));
      }`);
      surfaces.push(await js('getComputedStyle(document.documentElement).getPropertyValue("--background")'));
    }
    assert.notEqual(surfaces[0], surfaces[1], theme + ': light/dark surfaces');
  }
  fs.writeFileSync(path.join(output, 'layout.json'), JSON.stringify(report, null, 2));
  console.log(`PASS layout: ${report.layouts.length} bilingual/theme/viewport/page checks, ${report.captures.length} captures: ${output}`);
}

module.exports = { verifyLayout };
