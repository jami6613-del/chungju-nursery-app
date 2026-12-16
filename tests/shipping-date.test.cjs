const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const app = ts.createSourceFile('App.tsx', fs.readFileSync(path.join(root, 'src/DashboardPage.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const dashboard = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'DashboardPage');

function compile(source, globals = {}) {
  const module = { exports: {} };
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { module, exports: module.exports, ...globals });
  return module.exports;
}

function callback(name, globals) {
  const declaration = dashboard.body.statements.filter(ts.isVariableStatement)
    .flatMap(node => Array.from(node.declarationList.declarations)).find(node => node.name.getText(app) === name);
  assert.ok(declaration, `Dashboard callback ${name} must exist`);
  return compile(`module.exports = ${declaration.initializer.getText(app)};`, globals);
}

function fixture({ originalQuantity = 40, nextQuantity = '60', shippingDate = '2026-11-20', id = 'order-1', databaseError = null } = {}) {
  const original = { revision: 1, id: 'order-1', customer_name: '테스트', crop_name: '상추', seed_owner: '육묘장', sowing_date: '2026-10-01', shipping_date: '2026-11-20', tray_type: '200', quantity_base: 100, quantity_extra: 10.5, shipping_quantity: originalQuantity, note: null };
  const formState = { ...original, id, quantity_base: '100', quantity_extra: '10.5', shipping_date: shippingDate, shipping_quantity: nextQuantity, note: '' };
  const state = { now: '2026-11-29T14:59:59Z', rows: [original], writes: [], busy: [], closed: false, alerts: [] };
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [state.now])); }
  }
  const { getKoreaPlanDate } = compile(fs.readFileSync(path.join(root, 'src/lib/pendingPlans.ts'), 'utf8'), { Date: ClockDate });
  const query = {
    eq(column, value) { if (column === 'revision') { assert.equal(value, original.revision); return query; } assert.equal(column, 'id'); assert.equal(value, id); return query; },
    select() { return query; },
    async single() { return { data: { ...original, ...state.writes.at(-1).payload }, error: databaseError }; },
  };
  const globals = {
    ...compile(fs.readFileSync(path.join(root, 'src/lib/workChecks.ts'), 'utf8'), {confirm:()=>true}), reload() {},
    formState, orders: state.rows, user: { id: 'user-1' }, trayValue: '200', getKoreaPlanDate, emptyForm: {},
    setFormBusy(value) { state.busy.push(value); },
    setFormOpen(value) { state.closed = !value; },
    setFormState() {},
    setOrders(update) { state.rows = update(state.rows); },
    alert(message) { state.alerts.push(message); },
    supabase: { from(table) {
      assert.equal(table, 'orders');
      return Object.fromEntries(['update', 'insert'].map(method => [method, payload => { state.writes.push({ method, payload }); return query; }]));
    } },
  };
  return { state, formState, original, save: callback('handleSaveOrder', globals) };
}

test('increasing partial shipping stores today with the new quantity and refreshes the row', async () => {
  const { state, save } = fixture();
  await save();
  assert.equal(state.writes[0].payload.shipping_quantity, 60);
  assert.equal(state.writes[0].payload.shipping_date, '2026-11-29');
  assert.equal(state.rows[0].shipping_date, '2026-11-29');
  assert.equal(state.rows[0].quantity_base, 100);
  assert.equal(state.rows[0].quantity_extra, 10.5);
  assert.equal(state.closed, true);
  assert.deepEqual(state.busy, [true, false]);
});

test('the actual same-as-sowing button completes shipping including extra trays and updates the date', async () => {
  const { state, formState, save } = fixture();
  let button;
  function visit(node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(app) === 'button' && node.children.some(child => ts.isJsxText(child) && child.text.includes('출하수량 = 파종수량과 동일'))) button = node;
    ts.forEachChild(node, visit);
  }
  visit(dashboard);
  assert.ok(button);
  const onClick = button.openingElement.attributes.properties.find(attr => attr.name?.getText(app) === 'onClick').initializer.expression;
  compile(`module.exports = ${onClick.getText(app)};`, { ...compile(fs.readFileSync(path.join(root, 'src/lib/workChecks.ts'), 'utf8')), formState, handleFormChange(patch) { Object.assign(formState, patch); } })();
  await save();
  assert.equal(state.writes[0].payload.shipping_quantity, 110.5);
  assert.equal(state.writes[0].payload.shipping_date, '2026-11-29');
});

test('date is calculated at save time across Korean midnight regardless of host timezone', async () => {
  const { state, save } = fixture({ originalQuantity: '40.25', nextQuantity: '40.5' });
  state.now = '2026-11-29T15:00:00Z';
  await save();
  assert.equal(state.writes[0].payload.shipping_date, '2026-11-30');
  assert.equal(state.writes[0].payload.shipping_quantity, 40.5);
});

test('unchanged, reduced, cleared and first-time shipping preserve the selected date', async () => {
  for (const options of [{ nextQuantity: '40' }, { nextQuantity: '30' }, { nextQuantity: '' }, { originalQuantity: null }, { id: undefined }]) {
    const selected = '2026-11-22';
    const data = fixture({ ...options, shippingDate: selected });
    if ('id' in options) delete data.formState.id;
    await data.save();
    assert.equal(data.state.writes[0].payload.shipping_date, selected, JSON.stringify(options));
    assert.equal(data.state.writes[0].method, 'id' in options ? 'insert' : 'update');
  }
});

test('additional shipping overrides an old or empty date without manual date input', async () => {
  for (const shippingDate of ['', '2026-11-25']) {
    const { state, save } = fixture({ originalQuantity: 0, nextQuantity: '0.5', shippingDate });
    await save();
    assert.equal(state.writes[0].payload.shipping_date, '2026-11-29');
  }
});

test('editing a stored zero shipping quantity preserves zero and its original date', async () => {
  const { original } = fixture({ originalQuantity: 0 });
  let edited;
  callback('startEditFromPopup', { popupOrder: original, TRAY_OPTIONS: ['200'], setFormState(value) { edited = value; }, setPopupOrder() {}, setFormOpen() {} })();
  assert.equal(edited.shipping_quantity, '0');
  const { state, save } = fixture({ originalQuantity: 0, nextQuantity: edited.shipping_quantity });
  await save();
  assert.equal(state.writes[0].payload.shipping_quantity, 0);
  assert.equal(state.writes[0].payload.shipping_date, original.shipping_date);
});

test('failed saves retain the existing shipment and leave the form open for retry', async () => {
  const { state, save } = fixture({ databaseError: { message: 'network unavailable' } });
  await save();
  assert.equal(state.rows[0].shipping_quantity, 40);
  assert.equal(state.rows[0].shipping_date, '2026-11-20');
  assert.equal(state.closed, false);
  assert.equal(state.alerts.length, 1);
  assert.deepEqual(state.busy, [true, false]);
});
