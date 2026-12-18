const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const start = html.indexOf('const RESERVED_ORDER_STATUSES=');
const end = html.indexOf('function addEgg(', start);
assert.ok(start >= 0 && end > start, 'reservation, sales and order transition helpers must exist');
const helperSource = html.slice(start, end);
const product = { id: 'p1', name: 'Pintade', stock: 10 };
const db = { products: [product], orders: [], finance: [] };
let pendingCallback = null;
let saveCount = 0;
const alerts = [];
const helpers = vm.runInNewContext(helperSource + ';({ reservedForProduct, orderProduct, productAvailability, orderSalesSummary, updateOrder })', {
  db,
  ask: (title, fields, callback) => { pendingCallback = callback; },
  sel: () => '',
  alert: message => alerts.push(String(message)),
  save: () => { saveCount += 1; },
  today: () => '2026-12-18'
});
function reset(products=[{id:'p1',name:'Pintade',stock:10}],orders=[]) {
  db.products=products;
  db.orders=orders;
  db.finance=[];
  pendingCallback=null;
  saveCount=0;
  alerts.length=0;
}
function applyOrderUpdate(id, values) {
  pendingCallback=null;
  helpers.updateOrder(id);
  assert.equal(typeof pendingCallback,'function','updateOrder must provide a confirmation callback');
  const callback=pendingCallback;
  pendingCallback=null;
  return callback(values);
}

test('only confirmed, preparing and ready orders reserve physical stock', () => {
  reset([product],[
    { id:'a', productId:'p1', qty:2, status:'Confirmée' },
    { id:'b', productId:'p1', qty:3, status:'En préparation' },
    { id:'c', productId:'p1', qty:1, status:'Prête' },
    { id:'d', productId:'p1', qty:4, status:'Reçue' },
    { id:'e', productId:'p1', qty:5, status:'Livrée' },
    { id:'f', productId:'p1', qty:6, status:'Annulée' }
  ]);
  assert.equal(helpers.reservedForProduct('p1'),6);
});

test('excluding the order being delivered leaves only competing reservations', () => {
  reset([{id:'p1',name:'Pintade',stock:10}],[
    {id:'a',productId:'p1',qty:4,status:'Prête'},
    {id:'b',productId:'p1',qty:3,status:'Confirmée'}
  ]);
  assert.equal(helpers.reservedForProduct('p1','a'),3);
  assert.equal(product.stock-helpers.reservedForProduct('p1','a'),7);
});

test('invalid quantities never inflate the reserved-stock total', () => {
  reset([product],[
    {id:'a',productId:'p1',qty:2,status:'Confirmée'},
    {id:'b',productId:'p1',qty:0,status:'Prête'},
    {id:'c',productId:'p1',qty:-5,status:'Prête'},
    {id:'d',productId:'p1',qty:1.5,status:'Prête'},
    {id:'e',productId:'p1',qty:'NaN',status:'Prête'}
  ]);
  assert.equal(helpers.reservedForProduct('p1'),2);
});

test('reservation sum overflow is reported as invalid, not as free stock', () => {
  reset([{id:'p1',name:'Pintade',stock:Number.MAX_SAFE_INTEGER}],[
    {id:'a',productId:'p1',qty:Number.MAX_SAFE_INTEGER,status:'Confirmée'},
    {id:'b',productId:'p1',qty:Number.MAX_SAFE_INTEGER,status:'Prête'}
  ]);
  assert.ok(Number.isNaN(helpers.reservedForProduct('p1')));
  assert.equal(helpers.productAvailability(db.products[0]).valid,false);
});

test('legacy product-name resolution succeeds only when the name is unique', () => {
  reset([product],[]);
  assert.equal(helpers.orderProduct({product:'Pintade'}).id,'p1');
  db.products=[product,{id:'p2',name:'Pintade',stock:5}];
  assert.equal(helpers.orderProduct({product:'Pintade'}),null);
});

test('confirmation reserves stock without decrementing physical stock', () => {
  const p={id:'p1',name:'Pintade',stock:5};
  reset([p],[
    {id:'other',productId:'p1',qty:2,status:'Confirmée'},
    {id:'target',productId:'p1',qty:3,status:'Reçue',total:18000}
  ]);
  applyOrderUpdate('target',{status:'Confirmée',paymentStatus:'À vérifier'});
  assert.equal(p.stock,5);
  assert.equal(db.orders.find(o=>o.id==='target').status,'Confirmée');
  assert.equal(helpers.reservedForProduct('p1'),5);
  assert.equal(saveCount,1);
});

