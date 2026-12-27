const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = path.resolve(__dirname, '..');
function loadSource(file, { names, mocks = {}, globals = {}, env } = {}) {
  let source = fs.readFileSync(path.join(root, file), 'utf8');
  if (names) {
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    source = tree.statements.filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text))
      .map((node) => node.getText(tree)).join('\n');
    for (const name of names) assert.match(source, new RegExp(`function ${name}\\(`));
    source += `\nmodule.exports = { ${names.join(', ')} };`;
  }
  if (env) source = source.replaceAll('import.meta.env', JSON.stringify(env));
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: file,
  }).outputText;
  if (file.endsWith('Api.ts')) mocks = { './pagination': loadSource('src/lib/pagination.ts'), './workChecks': loadSource('src/lib/workChecks.ts'), ...mocks };
  const module = { exports: {} };
  const context = { module, exports: module.exports, require: (id) => id in mocks ? mocks[id] : require(id), atob, Uint8Array, ArrayBuffer, ...globals };
  vm.runInNewContext(js, context, { filename: file });
  return module.exports;
}

const quantities = loadSource('src/shared.ts', { names: ['planQuantityDisplay', 'planQuantityParse', 'planQuantityToParts', 'addPlanQuantity'] });
const pendingPlans = loadSource('src/lib/pendingPlans.ts');
const ui = loadSource('src/components/ui.tsx');

test('planning display and parsing preserve separate decimal quantities', () => {
  const cases = [
    ['3.5+0.5', 3.5, 0.5], ['3.25 + 0.125', 3.25, 0.125], ['3,5+0,5', 3.5, 0.5],
    ['0.1+0.2', 0.1, 0.2], ['12', 12, 0], ['+0.5', 0, 0.5], ['', 0, 0], ['-', 0, 0],
  ];
  for (const [input, base, extra] of cases) {
    const actual = quantities.planQuantityToParts(input);
    assert.equal(actual.base, base, input);
    assert.equal(actual.extra, extra, input);
  }
  assert.equal(quantities.planQuantityDisplay('3.5', '0.5'), '3.5+0.5');
  assert.equal(quantities.planQuantityDisplay('3.125', ''), '3.125');
});

test('base and extra subtotals remain separate without floating point display noise', () => {
  let base = 0;
  let extra = 0;
  for (const input of ['3.5+0.1', '0.25+0.2', '1.125+0.025']) {
    const parts = quantities.planQuantityToParts(input);
    base = quantities.addPlanQuantity(base, parts.base);
    extra = quantities.addPlanQuantity(extra, parts.extra);
  }
  assert.equal(base, 4.875);
  assert.equal(extra, 0.325);
  assert.equal(quantities.addPlanQuantity(0.1, 0.2), 0.3);
  assert.equal(quantities.addPlanQuantity(0.0000001, 0.0000002), 0.0000003);
  assert.equal(quantities.addPlanQuantity(1.23456789, 0.00000001), 1.2345679);
  assert.equal(quantities.addPlanQuantity(0, 1e-101), 1e-101);
});

