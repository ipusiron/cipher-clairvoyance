import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { polybiusDigits } from '../js/analysis.js';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const js = (f) => fs.readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');

function uiContext() {
  const requests = [];
  const nodes = {};
  const button = {};
  const status = {};
  const get = id => nodes[id] ??= {
    classList: { toggle() {} },
    querySelectorAll: sel => sel === '.copy-btn' ? [button] : sel === '.copy-status' ? [status] : []
  };
  const context = {
    document: { getElementById: get }, window: { isSecureContext: true },
    navigator: { clipboard: { writeText: () => new Promise((resolve, reject) => requests.push({ resolve, reject })) } },
    t: (key, params) => params?.pairs ?? key, polybiusDigits
  };
  vm.runInNewContext(js('ui.js').replace(/^import .*;$/gm, '').replace(/^export /gm, ''), context);
  return { context, get, button, status, requests };
}

test('判定後の再編集は旧コピーと判定の読み上げを解除し、元の入力に戻せばコピーできる', async () => {
  const { context, get, button, status, requests } = uiContext();
  const pending = context.copyText('old', {}, status);
  get('srStatus').textContent = 'old';
  context.setStale(true);
  requests[0].reject();
  await pending;
  assert.equal(status.textContent, '');
  assert.equal(get('srStatus').textContent, '');
  assert.equal(button.disabled, true);
  context.setStale(false);
  assert.equal(button.disabled, false);
});

test('連打して最初のコピーが遅れて失敗しても、最新の成功を表示する', async () => {
  const { context, status, requests } = uiContext();
  const first = context.copyText('one', {}, status);
  const second = context.copyText('two', {}, status);
  requests[1].resolve();
  await second;
  requests[0].reject();
  await first;
  assert.equal(status.textContent, 'trial.copied');
});

test('ポリュビオス暗号は英字0字でなく数字の組数を示す', () => {
  const { context, get } = uiContext();
  context.updateInputCount('１２ '.repeat(25));
  assert.equal(get('inputCount').textContent, 25);
});

test('CSP: インラインのスクリプト・スタイルを許さず、外部への送信先を持たない', () => {
  const m = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  assert.ok(m);
  const csp = m[1];
  for (const d of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) {
    assert.ok(csp.includes(d), d);
  }
  assert.ok(!csp.includes('unsafe-inline'));
  assert.ok(!csp.includes('unsafe-eval'));
  // frame-ancestors は meta では無視されるので書かない
  assert.ok(!csp.includes('frame-ancestors'));
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
});

test('インラインのイベントハンドラー・style 属性・インラインのスクリプトがない', () => {
  assert.doesNotMatch(html, /\son[a-z]+="/i);
  assert.doesNotMatch(html, /\sstyle="/i);
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.match(m[1], /src="/);
    assert.equal(m[2].trim(), '');
  }
  for (const f of ['app.js', 'ui.js', 'visualization.js', 'help-content.js', 'theme.js']) {
    assert.doesNotMatch(js(f), /style="|\.cssText|setAttribute\('style'/, f);
  }
});

test('読み込み順: テーマの初期化はスタイルより前、本体は module、file:// の案内は通常スクリプト', () => {
  const order = ['js/theme-init.js', 'style.css', 'js/app.js'].map((s) => html.indexOf(s));
  assert.ok(order.every((i) => i > 0));
  assert.ok(order[0] < order[1] && order[1] < order[2]);
  assert.match(html, /<script type="module" src="js\/app.js"><\/script>/);
  assert.match(html, /<script src="js\/file-check.js" defer><\/script>/);
  assert.match(html, /<noscript>/);
  assert.match(js('app.js'), /setAttribute\('data-ready', 'true'\)/);
});

test('画面の要素の id がそろっている', () => {
  const ids = ['btnLang', 'btnTheme', 'btnHelp', 'btnSampleSelect', 'cipherText', 'inputCount', 'inputError', 'inputNotes', 'btnAnalyze', 'btnClear',
    'mainResult', 'staleNote', 'srStatus', 'winnerName', 'winnerDesc', 'measuredLabel', 'confidenceLevel', 'confidenceText', 'measuredNote',
    'resultNotes', 'otherPossibilities', 'evidenceContent', 'toolLinks', 'toggleDetails', 'detailsSection', 'basicStats', 'freqChart',
    'freqTable', 'freqTableSummary', 'periodChart', 'keyLengthInfo', 'kasiskiChart', 'kasiskiInfo', 'sampleModal', 'modalClose', 'sampleList',
    'helpModal', 'helpModalClose', 'fileNotice'];
  for (const id of ids) assert.equal(html.split(`id="${id}"`).length - 1, 1, id);
});

test('ボタンには type、モーダルには dialog の役割と見出し、外部リンクには noopener noreferrer', () => {
  for (const m of html.matchAll(/<button\b[^>]*>/g)) assert.match(m[0], /type="button"/, m[0]);
  for (const id of ['sampleModal', 'helpModal']) {
    const tag = html.match(new RegExp(`<div id="${id}"[^>]*>`))[0];
    assert.match(tag, /role="dialog"/);
    assert.match(tag, /aria-modal="true"/);
    assert.match(tag, /aria-labelledby="/);
  }
  for (const src of [html, js('help-content.js')]) {
    for (const m of src.matchAll(/<a\b[^>]*href="https?:[^"]*"[^>]*>/g)) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.match(js('ui.js'), /a\.rel = 'noopener noreferrer'/);
});

test('ユーザーの入力は innerHTML に入れない（innerHTML は静的なヘルプ本文だけ）', () => {
  for (const f of ['app.js', 'ui.js', 'visualization.js', 'theme.js']) {
    const uses = [...js(f).matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map((m) => m[1].trim());
    for (const u of uses) assert.equal(u, 'HELP_CONTENT[getLanguage()]', `${f}: ${u}`);
  }
});
