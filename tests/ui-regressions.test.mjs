import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('shared accent color is defined exactly once without a circular reference', () => {
  const css = read('src/styles.css');
  const definitions = [...css.matchAll(/--lp-accent\s*:\s*([^;}]+)/g)];
  assert.equal(definitions.length, 1, 'There must be exactly one accent declaration');
  assert.equal(definitions[0][1].trim().toLowerCase(), '#87cefa');
  const selfReferences = [...css.matchAll(/(--lp-[\w-]+)\s*:\s*var\(\s*(--lp-[\w-]+)\s*\)/g)];
  assert.deepEqual(selfReferences.filter(match => match[1] === match[2]), []);
});

test('critical layout declarations are present after CSS cleanup', () => {
  const css = read('src/styles.css');
  assert.match(css, /\.app-shell\s*\{[^}]*display:grid;[^}]*grid-template-columns:/);
  assert.match(css, /\.nav-rail\s*\{[^}]*grid-row:1\s*\/\s*3;/);
  assert.match(css, /\.topbar\s*\{[^}]*grid-column:2;/);
  assert.match(css, /\.message\s*\{[^}]*padding:/);
  assert.match(css, /\.panel-toggle\s*\{[^}]*background:/);
});

test('OUTRO editor uses actual line breaks for both splitting and joining', () => {
  const source = read('src/pages/Scenes.tsx');
  assert.ok(source.includes("value.split('\\n')"), 'Split must use a real line break');
  assert.equal(source.split("value.join('\\n')").length - 1, 2, 'Both joins must use real line breaks');
  assert.ok(!source.includes(String.raw`value.join('\\n')`), 'Literal backslash-n in joins is invalid');
  const examples = ['První', 'Druhá', 'Třetí'];
  assert.deepEqual(examples.join('\n').split('\n'), examples);
});

test('TICKER keeps a snapshot of the active batch independent of its library', () => {
  const source = read('src/features/DirectingPanels.tsx');
  assert.match(source, /const \[tickerBatchItems,setTickerBatchItems\]=useState<TickerItem\[\]>\(\[\]\)/);
  assert.match(source, /setTickerBatchItems\(enabled\.map\(item=>\(\{\.\.\.item\}\)\)\)/);
  assert.match(source, /const index=tickerBatchItems\.findIndex/);
  assert.ok(!source.includes('const index=enabled.findIndex(t=>t.id===tickerCurrent)'));
});

test('new mock event, TICKER and EDITORIAL IDs cannot collide within a millisecond', () => {
  const source = read('src/features/DirectingPanels.tsx');
  for (const prefix of ['tick-', 'edit-', 'evt-']) {
    assert.ok(source.includes("'" + prefix + "'+crypto.randomUUID()"), prefix + ' must use a UUID');
    assert.ok(!source.includes("'" + prefix + "'+Date.now()"));
  }
});

test('secondary admin pages use existing shared design tokens', () => {
  const palette = read('src/styles.css');
  const pages = read('src/pages/pages.css');
  const definitions = new Set([...palette.matchAll(/(--lp-[\w-]+)\s*:/g)].map(match => match[1]));
  for (const token of ['--lp-accent','--lp-accent-hover','--lp-selection-bg','--lp-danger-hover',
                       '--lp-space-2','--lp-space-3']) {
    assert.ok(definitions.has(token), token + ' must be declared in shared styles');
    assert.ok(pages.includes('var(' + token + ')'), token + ' must be consumed on subpages');
  }
  const references = [...pages.matchAll(/var\((--lp-[\w-]+)/g)].map(match => match[1]);
  for (const token of references) assert.ok(definitions.has(token), token + ' has no definition');
});

test('secondary page focus and active tabs retain the Metrobus accent', () => {
  const pages = read('src/pages/pages.css');
  assert.match(pages, /\.lp-settings-menu button\.is-selected\{box-shadow:inset 2px 0 var\(--lp-accent\)\}/);
  assert.match(pages, /\.lp-segment button\.is-selected\{box-shadow:inset 0 -2px var\(--lp-accent\)\}/);
  assert.match(pages, /\.lp-disclosure summary:focus-visible/);
});

test('live and secondary pages use the same outer inset at desktop and mobile sizes', () => {
  const main = read('src/styles.css');
  const pages = read('src/pages/pages.css');
  assert.match(main, /--lp-page-inset:\s*var\(--lp-space-3\)/);
  assert.match(main, /@media \(max-width:760px\)\{:root\{--lp-page-inset:var\(--lp-space-2\)\}/);
  assert.match(main, /\.live-view\{[^}]*padding:var\(--lp-page-inset\)/);
  assert.match(pages, /\.lp-page\{[^}]*padding:var\(--lp-page-inset\) var\(--lp-page-inset\) 72px/);
  assert.ok(!pages.includes('padding:16px 18px 72px'));
  assert.ok(!pages.includes('padding:10px 10px 72px'));
});

test('settings and diagnostics reuse shared components without changing content labels', () => {
  const ui = read('src/components/Ui.tsx');
  const settings = read('src/pages/Settings.tsx');
  const diagnostics = read('src/pages/Diagnostics.tsx');
  assert.ok(ui.includes('export function InfoRow('));
  assert.ok(ui.includes('export function MetricCard('));
  assert.equal((settings.match(/<InfoRow /g) || []).length, 6);
  assert.match(settings,/section==='youtube'&&production/);
  assert.match(settings,/section==='youtube'&&!production/);
  assert.equal((diagnostics.match(/<MetricCard /g) || []).length, 6);
  for (const label of ['Testovací operátor', 'Metrobus', 'YouTube kanál Metrobus', 'Responzivní režie', 'Bezpečné ovládání']) {
    assert.ok(settings.includes('title="' + label + '"'));
  }
});

test('archive metadata stays grouped without clipping full comment content', () => {
  const archive = read('src/pages/Archive.tsx');
  const css = read('src/pages/pages.css');
  assert.ok(archive.includes('className="lp-archive-meta"'));
  assert.ok(archive.includes('<p>{row.content}</p>'));
  assert.match(css, /\.lp-archive-entry\{[^}]*flex-direction:column/);
  assert.match(css, /\.lp-archive-meta\{[^}]*flex-wrap:wrap/);
});

test('settings label both layout modes and identify demo-only spacing toggle', () => {
  const settings = read('src/pages/Settings.tsx');
  assert.ok(settings.includes('2 sloupce 60/40 · 3 sloupce 25/35/40'));
  assert.ok(settings.includes('zatím nemění skutečné rozestupy'));
  assert.ok(settings.includes('ukládá se místně v prohlížeči'));
});

test('initial HTML never flashes an outdated duplicate administration UI', () => {
  const html = read('index.html');
  assert.match(html, /<div id="root"><\/div>/);
  assert.match(html, /<script type="module" src="\/src\/main\.tsx"><\/script>/);
  assert.ok(!html.includes('fallback-app'));
  assert.ok(!html.includes('fallback-rail'));
  assert.ok(!html.includes('fallback-panelhead'));
  assert.match(html, /background:#0b0b0b/);
});
