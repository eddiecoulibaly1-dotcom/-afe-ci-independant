const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const start = html.indexOf('const RESERVED_ORDER_STATUSES=');
const end = html.indexOf('function updateOrder(', start);
assert.ok(start >= 0 && end > start, 'reservation helpers must exist before updateOrder');
const helperSource = html.slice(start, end);
const product = { id: 'p1', name: 'Pintade', stock: 10 };
const db = { products: [product], orders: [] };
const helpers = vm.runInNewContext(helperSource + ';({ reservedForProduct, orderProduct })', { db });

test('only confirmed, preparing and ready orders reserve physical stock', () => {
  db.orders = [
    { id: 'a', productId: 'p1', qty: 2, status: 'Confirmée' },
    { id: 'b', productId: 'p1', qty: 3, status: 'En préparation' },
    { id: 'c', productId: 'p1', qty: 1, status: 'Prête' },
    { id: 'd', productId: 'p1', qty: 4, status: 'Reçue' },
    { id: 'e', productId: 'p1', qty: 5, status: 'Livrée' },
    { id: 'f', productId: 'p1', qty: 6, status: 'Annulée' }
  ];
  assert.equal(helpers.reservedForProduct('p1'), 6);
});

test('excluding the order being delivered leaves only competing reservations', () => {
  db.orders = [
    { id: 'a', productId: 'p1', qty: 4, status: 'Prête' },
    { id: 'b', productId: 'p1', qty: 3, status: 'Confirmée' }
  ];
  assert.equal(helpers.reservedForProduct('p1', 'a'), 3);
  assert.equal(product.stock - helpers.reservedForProduct('p1', 'a'), 7);
});

test('invalid quantities never inflate the reserved-stock total', () => {
  db.orders = [
    { id: 'a', productId: 'p1', qty: 2, status: 'Confirmée' },
    { id: 'b', productId: 'p1', qty: 0, status: 'Prête' },
    { id: 'c', productId: 'p1', qty: -5, status: 'Prête' },
    { id: 'd', productId: 'p1', qty: 1.5, status: 'Prête' },
    { id: 'e', productId: 'p1', qty: 'NaN', status: 'Prête' }
  ];
  assert.equal(helpers.reservedForProduct('p1'), 2);
});

test('legacy product-name resolution succeeds only when the name is unique', () => {
  db.products = [product];
  assert.equal(helpers.orderProduct({ product: 'Pintade' }).id, 'p1');
  db.products = [product, { id: 'p2', name: 'Pintade', stock: 5 }];
  assert.equal(helpers.orderProduct({ product: 'Pintade' }), null);
});