test('confirmation is rejected when competing reservations leave insufficient stock', () => {
  const p={id:'p1',name:'Pintade',stock:5};
  reset([p],[
    {id:'other',productId:'p1',qty:3,status:'Confirmée'},
    {id:'target',productId:'p1',qty:3,status:'Reçue'}
  ]);
  const result=applyOrderUpdate('target',{status:'Confirmée',paymentStatus:'À vérifier'});
  assert.equal(result,false);
  assert.equal(p.stock,5);
  assert.equal(db.orders.find(o=>o.id==='target').status,'Reçue');
  assert.equal(helpers.reservedForProduct('p1'),3);
  assert.equal(saveCount,0);
  assert.match(alerts.join(' '),/Stock disponible insuffisant/);
});

test('delivery from Prête deducts physical stock once and records a delivered sale', () => {
  const p={id:'p1',name:'Pintade',stock:10};
  reset([p],[
    {id:'target',productId:'p1',customer:'Client',qty:4,total:32000,status:'Prête',paymentStatus:'À vérifier'},
    {id:'other',productId:'p1',qty:3,status:'Confirmée',total:21000,paymentStatus:'Payé'}
  ]);
  applyOrderUpdate('target',{status:'Livrée',paymentStatus:'Payé'});
  assert.equal(p.stock,6);
  const delivered=db.orders.find(o=>o.id==='target');
  assert.equal(delivered.status,'Livrée');
  assert.equal(delivered.deliveredAt,'2026-12-18');
  assert.equal(helpers.reservedForProduct('p1'),3);
  assert.deepEqual(JSON.parse(JSON.stringify(helpers.orderSalesSummary())),{valid:true,count:1,total:32000,paid:32000});
  applyOrderUpdate('target',{status:'Livrée',paymentStatus:'Payé'});
  assert.equal(p.stock,6,'reopening the delivered state must not deduct stock twice');
  assert.equal(helpers.orderSalesSummary().count,1);
  assert.equal(saveCount,2);
  assert.equal(db.finance.length,0,'the order sale summary must not silently duplicate a manual finance entry');
});

test('received and cancelled orders cannot be delivered directly', () => {
  for (const status of ['Reçue','Annulée']) {
    const p={id:'p1',name:'Pintade',stock:8};
    reset([p],[{id:'target',productId:'p1',qty:2,total:10000,status,paymentStatus:'À vérifier'}]);
    const result=applyOrderUpdate('target',{status:'Livrée',paymentStatus:'Payé'});
    assert.equal(result,false);
    assert.equal(p.stock,8);
    assert.equal(db.orders[0].status,status);
    assert.equal(saveCount,0);
  }
});

test('a refused or refunded payment cannot accompany a first delivery', () => {
  for (const paymentStatus of ['Refusé','Remboursé']) {
    const p={id:'p1',name:'Pintade',stock:8};
    reset([p],[{id:'target',productId:'p1',qty:2,total:10000,status:'Prête',paymentStatus:'À vérifier'}]);
    const result=applyOrderUpdate('target',{status:'Livrée',paymentStatus});
    assert.equal(result,false);
    assert.equal(p.stock,8);
    assert.equal(db.orders[0].status,'Prête');
    assert.equal(saveCount,0);
  }
});

test('delivered orders cannot be reopened or deleted from the sales history', () => {
  reset([{id:'p1',name:'Pintade',stock:6}],[{id:'target',productId:'p1',qty:4,total:32000,status:'Livrée',paymentStatus:'Payé'}]);
  const result=applyOrderUpdate('target',{status:'Annulée',paymentStatus:'Remboursé'});
  assert.equal(result,false);
  assert.match(html,/order&&order\.status==='Livrée'.*ne peut pas être supprimée/s);
  assert.equal(db.orders.length,1);
});

test('product stock edits cannot go below active reservations', () => {
  assert.match(html,/!Number\.isSafeInteger\(stock\).*stock<reserved/);
});

test('product display exposes inconsistent available stock instead of clamping it to zero', () => {
  assert.match(html,/Disponible : \$\{state\.valid\?state\.available:'Incohérent'\}/);
  assert.doesNotMatch(html,/Math\.max\(0,Number\(p\.stock\)-reservedForProduct/);
});

test('delivered order sales summary separates delivered amount from paid amount', () => {
  reset([{id:'p1',name:'Pintade',stock:10}],[
    {id:'a',productId:'p1',qty:2,total:20000,status:'Livrée',paymentStatus:'Payé'},
    {id:'b',productId:'p1',qty:1,total:10000,status:'Livrée',paymentStatus:'À vérifier'},
    {id:'c',productId:'p1',qty:1,total:10000,status:'Annulée',paymentStatus:'Remboursé'}
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(helpers.orderSalesSummary())),{valid:true,count:2,total:30000,paid:20000});
});