// Exercise the actual whiteboard aggregation and footer JSX without auth or live data.
function renderWhiteboardSummary(items) {
  const source = fs.readFileSync(path.join(root, 'src/PlanningPage.tsx'), 'utf8');
  const setupStart = source.indexOf('const trayTotals:');
  const setupEnd = source.indexOf('\n                  return (', setupStart);
  const footerStart = source.indexOf('<div className="shrink-0 border-t-2', setupEnd);
  const footerEnd = source.indexOf('\n                        )}', footerStart);
  assert.ok(setupStart >= 0 && setupEnd > setupStart && footerStart > setupEnd && footerEnd > footerStart);
  const snippet = `module.exports = function(items) { ${source.slice(setupStart, setupEnd)}; return (${source.slice(footerStart, footerEnd)}); };`;
  const js = ts.transpileModule(snippet, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    fileName: 'whiteboard-summary.tsx',
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(js, { module, exports: module.exports, require, ...quantities });
  return renderToStaticMarkup(module.exports(items));
}

test('whiteboard totals combine decimal base and extra per tray across all rows', () => {
  const items = [
    { tray_type: '200', quantity: '3.5+0.5' },
    { tray_type: '200', quantity: '1.25+0.25' },
    { tray_type: '406', quantity: '2.5+0.5' },
  ];
  const before = JSON.stringify(items);
  const html = renderWhiteboardSummary(items);
  assert.match(html, /200구:<\/span><span>총 5.5판<\/span>/);
  assert.match(html, /406구:<\/span><span>총 3판<\/span>/);
  assert.doesNotMatch(html, /기본|추가|parseInt/);
  assert.equal(JSON.stringify(items), before, 'Original row quantities must remain separate and unchanged');
  assert.match(renderWhiteboardSummary([items[0]]), /총 4판/);
});

test('whiteboard totals preserve small decimals, extra-only rows and custom tray grouping', () => {
  const html = renderWhiteboardSummary([
    { tray_type: '200', quantity: '0.1+0.2' },
    { tray_type: '직접입력', tray_custom: ' 200 ', quantity: '+0.025' },
    { tray_type: '직접입력', tray_custom: '72', quantity: '3,25+0,125' },
    { tray_type: '406', quantity: '' },
    { tray_type: '', quantity: '+0.5' },
  ]);
  assert.match(html, /200구:<\/span><span>총 0.325판<\/span>/);
  assert.match(html, /72구:<\/span><span>총 3.375판<\/span>/);
  assert.match(html, /미지정구:<\/span><span>총 0.5판<\/span>/);
  assert.doesNotMatch(html, /406구|0\.300000|기본|추가/);
  assert.ok(html.indexOf('72구:') < html.indexOf('200구:'), 'Keep numeric tray sorting');
  assert.doesNotMatch(renderWhiteboardSummary([]), /총 /);
});

test('plan to actual API inserts base and extra decimals as distinct fields', async () => {
  const payloads = [];
  const supabase = { from: (table) => {
    assert.equal(table, 'orders');
    return { select: () => ({ in: async () => ({ data: [], error: null }) }), insert: (payload) => {
      payloads.push(payload);
      return { select: () => ({ single: async () => ({ data: { id: `order-${payloads.length}`, ...payload }, error: null }) }) };
    } };
  } };
  const { addOrdersFromPlanItems } = loadSource('src/lib/planningApi.ts', { mocks: { '../supabaseClient': { supabase }, './pendingPlans': pendingPlans } });
  const fixtures = ['3.5+0.5', '3,25+0,125', '0.1+0.2', '12', '+0.5', ''];
  const items = fixtures.map((quantity, index) => ({ id: `plan-${index}`, quantity, orderer: ' 테스트 ', crop: ' 상추 ', plan_date: '2026-10-08', tray_type: '200', seed_owner: '육묘장' }));
  const results = await addOrdersFromPlanItems(items, 'test-user');
  assert.equal(results.length, fixtures.length);
  assert.deepEqual(payloads.map((p) => [p.quantity_base, p.quantity_extra]), [[3.5, .5], [3.25, .125], [.1, .2], [12, 0], [0, .5], [0, 0]]);
  assert.equal(payloads[0].source_sowing_plan_id, 'plan-0');
  assert.equal(payloads[0].customer_name, '테스트');
  assert.equal(payloads[0].tray_type, '200');
  assert.equal(payloads[0].created_by, 'test-user');
  const empty = await addOrdersFromPlanItems([], 'test-user');
  assert.equal(empty.length, 0);
  assert.equal(payloads.length, fixtures.length);
});

test('TextField forwards login autocomplete to actual input markup', () => {
  for (const [type, autoComplete] of [['email', 'username'], ['password', 'current-password'], ['password', 'new-password']]) {
    const html = renderToStaticMarkup(React.createElement(ui.TextField, { label: 'field', value: '', onChange() {}, type, autoComplete, inputClassName: 'custom-input', disabled: true, step: 'any' }));
    assert.match(html, new RegExp(`autoComplete="${autoComplete}"`, 'i'));
    assert.match(html, new RegExp(`type="${type}"`));
    assert.match(html, /custom-input/);
    assert.match(html, /disabled=""/);
    assert.match(html, /step="any"/);
  }
  let changed;
  const field = ui.TextField({ label: 'field', value: '3.5', onChange(value) { changed = value; } });
  field.props.children[1].props.onChange({ target: { value: '4.25' } });
  assert.equal(changed, '4.25');
});

for (const name of ['PrimaryButton', 'SecondaryButton']) {
  test(`${name} merges className and preserves existing type, handler, disabled, size and theme`, () => {
    const onClick = () => {};
    const button = ui[name]({ children: 'Save', onClick, className: 'w-full shrink-0', disabled: true, type: 'submit', size: 'lg' });
    assert.equal(button.props.onClick, onClick);
    assert.equal(button.props.disabled, true);
    assert.equal(button.props.type, 'submit');
    assert.match(button.props.className, /w-full shrink-0/);
    assert.match(button.props.className, /sm:px-5/);
    assert.match(button.props.className, name === 'PrimaryButton' ? /bg-brand/ : /bg-autumn-surface/);
    const html = renderToStaticMarkup(button);
    assert.match(html, /disabled=""/);
    assert.match(html, /type="submit"/);
    assert.equal(ui[name]({ children: 'Save' }).props.type, 'button');
  });
}

test('VAPID decoder supplies exact ArrayBuffer bytes without prompting for permission', async () => {
  let permissionPrompts = 0;
  const { urlBase64ToArrayBuffer } = loadSource('src/App.tsx', { names: ['urlBase64ToArrayBuffer'], globals: { Notification: { requestPermission() { permissionPrompts++; } } } });
  const bytes = Uint8Array.from([4, 251, 255, 0, 1, 2, 99]);
  const base64 = Buffer.from(bytes).toString('base64url');
  const key = urlBase64ToArrayBuffer(base64);
  assert.ok(key instanceof ArrayBuffer);
  assert.deepEqual([...new Uint8Array(key)], [...bytes]);
  const pushManager = { subscribe: async ({ applicationServerKey, userVisibleOnly }) => {
    assert.ok(applicationServerKey instanceof ArrayBuffer);
    assert.equal(userVisibleOnly, true);
    assert.deepEqual([...new Uint8Array(applicationServerKey)], [...bytes]);
    return { endpoint: 'https://example.invalid/test-only' };
  } };
  await pushManager.subscribe({ applicationServerKey: key, userVisibleOnly: true });
  assert.equal(permissionPrompts, 0);
});

test('role label guard accepts only known numeric 0–3 roles', () => {
  const { isUserRoleLevel } = loadSource('src/shared.ts', { names: ['isUserRoleLevel'] });
  for (const value of [0, 1, 2, 3]) assert.equal(isUserRoleLevel(value), true);
  for (const value of [-1, 4, 1.5, NaN, Infinity, undefined, null, '0']) assert.equal(isUserRoleLevel(value), false);
});

function currentUserClient({ user = { id: 'user-1' }, authError = null, profile = { id: 'user-1', name: null, role_level: 3, is_approved: false }, profileError = null, configured = true } = {}) {
  let reads = 0;
  const client = {
    auth: { getUser: async () => { reads++; return { data: { user }, error: authError }; } },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: profile, error: profileError }) }) }) }),
  };
  return {
    ...loadSource('src/supabaseClient.ts', { env: configured ? { VITE_SUPABASE_URL: 'https://example.invalid', VITE_SUPABASE_ANON_KEY: 'test-only' } : {}, mocks: { '@supabase/supabase-js': { createClient: () => client } } }),
    reads: () => reads,
  };
}

