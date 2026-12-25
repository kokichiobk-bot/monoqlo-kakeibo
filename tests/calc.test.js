// 計算部分のテスト： node tests/calc.test.js
const K = require('../app.js'); const assert = require('assert');
const s = K.newState(new Date(2027, 0, 10));
assert.equal(s.current, '2027-01'); const m = s.months['2027-01'];
assert.deepEqual(m.cats.map(c => c.name), ['食費','日用品','交際費','趣味','美容','交通','その他']);
let r = K.summarize(m); assert.equal(r.available, 0);
m.income.push({id:'i1',name:'給料',amount:250000});
m.fixed.push({id:'f1',name:'家賃',amount:80000,paid:false},{id:'f2',name:'スマホ',amount:5000,paid:true});
m.savings = 20000; m.cats[0].budget = 40000;
m.purchases.push({id:'p1',date:'2027-01-05',catId:m.cats[0].id,amount:1200},{id:'p2',date:'2027-01-06',catId:m.cats[0].id,amount:800});
r = K.summarize(m);
assert.equal(r.remain, 250000-5000-2000);            // 家計の残り
assert.equal(r.available, 243000-80000-20000);       // 今月あと使える
assert.equal(r.cats[0].used, 2000); assert.equal(r.cats[0].left, 38000);
m.fixed[0].paid = true; r = K.summarize(m);
assert.equal(r.available, 250000-85000-2000-20000);  // ✓を入れても「あと使える」は同じ
m.purchases.push({id:'p3',date:'2027-01-07',catId:'gone',amount:500}); r = K.summarize(m);
assert.equal(r.cats.at(-1).name, '未分類'); assert.equal(r.cats.at(-1).used, 500);
const n = K.copyMonth(m);
assert.equal(n.purchases.length, 0); assert.ok(n.fixed.every(f => !f.paid));
assert.equal(n.income[0].amount, 250000); assert.equal(n.cats[0].budget, 40000); assert.equal(n.savings, 20000);
assert.equal(K.addMonth('2027-12', 1), '2028-01'); assert.equal(K.addMonth('2027-01', -1), '2026-12');
assert.equal(K.daysInMonth('2028-02'), 29);
assert.equal(K.toInt('¥1,234'), 1234);
const back = K.normalize(JSON.parse(JSON.stringify(s))); assert.ok(K.validate(back));
assert.ok(!K.validate({months:{x:{}}}));
const csv = K.toCSV(s); assert.ok(csv.startsWith('﻿月,日付')); assert.ok(csv.includes('2027-01-05,食費,,1200'));
console.log('すべてOK');