test('missing auth email normalizes to null without changing valid role or approval', async () => {
  const missing = await currentUserClient().fetchCurrentUser();
  assert.equal(missing.email, null);
  assert.equal(missing.name, null);
  assert.equal(missing.role_level, 3);
  assert.equal(missing.is_approved, false);
  const present = await currentUserClient({ user: { id: 'user-1', email: 'test@example.invalid' }, profile: { id: 'user-1', name: '테스트', role_level: 0, is_approved: true } }).fetchCurrentUser();
  assert.equal(present.email, 'test@example.invalid');
  assert.equal(present.role_level, 0);
  assert.equal(present.is_approved, true);
});

test('unconfigured, unauthenticated and failed profile reads return null safely', async () => {
  const unconfigured = currentUserClient({ configured: false });
  assert.equal(await unconfigured.fetchCurrentUser(), null);
  assert.equal(unconfigured.reads(), 0);
  for (const options of [{ user: null }, { authError: { message: 'test error' } }, { profile: null }, { profileError: { message: 'test error' } }]) {
    assert.equal(await currentUserClient(options).fetchCurrentUser(), null);
  }
});

test('actual LoginPage renders the requested login attributes and submit button', () => {
  const { LoginPage } = loadSource('src/App.tsx', {
    names: ['LoginPage'],
    globals: {
      React,
      useAuth: () => ({ user: null, isLoading: false, refresh: async () => {}, signOut: async () => {}, touchActivity: () => {} }),
      useNavigate: () => () => {},
      AutumnAtmosphere: () => null,
      TextField: ui.TextField,
      PrimaryButton: ui.PrimaryButton,
      LAST_LOGIN_EMAIL_KEY: 'qa-test-email',
      localStorage: { getItem: () => null },
    },
  });
  const html = renderToStaticMarkup(React.createElement(LoginPage));
  assert.match(html, /type="email"[^>]*autoComplete="username"/i);
  assert.match(html, /type="password"[^>]*autoComplete="current-password"/i);
  assert.match(html, /<button type="submit"/);
  assert.match(html, /autumn-welcome/);
});

test('actual push gate requests only the mocked permission and sends an ArrayBuffer key', async () => {
  let permissionCalls = 0;
  let subscribeCalls = 0;
  let saved = 0;
  let completed = 0;
  const storage = new Map();
  const keyBytes = [4, 251, 255, 0, 1, 2, 99];
  const gateReact = { ...React, useState: (initial) => [initial, () => {}], useCallback: (callback) => callback };
  const notification = { requestPermission: async () => { permissionCalls++; return 'granted'; } };
  const { PushPermissionGate } = loadSource('src/App.tsx', {
    names: ['PushPermissionGate', 'urlBase64ToArrayBuffer'],
    globals: {
      React: gateReact,
      window: { Notification: notification },
      Notification: notification,
      navigator: { serviceWorker: { ready: Promise.resolve({ pushManager: {
        getSubscription: async () => null,
        subscribe: async (options) => {
          subscribeCalls++;
          assert.equal(options.userVisibleOnly, true);
          assert.ok(options.applicationServerKey instanceof ArrayBuffer);
          assert.deepEqual([...new Uint8Array(options.applicationServerKey)], keyBytes);
          return { endpoint: 'https://example.invalid/qa-only' };
        },
      } }) } },
      VAPID_PUBLIC_KEY: Buffer.from(keyBytes).toString('base64url'),
      PUSH_CONSENT_STORAGE_KEY: 'qa-consent',
      savePushSubscription: async (id, sub) => { assert.equal(id, 'qa-user'); assert.equal(sub.endpoint, 'https://example.invalid/qa-only'); saved++; },
      localStorage: { setItem: (key, value) => storage.set(key, value) },
      AutumnAtmosphere: () => null,
      PrimaryButton: ui.PrimaryButton,
    },
  });
  const tree = PushPermissionGate({ userId: 'qa-user', onSuccess: () => completed++ });
  const button = tree.props.children.find((child) => child?.type === ui.PrimaryButton);
  assert.ok(button);
  assert.equal(permissionCalls, 0, 'No permission prompt on render');
  await button.props.onClick();
  assert.equal(permissionCalls, 1);
  assert.equal(subscribeCalls, 1);
  assert.equal(saved, 1);
  assert.equal(completed, 1);
  assert.equal(storage.get('qa-consent_qa-user'), '1');
});


function planFixture(id, overrides = {}) {
  return { id, plan_date: '2026-10-11', orderer: '김 농부', crop: '상추', quantity: '3.5+0.5', tray_type: '200', tray_custom: '', seed_owner: '육묘장', created_at: '2026-10-01T00:00:00Z', ...overrides };
}
function orderFixture(overrides = {}) {
  return { id: 'actual-1', sowing_date: '2026-10-11', customer_name: '김 농부', crop_name: '상추', quantity_base: 3.5, quantity_extra: .5, tray_type: '200', seed_owner: '육묘장', created_at: '2026-10-02T00:00:00Z', ...overrides };
}

test('pending search includes today and later months, excludes past, accepts partial and spaced names literally', () => {
  const plans = pendingPlans.getPendingPlans([
    planFixture('next-year', { plan_date: '2027-02-01' }),
    planFixture('past', { plan_date: '2026-10-10' }), planFixture('today'),
    planFixture('literal', { orderer: '김%_농부' }), planFixture('different', { orderer: '이농부' }),
  ], [], '2026-10-11');
  assert.deepEqual(Array.from(pendingPlans.searchPendingPlans(plans, ' 김농 '), p => p.id), ['today', 'next-year']);
  assert.deepEqual(Array.from(pendingPlans.searchPendingPlans(plans, '%_'), p => p.id), ['literal']);
  assert.equal(pendingPlans.searchPendingPlans(plans, '   ').length, 0);
  assert.equal(pendingPlans.searchPendingPlans(plans, '없음').length, 0);
});

test('linked actual excludes precisely its plan even after edits to actual or plan fields', () => {
  const plans = [planFixture('linked', { quantity: '100' }), planFixture('pending')];
  const orders = [orderFixture({ source_sowing_plan_id: 'linked', sowing_date: '2026-09-01', customer_name: '수정됨' })];
  assert.deepEqual(Array.from(pendingPlans.getPendingPlans(plans, orders, '2026-10-11'), p => p.id), ['pending']);
});

test('one legacy actual consumes one identical plan and respects custom tray, extra amount and creation time', () => {
  const plans = [planFixture('a'), planFixture('b'), planFixture('custom', { tray_type: '직접입력', tray_custom: '105' })];
  assert.deepEqual(Array.from(pendingPlans.getPendingPlans(plans, [orderFixture()], '2026-10-11'), p => p.id), ['b', 'custom']);
  assert.equal(pendingPlans.getPendingPlans([planFixture('a')], [orderFixture({ quantity_extra: 1 })], '2026-10-11').length, 1);
  assert.equal(pendingPlans.getPendingPlans([planFixture('a')], [orderFixture({ created_at: '2026-09-01T00:00:00Z' })], '2026-10-11').length, 1);
  assert.equal(pendingPlans.getPendingPlans([plans[2]], [orderFixture({ tray_type: '105' })], '2026-10-11').length, 0);
});

test('today rolls over at Korean midnight regardless of browser timezone', () => {
  assert.equal(pendingPlans.getKoreaPlanDate(new Date('2026-10-11T14:59:59Z')), '2026-10-11');
  assert.equal(pendingPlans.getKoreaPlanDate(new Date('2026-10-11T15:00:00Z')), '2026-10-12');
});

test('future plan API paginates beyond 500 and surfaces database failures', async () => {
  const requests = [];
  function api(error) {
    const supabase = { from(table) {
      const query = { select() { return query; }, gte(column, value) { assert.equal(column, 'plan_date'); assert.equal(value, '2026-10-11'); return query; },
        or(value) { assert.match(value, /source_sowing_plan_id.not.is.null/); return query; }, order() { return query; },
        async range(start, end) {
          requests.push([table, start, end]);
          if (error) return { error: { message: 'database unavailable' } };
          return { data: table === 'orders' ? [] : Array.from({ length: start === 0 ? 500 : 1 }, (_, index) => planFixture(`p-${start + index}`)), error: null };
        },
      }; return query;
    } };
    return loadSource('src/lib/planningApi.ts', { mocks: { '../supabaseClient': { supabase }, './pendingPlans': pendingPlans } });
  }
  const results = await api(false).fetchPendingSowingPlans('2026-10-11');
  assert.equal(results.length, 501);
  assert.ok(requests.some(([table, start, end]) => table === 'sowing_plan_items' && start === 500 && end === 999));
  await assert.rejects(() => api(true).fetchPendingSowingPlans('2026-10-11'), /database unavailable/);
});

test('repeated reflection skips linked plans and retains IDs on new actuals', async () => {
  const inserted = [];
  const supabase = { from() { return {
    select: () => ({ in: async () => ({ data: [{ source_sowing_plan_id: 'reflected' }], error: null }) }),
    insert: (payload) => {
      inserted.push(payload);
      return { select: () => ({ single: async () => ({ data: { id: 'actual', ...payload }, error: null }) }) };
    },
  }; } };
  const { addOrdersFromPlanItems } = loadSource('src/lib/planningApi.ts', { mocks: { '../supabaseClient': { supabase }, './pendingPlans': pendingPlans } });
  const result = await addOrdersFromPlanItems([planFixture('reflected'), planFixture('pending')], 'user');
  assert.equal(result.length, 1);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].source_sowing_plan_id, 'pending');
});

test('snow stays decorative and the snowball game is limited to landscapes', () => {
  const { WinterAtmosphere } = loadSource('src/components/WinterScene.tsx');
  for (const landscape of [false, true]) {
    const html = renderToStaticMarkup(React.createElement(WinterAtmosphere, { landscape }));
    assert.match(html, /aria-hidden="true"/);
    assert.doesNotMatch(html, /<(button|input|a)\b|tabindex=/i);
    assert.equal((html.match(/class="winter-snow /g) || []).length, 3);
    assert.equal((html.match(/class="snow-player[ "]/g) || []).length, landscape ? 2 : 0);
  }
});

test('all six menu tiles stay visible and only Lv0 can open the statement draft', () => {
  const permissions = loadSource('src/lib/permissions.ts');
  const scene = loadSource('src/components/WinterScene.tsx');
  const { AutumnFriends } = loadSource('src/components/AutumnFriends.tsx', { mocks: { './WinterScene': scene } });
  const { AutumnAtmosphere } = loadSource('src/components/AutumnAtmosphere.tsx', {
    mocks: { './WinterScene': scene, 'react-router-dom': { useLocation: () => ({ pathname: '/menu' }) } },
  });
  const { Modal } = loadSource('src/components/Modal.tsx');
  for (const role_level of permissions.ROLE_LEVELS) {
    const { MainMenuPage } = loadSource('src/MainMenuPage.tsx', {
      names: ['MainMenuPage'],
      globals: {
        React, Modal, ...permissions, ...loadSource("src/shared.ts"), AutumnAtmosphere, AutumnFriends, ...ui,
        useAuth: () => ({ user: { id: 'mock', name: '테스트', role_level, is_approved: true } }),
        useNavigate: () => () => {},
      },
    });
    const html = renderToStaticMarkup(React.createElement(MainMenuPage));
    assert.match(html, /winter-yard/);
    const menu = html.split('grid-cols-2')[1].split('</section>')[0];
    const buttons = [...menu.matchAll(/<button\b([^>]*)>(.*?)<\/button>/gs)];
    const draftButton = buttons.find(m => m[2].includes('거래명세서 출력'));
    assert.ok(draftButton);
    assert.equal(/\bdisabled\b/.test(draftButton[1]), role_level !== 0);
    if (role_level !== 0) assert.match(draftButton[1], /grayscale/);
    const actions = buttons.filter(m => !/\bdisabled\b/.test(m[1])).map(m => m[2].replace(/<[^>]+>/g, ''));
    assert.equal((menu.match(/autumn-menu-tile/g) || []).length, 6);
    assert.deepEqual(actions, ['파종 및 출하현황', '주문 및 파종계획', '육묘확인서 발급',
      ...(role_level === 0 ? ['거래명세서 출력'] : []), '시즌 작물 주문현황',
      ...(role_level === 0 ? ['관리자 메뉴'] : role_level === 1 ? ['이 기기의 새 주문 알림 설정'] : [])]);
  }
});

test('statement draft route waits for approval and redirects staff before mounting', () => {
  const permissions = loadSource('src/lib/permissions.ts');
  let state;
  const { StatementDraftRoute } = loadSource('src/App.tsx', {
    names: ['StatementDraftRoute'],
    globals: {
      React, ...permissions, useAuth: () => state,
      Navigate: ({ to }) => 'redirect=' + to, TransactionStatementPage: () => 'draft-view',
    },
  });
  function view(user, isLoading = false) {
    state = { user, isLoading };
    return renderToStaticMarkup(React.createElement(StatementDraftRoute));
  }
  assert.match(view(null, true), /불러오는 중/);
  assert.equal(view(null), 'redirect=/');
  assert.equal(view({ role_level: 0, is_approved: false }), 'redirect=/');
  for (const role_level of [1, 2, 3]) {
    assert.equal(view({ role_level, is_approved: true }), 'redirect=/menu');
  }
  assert.match(view({ role_level: 0, is_approved: true }), /draft-view/);
});

test('empty shared season boards stay empty and a failed read is distinguishable', async () => {
  let failed = false;
  const supabase = { from(table) {
    const result = { count: 0, data: failed ? null : [], error: failed ? new Error('offline') : null };
    const q = { order: () => q, range: async () => result }; return { select: () => table === 'season_orders_boards' ? result : q };
  } };
  const api = loadSource('src/lib/seasonOrdersApi.ts', {
    mocks: { '../supabaseClient': { supabase } },
    globals: { localStorage: { getItem: () => { throw new Error('legacy storage read'); } } },
  });
  const data = await api.fetchSeasonOrderData();
  assert.equal(data.items.length, 0);
  assert.equal(Object.keys(data.boards).length, 0);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/SeasonOrdersPage.tsx'), 'utf8'), /migrateLegacyLocalToSupabase/);
  failed = true;
  await assert.rejects(api.fetchSeasonOrderData(), /offline/);
});

test('paging returns 1207 unique rows with smaller server limits and stops on missing pages', async () => {
  const {fetchPaged} = loadSource('src/lib/pagination.ts');
  const rows = Array.from({length:1207}, (_,i)=>({id:String(i)}));
  const result = await fetchPaged(async (start,end)=>{
    assert.equal(end-start,499);
    return {count:rows.length,data:rows.slice(start,start+287)};
  });
  assert.equal(result.length,1207);
  assert.equal(result.at(-1).id,'1206');
  await assert.rejects(fetchPaged(async start=>({count:3,data:start ? [] : rows.slice(0,1)})));
  await assert.rejects(fetchPaged(async ()=>({count:3,data:rows.slice(0,2)})));
  await assert.rejects(fetchPaged(async start=>({count:start?2:3,data:rows.slice(start,start+1)})));
  await assert.rejects(fetchPaged(async ()=>({error:new Error("offline")})),/offline/);
});

test('certificate matches exact orderer and crop inside selected period',()=>{
  const {matchesCertificate} = loadSource('src/CertificatePage.tsx',{names:['matchesCertificate']});
  const f={year:2026,dateFrom:'2026-02-01',dateTo:'2026-05-01',selectedCrops:['상추'],cropAll:false};
  const row={customer_name:'예시농가 ',crop_name:'상추',sowing_date:'2026-02-01'};
  assert.equal(matchesCertificate(row,f,'예시농가'),true);
  assert.equal(matchesCertificate(row,f,'예시'),false);
  assert.equal(matchesCertificate({...row,crop_name:'청상추'},f,'예시농가'),false);
  assert.equal(matchesCertificate({...row,sowing_date:'2026-05-02'},f,'예시농가'),false);
  assert.equal(matchesCertificate(row,{...f,cropAll:true},''),false);
});

test('tomorrow preparation separates extras and groups custom tray labels',()=>{
  const {trayPreparation} = loadSource('src/MainMenuPage.tsx',{names:['trayPreparation'],globals:quantities});
  const r=trayPreparation([planFixture('a',{quantity:'0.1+0.5'}),planFixture('b',{tray_type:'직접입력',tray_custom:'200구',quantity:'0.2'}),planFixture('c',{tray_type:'406',quantity:'2+1'})]);
  assert.equal(r.total,3.8);
  assert.equal(r.groups.get('200').base,.3);
  assert.equal(r.groups.get('200').extra,.5);
  assert.equal(r.groups.get('406').extra,1);
});

test('only approved issuers may issue and an unapproved account cannot write',()=>{
  const p=loadSource('src/lib/permissions.ts');
  for(const is_approved of [false,true])for(const role_level of [0,1,2,3]){
    assert.equal(p.canIssueCertificate({is_approved,role_level}),is_approved && role_level<=1);
    assert.equal(p.canRequestEdits({is_approved,role_level}),is_approved && role_level<=2);
    assert.equal(p.canWriteOrders({is_approved,role_level}),is_approved && role_level<=1);
  }
});

test('plan result reports partial success and can retry only failed rows',async()=>{
  let failed=true;const written=[];
  const supabase={from:()=>({select:()=>({in:(_col,ids)=>({data:ids[0]==='b'?[{source_sowing_plan_id:'b'}]:[]})}),
    insert:row=>({select:()=>({single:()=>{const id=row.source_sowing_plan_id;written.push(id);return failed && id==='c'?{error:{message:'offline'}}:{data:row}}})})})};
  const {reflectBatch}=loadSource('src/lib/planningApi.ts',{mocks:{'../supabaseClient':{supabase},'./pendingPlans':pendingPlans}});
  const result=await reflectBatch(['a','b','c','d'].map(id=>planFixture(id)),'mock');
  assert.equal(result.added,2);assert.equal(result.skipped,1);assert.equal(result.failed[0].id,'c');
  failed=false;assert.equal((await reflectBatch(result.failed,'mock')).added,1);
  assert.deepEqual(written,['a','c','d','c']);
});

test('invalid work dates, zero shipping and unknown trays require a decision',()=>{
  const warnings=[];
  const {confirmPlan,confirmDates,saveFailure}=loadSource('src/lib/workChecks.ts',{globals:{confirm:s=>{warnings.push(s);return false},alert:s=>warnings.push(s)}});
  assert.equal(confirmDates('2026-04-02','2026-04-01',0,'2026-04-03'),false);
  assert.match(warnings[0],/파종일/);assert.match(warnings[0],/0판/);assert.match(warnings[0],/경화일/);
  assert.equal(confirmPlan({quantity_base:'1',quantity_extra:'0',tray_type:'',tray_custom:''}),false);
  assert.equal(confirmPlan({quantity_base:'3,5',quantity_extra:'0.25',tray_type:'200',tray_custom:''}),true);
  assert.match(saveFailure({code:'PGRST116'}),/덮어쓰지/);
});

test('todo updates require the original version and cannot silently overwrite another user',async()=>{
  const args=[];
  const query={update(){return this},eq(k,v){args.push([k,v]);return this},select(){return this},single(){return {error:{code:'PGRST116'}}}};
  const {saveDailyTodos}=loadSource('src/lib/dailyTodosApi.ts',{mocks:{'../supabaseClient':{supabase:{from:()=>query}}}});
  await assert.rejects(saveDailyTodos('2026-02-07',[],'user',2),e=>e.code==='PGRST116');
  assert.deepEqual(args,[['todo_date','2026-02-07'],['revision',2]]);
});

test('quick certificate command only accepts an exact registered year and one customer', () => {
  const p = loadSource('src/lib/permissions.ts');
  const q = loadSource('src/lib/quickCertificate.ts', { mocks: { './permissions': p } });
  const result = q.parseQuickCertificateCommand(' 2026년 | 예시농가 ', [2025,2026]);
  assert.equal(result.year,2026); assert.equal(result.customerName,'예시농가');
  assert.equal(result.dateFrom,'2026-01-01'); assert.equal(result.dateTo,'2026-12-31');
  assert.equal(result.cropAll,true); assert.equal(result.selectedCrops.length,0);
  for (const invalid of ['','2026','2027 | 예시농가','2026 | ','2026 | 고객1 | 골드 | 아욱','2026 | 고객\n다른고객','2026 | '+ '가'.repeat(101)]) {
    assert.throws(() => q.parseQuickCertificateCommand(invalid,[2026]), undefined, invalid);
  }
  const {matchesCertificate}=loadSource('src/CertificatePage.tsx',{names:['matchesCertificate']});
  const rows=[{customer_name:'예시농가',crop_name:'케일',sowing_date:'2026-01-01'},{customer_name:'예시농가',crop_name:'골드',sowing_date:'2026-12-31'},{customer_name:'예시농가',crop_name:'골드',sowing_date:'2025-12-31'},{customer_name:'다른농가',crop_name:'케일',sowing_date:'2026-01-01'}];
  assert.equal(rows.filter(o=>matchesCertificate(o,result,'예시농가')).length,2);
});

test('quick certificate respects approved existing permissions and dedicated identity', async () => {
  const p=loadSource('src/lib/permissions.ts');
  const crypto = require('node:crypto');
  const q=loadSource('src/lib/quickCertificate.ts',{mocks:{'./permissions':p},globals:{crypto:crypto.webcrypto, TextEncoder}});
  const id='synthetic-test-actor';
  const digest=crypto.createHash('sha256').update(id).digest('hex');
  assert.equal(await q.isQuickCertificateActor(id,digest),true);
  assert.equal(await q.isQuickCertificateActor('another',digest),false);
  assert.equal(q.canUseQuickCertificate(null,id),false);
  for(const role_level of [0,1,2,3]) for(const is_approved of [true,false]) {
    assert.equal(q.canUseQuickCertificate({id,role_level,is_approved},id),is_approved && role_level<=1);
    assert.equal(q.canUseQuickCertificate({id:'another',role_level,is_approved},id),false);
  }
  assert.equal(q.hasCompleteCertificateContact({address:'예시',contact:'010',birthId:'650101-1'}),true);
  assert.equal(q.hasCompleteCertificateContact({address:'예시',contact:'010',businessNumber:'123-45-67890'}),true);
  assert.equal(q.hasCompleteCertificateContact({address:'예시',contact:'',birthId:'650101-1'}),false);
  assert.equal(q.hasCompleteCertificateContact({address:'예시',contact:'010',birthId:'650101-1',businessNumber:'123'}),false);
});

test('quick certificate allows a single crop, multiple crops and exact date range', () => {
  const p=loadSource('src/lib/permissions.ts');
  const q=loadSource('src/lib/quickCertificate.ts',{mocks:{'./permissions':p}});
  const {matchesCertificate}=loadSource('src/CertificatePage.tsx',{names:['matchesCertificate']});
  const rows=[
    {customer_name:'주문자',crop_name:'골드',sowing_date:'2026-03-31'},
    {customer_name:'주문자',crop_name:'골드',sowing_date:'2026-04-01'},
    {customer_name:'주문자',crop_name:'아욱',sowing_date:'2026-06-30'},
    {customer_name:'주문자',crop_name:'골드',sowing_date:'2026-07-01'},
    {customer_name:'주문자',crop_name:'다른작물',sowing_date:'2026-05-01'},
    {customer_name:'다른농가',crop_name:'골드',sowing_date:'2026-05-01'},
  ];
  const one=q.parseQuickCertificateCommand('2026 | 예시농가 | 골드',[2026]);
  assert.equal(one.cropAll,false); assert.deepEqual(Array.from(one.selectedCrops),['골드']);
  assert.equal(rows.filter(o=>matchesCertificate(o,one,'주문자')).length,3);
  const two=q.parseQuickCertificateCommand('2026-04-01..2026-06-30 | 예시농가 | 골드, 아욱, 골드',[2026]);
  assert.deepEqual(Array.from(two.selectedCrops),['골드','아욱']);
  assert.equal(two.dateFrom,'2026-04-01'); assert.equal(two.dateTo,'2026-06-30');
  const filtered=rows.filter(o=>matchesCertificate(o,two,'주문자'));
  assert.deepEqual(filtered.map(o=>o.crop_name),['골드','아욱']);
  assert.doesNotThrow(()=>q.assertQuickCropsPresent(two,filtered));
  assert.throws(()=>q.assertQuickCropsPresent(two,filtered.slice(0,1)),/아욱/);
  const all=q.parseQuickCertificateCommand('2026-04-01..2026-06-30 | 예시농가 | 전체 작물',[2026]);
  assert.equal(all.cropAll,true); assert.equal(rows.filter(o=>matchesCertificate(o,all,'주문자')).length,3);
  assert.doesNotThrow(()=>q.parseQuickCertificateCommand('2024-02-29..2024-02-29 | 예시농가 | 골드',[2024]));
  for(const bad of ['2026-02-29..2026-03-01 | 예시농가','2026-04-31..2026-05-01 | 예시농가','2026-06-30..2026-04-01 | 예시농가','2025-12-01..2026-02-01 | 예시농가','2026 | 예시농가 | 골드,', '2026 | 예시농가 | 전체,골드', '2026 | 예시농가 | ', '2026 | 예시농가 | 골드\n아욱']) assert.throws(()=>q.parseQuickCertificateCommand(bad,[2025,2026]),undefined,bad);
});

test('all certificates use lossless PDF compression with unchanged PNG, resolution and page layout', async () => {
  let options, element, format;
  const blob = { kind: 'mockPDF' };
  const worker = { set(o){ options=o; return this; }, from(el){ element=el; return this; }, toPdf(){ return this; }, outputPdf(f){ format=f; return Promise.resolve(blob); } };
  const {createCertificatePdf}=loadSource('src/lib/certificatePdf.ts',{mocks:{'html2pdf.js':()=>worker}});
  const source={ tag:'synthetic certificate' };
  assert.equal(await createCertificatePdf(source),blob);
  assert.equal(element,source); assert.equal(format,'blob');
  assert.equal(options.jsPDF.compress,true); assert.equal(options.jsPDF.format,'a4');
  assert.equal(options.image.type,'png'); assert.equal(options.image.quality,1);
  assert.equal(options.html2canvas.scale,2); assert.equal(options.margin,0);
  assert.deepEqual(Array.from(options.pagebreak.mode),['css','legacy']);
  assert.equal(options.pagebreak.before,'.html2pdf__page-break');
});
