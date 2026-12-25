/* 月の家計簿（PWA）
   データはこの端末の localStorage だけに保存。サーバーには何も送らない。
   計算部分（Kakeibo.*）は node からも読み込んでテストできる。 */
'use strict';

const Kakeibo = (() => {
  const KEY = 'kakeibo-app-v1';
  const PALETTE = ['#F28B82', '#F6B44A', '#5FBF8F', '#5BC0DE', '#7FA3F0', '#B48BEA', '#F08FC0', '#C9A27E'];
  const DEFAULT_CATS = ['食費', '日用品', '交際費', '趣味', '美容', '交通', 'その他'];

  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  const pad = n => String(n).padStart(2, '0');
  const ymOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1);
  const dateStr = d => ymOf(d) + '-' + pad(d.getDate());
  const addMonth = (ym, n) => {
    const [y, m] = ym.split('-').map(Number);
    const t = y * 12 + (m - 1) + n;
    return Math.floor(t / 12) + '-' + pad((t % 12) + 1);
  };
  const daysInMonth = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const ymLabel = ym => { const [y, m] = ym.split('-').map(Number); return `${y}年${m}月`; };
  const toInt = v => { const n = Math.round(Number(String(v ?? '').replace(/[^\d.-]/g, ''))); return Number.isFinite(n) ? n : 0; };

  function emptyMonth() {
    return {
      income: [], fixed: [], savings: 0, rules: [], purchases: [],
      cats: DEFAULT_CATS.map((name, i) => ({ id: uid(), name, budget: 0, color: PALETTE[i % PALETTE.length] })),
    };
  }
  function newState(today = new Date()) {
    const ym = ymOf(today);
    return { v: 1, current: ym, onboarded: false, months: { [ym]: emptyMonth() } };
  }
  // 前の月から新しい月を作る：収入・固定費・予算・貯金・ルールをコピー、✓と買い物はリセット
  function copyMonth(src) {
    return {
      income: src.income.map(x => ({ ...x, id: uid() })),
      fixed: src.fixed.map(x => ({ ...x, id: uid(), paid: false })),
      cats: src.cats.map(c => ({ ...c })),   // カテゴリIDはそのまま（月をまたいで同じカテゴリ）
      savings: src.savings || 0,
      rules: src.rules.map(r => ({ ...r, id: uid(), done: false })),
      purchases: [],
    };
  }
  const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);

  // 「今月の家計」の計算（スプレッドシート版と同じ式）
  function summarize(m) {
    const income = sum(m.income, x => x.amount);
    const paidFixed = sum(m.fixed.filter(f => f.paid), x => x.amount);
    const unpaidFixed = sum(m.fixed.filter(f => !f.paid), x => x.amount);
    const spent = sum(m.purchases, x => x.amount);
    const savings = Number(m.savings) || 0;
    const remain = income - paidFixed - spent;            // 家計の残り
    const available = remain - unpaidFixed - savings;     // 今月あと使える
    const ids = new Set(m.cats.map(c => c.id));
    const cats = m.cats.map(c => {
      const used = sum(m.purchases.filter(p => p.catId === c.id), p => p.amount);
      return { ...c, used, left: (Number(c.budget) || 0) - used };
    });
    const orphan = m.purchases.filter(p => !ids.has(p.catId));
    if (orphan.length) {
      const used = sum(orphan, p => p.amount);
      cats.push({ id: '__none', name: '未分類', budget: 0, color: '#9AA0AA', used, left: -used });
    }
    const budgetTotal = sum(m.cats, c => c.budget);
    return { income, paidFixed, unpaidFixed, spent, savings, remain, available, cats, budgetTotal };
  }

  function validate(s) {
    if (!s || typeof s !== 'object' || !s.months || typeof s.months !== 'object') return false;
    for (const [ym, m] of Object.entries(s.months)) {
      if (!/^\d{4}-\d{2}$/.test(ym)) return false;
      for (const k of ['income', 'fixed', 'cats', 'purchases', 'rules']) if (!Array.isArray(m[k])) return false;
    }
    return true;
  }
  function normalize(s) {
    if (!s.current || !s.months[s.current]) s.current = Object.keys(s.months).sort().pop();
    for (const m of Object.values(s.months)) {
      m.savings = toInt(m.savings);
      m.income.forEach(x => { x.id ||= uid(); x.amount = toInt(x.amount); });
      m.fixed.forEach(x => { x.id ||= uid(); x.amount = toInt(x.amount); x.paid = !!x.paid; });
      m.cats.forEach((c, i) => { c.id ||= uid(); c.budget = toInt(c.budget); c.color ||= PALETTE[i % PALETTE.length]; });
      m.purchases.forEach(p => { p.id ||= uid(); p.amount = toInt(p.amount); });
      m.rules.forEach(r => { r.id ||= uid(); r.done = !!r.done; });
    }
    s.v = 1;
    return s;
  }

  const csvCell = v => { const t = String(v ?? ''); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  function toCSV(s) {
    const lines = [['月', '日付', 'カテゴリ', '内容', '金額']];
    for (const ym of Object.keys(s.months).sort()) {
      const m = s.months[ym];
      const name = id => (m.cats.find(c => c.id === id) || {}).name || '未分類';
      [...m.purchases].sort((a, b) => a.date.localeCompare(b.date))
        .forEach(p => lines.push([ymLabel(ym), p.date, name(p.catId), p.memo || '', p.amount]));
    }
    return '﻿' + lines.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function toSummaryCSV(s) {
    const lines = [['月', '収入', '払った固定費', '使ったお金', '家計の残り', 'まだ払っていない固定費', '貯金', '今月あと使える']];
    for (const ym of Object.keys(s.months).sort()) {
      const r = summarize(s.months[ym]);
      lines.push([ymLabel(ym), r.income, r.paidFixed, r.spent, r.remain, r.unpaidFixed, r.savings, r.available]);
    }
    return '﻿' + lines.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  return { KEY, PALETTE, DEFAULT_CATS, uid, ymOf, dateStr, addMonth, daysInMonth, ymLabel, toInt,
    emptyMonth, newState, copyMonth, summarize, validate, normalize, toCSV, toSummaryCSV };
})();

if (typeof module !== 'undefined') module.exports = Kakeibo;

/* ===================== 画面 ===================== */
if (typeof document !== 'undefined') (() => {
  const K = Kakeibo;
  const $ = s => document.querySelector(s);
  const app = $('#app'), sheet = $('#sheet'), overlay = $('#overlay');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const yen = n => (n < 0 ? '−¥' : '¥') + Math.abs(Math.round(n)).toLocaleString('ja-JP');

  let S;
  try { const raw = localStorage.getItem(K.KEY); S = raw ? JSON.parse(raw) : null; } catch (e) { S = null; }
  S = S && K.validate(S) ? K.normalize(S) : K.newState();
  const save = () => { try { localStorage.setItem(K.KEY, JSON.stringify(S)); } catch (e) { toast('保存できませんでした（容量や設定を確認してください）'); } };
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const M = () => S.months[S.current];
  const todayYM = () => K.ymOf(new Date());

  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  /* ---------- リング（SVG） ---------- */
  function ringSVG(c) {
    const r = 34, C = 2 * Math.PI * r;
    const budget = Number(c.budget) || 0;
    const ratio = budget > 0 ? Math.min(c.used / budget, 1) : (c.used > 0 ? 1 : 0);
    const over = c.left < 0;
    const color = over ? 'var(--bad)' : c.color;
    const pct = budget > 0 ? Math.round(c.used / budget * 100) + '%' : (c.used > 0 ? '—' : '0%');
    return `<svg viewBox="0 0 84 84" aria-hidden="true">
      <circle cx="42" cy="42" r="${r}" fill="none" stroke="var(--track)" stroke-width="10"/>
      <circle class="arc" cx="42" cy="42" r="${r}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"
        stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${(C * (1 - ratio)).toFixed(2)}" transform="rotate(-90 42 42)"
        ${ratio === 0 ? 'stroke-opacity="0"' : ''}/>
      <text x="42" y="47" text-anchor="middle">${pct}</text></svg>`;
  }

  /* ---------- メイン画面 ---------- */
  function render() {
    const m = M(), r = K.summarize(m);
    $('#monthLabel').textContent = K.ymLabel(S.current);
    let perday = '';
    if (S.current === todayYM() && r.income > 0) {
      const left = K.daysInMonth(S.current) - new Date().getDate() + 1;
      perday = `<div class="perday num">のこり${left}日 ・ 1日あたり ${yen(Math.floor(r.available / left))}</div>`;
    }
    const parts = [];

    if (!S.onboarded) {
      parts.push(`<section class="card welcome">
        <h2>はじめての設定</h2>
        <p>収入 → 固定費 → 使うお金の予算 の順に入れるだけ（1分くらい）。あとから設定でいつでも直せます。</p>
        <button class="btn block" data-act="wizard">はじめる</button></section>`);
    } else if (S.current !== todayYM() && !S.months[todayYM()] && todayYM() > S.current) {
      parts.push(`<section class="card banner"><p>${K.ymLabel(todayYM())}になりました。新しい月を始めますか？</p>
        <button class="btn" data-act="newmonth" data-ym="${todayYM()}">始める</button></section>`);
    }

    parts.push(`<section class="hero">
      <div class="label">今月あと使える</div>
      <div class="big num ${r.available < 0 ? 'minus' : ''}" id="available">${yen(r.available)}</div>
      ${perday}
      <details><summary>計算のうちわけ</summary>
        <table class="calc num">
          <tr><td>収入</td><td>${yen(r.income)}</td></tr>
          <tr><td>払った固定費</td><td>${yen(-r.paidFixed)}</td></tr>
          <tr><td>使ったお金</td><td>${yen(-r.spent)}</td></tr>
          <tr class="total"><td>家計の残り</td><td>${yen(r.remain)}</td></tr>
          <tr><td>まだ払っていない固定費</td><td>${yen(-r.unpaidFixed)}</td></tr>
          <tr><td>貯金する</td><td>${yen(-r.savings)}</td></tr>
          <tr class="total"><td>今月あと使える</td><td>${yen(r.available)}</td></tr>
        </table></details></section>`);

    parts.push(`<section class="card"><h2>使うお金の予算 <small class="num">使った ${yen(r.spent)} / 予算 ${yen(r.budgetTotal)}</small></h2>
      ${r.cats.length ? `<div class="rings">${r.cats.map(c => `
        <button class="ring" data-act="addcat" data-cat="${esc(c.id)}" aria-label="${esc(c.name)} 使った${yen(c.used)} 残り${yen(c.left)}">
          ${ringSVG(c)}<div class="name">${esc(c.name)}</div>
          <div class="left num ${c.left < 0 ? 'over' : ''}">${c.budget > 0 || c.used > 0 ? (c.left < 0 ? yen(-c.left) + ' オーバー' : 'のこり ' + yen(c.left)) : '予算なし'}</div>
        </button>`).join('')}</div>` : '<p class="empty">カテゴリがありません。設定から追加してください。</p>'}
    </section>`);

    parts.push(`<section class="card"><h2>固定費 <small class="num">まだ ${yen(r.unpaidFixed)}</small></h2>
      ${m.fixed.length ? `<ul class="list">${m.fixed.map(f => `<li>
        <button class="row ${f.paid ? 'done' : ''}" data-act="paid" data-id="${esc(f.id)}" aria-pressed="${f.paid}">
          <span class="check">✓</span><span class="t">${esc(f.name || '（名前なし）')}${f.memo ? `<span class="memo">${esc(f.memo)}</span>` : ''}</span>
          <span class="amt num">${yen(f.amount)}</span></button></li>`).join('')}</ul>
        <p class="note">払ったらタップして ✓ 。</p>`
        : '<p class="empty">家賃・スマホ代・サブスクなど、毎月決まって出ていくお金を設定から入れましょう。</p>'}
    </section>`);

    const ps = [...m.purchases].sort((a, b) => b.date.localeCompare(a.date) || (b.t || 0) - (a.t || 0));
    const catOf = id => m.cats.find(c => c.id === id) || { name: '未分類', color: '#9AA0AA' };
    parts.push(`<section class="card"><h2>買い物メモ <small class="num">${ps.length}件</small></h2>
      ${ps.length ? `<ul class="list">${ps.map(p => { const c = catOf(p.catId); return `<li>
        <button class="row" data-act="editp" data-id="${esc(p.id)}">
          <span class="pdate num">${Number(p.date.slice(5, 7))}/${Number(p.date.slice(8, 10))}</span>
          <span class="dot" style="background:${esc(c.color)}"></span>
          <span class="t">${esc(c.name)}${p.memo ? `<span class="memo">${esc(p.memo)}</span>` : ''}</span>
          <span class="amt num">${yen(p.amount)}</span></button></li>`; }).join('')}</ul>`
        : '<p class="empty">下の ＋ から、金額 → カテゴリ → 保存 の3タップで追加できます。</p>'}
    </section>`);

    if (m.rules.length) {
      const done = m.rules.filter(x => x.done).length;
      parts.push(`<section class="card"><h2>お金のルール <small>${done}/${m.rules.length} 守れた</small></h2>
        <ul class="list">${m.rules.map(x => `<li><button class="row ${x.done ? 'done' : ''}" data-act="rule" data-id="${esc(x.id)}" aria-pressed="${x.done}">
          <span class="check">✓</span><span class="t">${esc(x.text)}</span></button></li>`).join('')}</ul></section>`);
    }
    app.innerHTML = parts.join('');
  }

  /* ---------- シート共通 ---------- */
  let sheetMode = null;
  function openSheet(html, mode) {
    sheetMode = mode; sheet.innerHTML = '<div class="grab"></div>' + html;
    sheet.hidden = false; overlay.hidden = false; document.body.style.overflow = 'hidden';
  }
  function closeSheet() {
    sheet.hidden = true; overlay.hidden = true; sheet.innerHTML = ''; sheetMode = null;
    document.body.style.overflow = ''; render();
  }
  overlay.addEventListener('click', closeSheet);

  /* ---------- 買い物を追加（テンキー） ---------- */
  let entry = null;
  function defaultDate() {
    if (S.current === todayYM()) return K.dateStr(new Date());
    return S.current + (S.current < todayYM() ? '-' + K.daysInMonth(S.current) : '-01');
  }
  function openEntry(p, catId) {
    entry = p ? { id: p.id, amount: String(p.amount), catId: p.catId, date: p.date, memo: p.memo || '' }
      : { id: null, amount: '', catId: catId || null, date: defaultDate(), memo: '' };
    openSheet('', 'entry'); drawEntry();
  }
  function drawEntry() {
    const m = M(), amt = K.toInt(entry.amount);
    const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', '⌫'];
    sheet.innerHTML = `<div class="grab"></div>
      <div class="head"><h3>${entry.id ? '買い物を直す' : '買い物を追加'}</h3><button class="close" data-act="close" aria-label="閉じる">✕</button></div>
      <div class="amountview num ${amt ? '' : 'zero'}" id="amountview">${yen(amt)}</div>
      <div class="keypad">${keys.map(k => `<button class="key" data-key="${k}" aria-label="${k === '⌫' ? '1文字消す' : k}">${k}</button>`).join('')}</div>
      <div class="cats">${m.cats.map(c => `<button class="cat ${entry.catId === c.id ? 'on' : ''}" data-act="pick" data-cat="${esc(c.id)}" aria-pressed="${entry.catId === c.id}">
        <span class="dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</button>`).join('')}</div>
      <div class="extra"><input type="date" id="pdate" value="${esc(entry.date)}" aria-label="日付">
        <input type="text" id="pmemo" value="${esc(entry.memo)}" placeholder="内容（なくてOK）" aria-label="内容" maxlength="40"></div>
      <button class="btn block" data-act="savep" id="savep" ${amt > 0 && entry.catId ? '' : 'disabled'}>保存</button>
      ${entry.id ? '<div class="btnrow"><button class="btn danger" data-act="delp">この買い物を消す</button></div>' : ''}`;
  }
  function updateEntryView() {
    const amt = K.toInt(entry.amount), v = $('#amountview');
    v.textContent = yen(amt); v.classList.toggle('zero', !amt);
    $('#savep').disabled = !(amt > 0 && entry.catId);
  }
  function saveEntry() {
    const m = M(), amt = K.toInt(entry.amount);
    if (!(amt > 0 && entry.catId)) return;
    entry.date = $('#pdate').value || defaultDate(); entry.memo = $('#pmemo').value.trim();
    const ym = entry.date.slice(0, 7);
    const target = S.months[ym] || m;  // 日付が別の月なら、その月があればそちらへ
    if (entry.id) {
      const i = m.purchases.findIndex(p => p.id === entry.id);
      if (i >= 0) m.purchases.splice(i, 1);
    }
    target.purchases.push({ id: entry.id || K.uid(), date: entry.date, catId: entry.catId, memo: entry.memo, amount: amt, t: Date.now() });
    save(); closeSheet();
    toast(target === m ? `${yen(amt)} を記録しました` : `${K.ymLabel(ym)}に記録しました`);
  }

  /* ---------- 月の切り替え ---------- */
  function goMonth(ym) {
    if (S.months[ym]) { S.current = ym; save(); render(); window.scrollTo(0, 0); return; }
    const src = S.months[S.current];
    openSheet(`<div class="head"><h3>${K.ymLabel(ym)}を作りますか？</h3><button class="close" data-act="close" aria-label="閉じる">✕</button></div>
      <p>${K.ymLabel(S.current)}の <b>収入・固定費・予算・貯金・ルール</b> をコピーして新しい月を作ります。固定費の ✓ と買い物メモは空になります。</p>
      <button class="btn block" data-act="mkmonth" data-ym="${ym}" data-copy="1">コピーして作る</button>
      <div class="btnrow"><button class="btn sub" data-act="mkmonth" data-ym="${ym}" data-copy="0">空で作る</button>
      <button class="btn sub" data-act="close">やめる</button></div>`, 'month');
  }
  function makeMonth(ym, copy) {
    const src = S.months[S.current];
    S.months[ym] = copy && src ? K.copyMonth(src) : K.emptyMonth();
    if (!copy && src) S.months[ym].cats = src.cats.map(c => ({ ...c, budget: 0 }));
    S.current = ym; save(); closeSheet(); window.scrollTo(0, 0);
    toast(`${K.ymLabel(ym)}を作りました`);
  }

  /* ---------- 設定 ---------- */
  const STEPS = ['income', 'fixed', 'cats', 'savings'];
  let wiz = null; // ウィザードの段階（null＝通常の設定）
  function secIncome(m) {
    return `<div class="sec"><h4>収入</h4><p class="hint">給料・副業など、この月に入るお金。</p>
      ${m.income.map(x => `<div class="field"><input class="n" data-list="income" data-id="${esc(x.id)}" data-k="name" value="${esc(x.name)}" placeholder="給料など" aria-label="収入の項目">
        <input class="a num" data-list="income" data-id="${esc(x.id)}" data-k="amount" value="${x.amount || ''}" inputmode="numeric" placeholder="0" aria-label="金額">
        <button class="del" data-act="del" data-list="income" data-id="${esc(x.id)}" aria-label="消す">✕</button></div>`).join('')}
      <button class="addbtn" data-act="add" data-list="income">＋ 収入を追加</button>
      <div class="sectotal num">合計 ${yen(K.summarize(m).income)}</div></div>`;
  }
  function secFixed(m) {
    return `<div class="sec"><h4>固定費</h4><p class="hint">家賃・スマホ代・保険・サブスク・ローンなど、毎月決まって出ていくお金。</p>
      ${m.fixed.map(x => `<div class="field"><input class="n" data-list="fixed" data-id="${esc(x.id)}" data-k="name" value="${esc(x.name)}" placeholder="家賃など" aria-label="固定費の項目">
        <input class="a num" data-list="fixed" data-id="${esc(x.id)}" data-k="amount" value="${x.amount || ''}" inputmode="numeric" placeholder="0" aria-label="金額">
        <button class="del" data-act="del" data-list="fixed" data-id="${esc(x.id)}" aria-label="消す">✕</button></div>`).join('')}
      <button class="addbtn" data-act="add" data-list="fixed">＋ 固定費を追加</button>
      <div class="sectotal num">合計 ${yen(K.summarize(m).paidFixed + K.summarize(m).unpaidFixed)}</div></div>`;
  }
  function secCats(m) {
    return `<div class="sec"><h4>使うお金の予算（カテゴリ）</h4><p class="hint">食費・日用品など、やりくりするお金の上限。0円でもOK（リングは記録だけになります）。丸をタップで色を変えられます。</p>
      ${m.cats.map(c => `<div class="field"><button class="swatch" style="background:${esc(c.color)}" data-act="color" data-id="${esc(c.id)}" aria-label="色を変える"></button>
        <input class="n" data-list="cats" data-id="${esc(c.id)}" data-k="name" value="${esc(c.name)}" placeholder="カテゴリ名" aria-label="カテゴリ名">
        <input class="a num" data-list="cats" data-id="${esc(c.id)}" data-k="budget" value="${c.budget || ''}" inputmode="numeric" placeholder="0" aria-label="予算">
        <button class="del" data-act="del" data-list="cats" data-id="${esc(c.id)}" aria-label="消す">✕</button></div>`).join('')}
      <button class="addbtn" data-act="add" data-list="cats">＋ カテゴリを追加</button>
      <div class="sectotal num">予算の合計 ${yen(K.summarize(m).budgetTotal)}</div></div>`;
  }
  function secSavings(m) {
    return `<div class="sec"><h4>貯金する</h4><p class="hint">先に取っておく金額。「今月あと使える」から引かれます。</p>
      <div class="field"><input class="n" value="今月の貯金" disabled aria-hidden="true">
      <input class="a num" data-k="savings" value="${m.savings || ''}" inputmode="numeric" placeholder="0" aria-label="貯金する金額"></div></div>`;
  }
  function secRules(m) {
    return `<div class="sec"><h4>お金のルール</h4><p class="hint">自分との約束。守れたらメイン画面で ✓（毎月リセット）。</p>
      ${m.rules.map(x => `<div class="field"><input class="n" data-list="rules" data-id="${esc(x.id)}" data-k="text" value="${esc(x.text)}" placeholder="例：コンビニは週2回まで" aria-label="ルール">
        <button class="del" data-act="del" data-list="rules" data-id="${esc(x.id)}" aria-label="消す">✕</button></div>`).join('')}
      <button class="addbtn" data-act="add" data-list="rules">＋ ルールを追加</button></div>`;
  }
  function secData() {
    const theme = document.documentElement.dataset.theme || 'auto';
    return `<div class="sec"><h4>画面の色</h4><div class="seg">
        ${[['auto', '自動'], ['light', 'ライト'], ['dark', 'ダーク']].map(([k, l]) => `<button data-act="theme" data-theme="${k}" class="${theme === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="sec"><h4>バックアップ</h4><p class="hint">データはこのスマホの中だけにあります。機種変更やブラウザのデータ削除の前に書き出してください。</p>
        <button class="btn block" data-act="export">バックアップを書き出す（JSON）</button>
        <div class="btnrow"><button class="btn sub" data-act="import">読み込む</button><button class="btn sub" data-act="csv">CSVで書き出す</button></div>
        <p class="note">CSVは買い物メモ全件と月ごとのまとめの2ファイル。Excel・Googleスプレッドシートで開けます。</p></div>
      <div class="sec"><h4>この月を消す</h4><button class="btn danger block" data-act="delmonth">${K.ymLabel(S.current)}のデータを消す</button></div>
      <p class="note">月の家計簿 v1 ・ データは外部に送信されません。</p>`;
  }
  function openSettings(step) {
    wiz = step ?? null; openSheet('', 'settings'); drawSettings();
  }
  function drawSettings() {
    const m = M(), top = sheet.scrollTop;
    let body;
    if (wiz !== null) {
      const s = STEPS[wiz];
      body = `<div class="steps">${STEPS.map((_, i) => `<span class="${i <= wiz ? 'on' : ''}"></span>`).join('')}</div>
        ${{ income: secIncome, fixed: secFixed, cats: secCats, savings: secSavings }[s](m)}
        <div class="btnrow">${wiz > 0 ? '<button class="btn sub" data-act="wprev">もどる</button>' : ''}
        <button class="btn" data-act="wnext">${wiz === STEPS.length - 1 ? '完了' : '次へ'}</button></div>`;
    } else {
      body = secIncome(m) + secFixed(m) + secCats(m) + secSavings(m) + secRules(m) + secData();
    }
    sheet.innerHTML = `<div class="grab"></div>
      <div class="head"><h3>${wiz !== null ? 'はじめての設定' : '設定（' + K.ymLabel(S.current) + '）'}</h3><button class="close" data-act="close" aria-label="閉じる">✕</button></div>
      ${wiz === null ? '<p class="note">ここで変えるのはこの月の内容です。新しい月を作るとコピーされます。</p>' : ''}${body}`;
    sheet.scrollTop = top;
  }
  function onSettingsInput(t) {
    const m = M();
    if (t.dataset.k === 'savings') { m.savings = K.toInt(t.value); save(); return; }
    const list = m[t.dataset.list]; if (!list) return;
    const item = list.find(x => x.id === t.dataset.id); if (!item) return;
    const k = t.dataset.k;
    item[k] = (k === 'amount' || k === 'budget') ? K.toInt(t.value) : t.value;
    save();
    const tot = t.closest('.sec') && t.closest('.sec').querySelector('.sectotal');
    if (tot) {
      const r = K.summarize(m);
      tot.textContent = t.dataset.list === 'income' ? `合計 ${yen(r.income)}` : t.dataset.list === 'fixed' ? `合計 ${yen(r.paidFixed + r.unpaidFixed)}` : `予算の合計 ${yen(r.budgetTotal)}`;
    }
  }

  /* ---------- 書き出し・読み込み ---------- */
  async function download(name, text, type) {
    const blob = new Blob([text], { type });
    try {
      const file = new File([blob], name, { type });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|Android/.test(navigator.userAgent)) {
        await navigator.share({ files: [file], title: name }); return;
      }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const stamp = () => K.dateStr(new Date()).replace(/-/g, '');
  $('#importFile').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!K.validate(data)) throw new Error('bad');
      const n = Object.keys(data.months).length;
      if (!confirm(`バックアップ（${n}か月分）を読み込みます。いまのデータは置きかわります。よろしいですか？`)) return;
      S = K.normalize(data); S.onboarded = true; save(); closeSheet(); toast('読み込みました');
    } catch (err) { alert('このファイルは読み込めませんでした（家計簿のバックアップJSONを選んでください）'); }
  });

  /* ---------- タップの処理 ---------- */
  document.addEventListener('click', e => {
    const key = e.target.closest('[data-key]');
    if (key && entry) {
      const k = key.dataset.key;
      if (k === '⌫') entry.amount = entry.amount.slice(0, -1);
      else if (entry.amount.length < 9) entry.amount = (entry.amount + k).replace(/^0+/, '');
      updateEntryView(); return;
    }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act, m = M();
    switch (act) {
      case 'close': closeSheet(); break;
      case 'wizard': openSettings(0); break;
      case 'newmonth': goMonth(b.dataset.ym); break;
      case 'mkmonth': makeMonth(b.dataset.ym, b.dataset.copy === '1'); break;
      case 'paid': { const f = m.fixed.find(x => x.id === b.dataset.id); if (f) { f.paid = !f.paid; save(); render(); } break; }
      case 'rule': { const x = m.rules.find(y => y.id === b.dataset.id); if (x) { x.done = !x.done; save(); render(); } break; }
      case 'addcat': openEntry(null, b.dataset.cat === '__none' ? null : b.dataset.cat); break;
      case 'editp': { const p = m.purchases.find(x => x.id === b.dataset.id); if (p) openEntry(p); break; }
      case 'pick': entry.catId = b.dataset.cat;
        sheet.querySelectorAll('.cat').forEach(c => { const on = c.dataset.cat === entry.catId; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); });
        updateEntryView(); break;
      case 'savep': saveEntry(); break;
      case 'delp': if (confirm('この買い物を消しますか？')) {
        m.purchases = m.purchases.filter(p => p.id !== entry.id); save(); closeSheet(); toast('消しました'); } break;
      case 'add': {
        const L = b.dataset.list;
        const item = L === 'cats' ? { id: K.uid(), name: '', budget: 0, color: K.PALETTE[m.cats.length % K.PALETTE.length] }
          : L === 'rules' ? { id: K.uid(), text: '', done: false }
          : L === 'fixed' ? { id: K.uid(), name: '', amount: 0, paid: false, memo: '' } : { id: K.uid(), name: '', amount: 0 };
        m[L].push(item); save(); drawSettings();
        const inp = sheet.querySelector(`[data-id="${item.id}"]`); if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center' }); }
        break;
      }
      case 'del': {
        const L = b.dataset.list, id = b.dataset.id;
        if (L === 'cats') {
          const n = m.purchases.filter(p => p.catId === id).length;
          if (n && !confirm(`このカテゴリの買い物が${n}件あります。消すと「未分類」になります。よろしいですか？`)) break;
        }
        m[L] = m[L].filter(x => x.id !== id); save(); drawSettings(); break;
      }
      case 'color': {
        const c = m.cats.find(x => x.id === b.dataset.id); if (!c) break;
        c.color = K.PALETTE[(K.PALETTE.indexOf(c.color) + 1) % K.PALETTE.length]; save(); b.style.background = c.color; break;
      }
      case 'wprev': wiz = Math.max(0, wiz - 1); drawSettings(); sheet.scrollTop = 0; break;
      case 'wnext':
        if (wiz >= STEPS.length - 1) { S.onboarded = true; save(); wiz = null; closeSheet(); toast('設定できました。＋から買い物を記録しましょう'); }
        else { wiz++; drawSettings(); sheet.scrollTop = 0; }
        break;
      case 'theme': {
        const t = b.dataset.theme;
        if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
        try { localStorage.setItem('kakeibo-theme', t); } catch (_) {}
        drawSettings(); break;
      }
      case 'export': download(`kakeibo-backup-${stamp()}.json`, JSON.stringify(S, null, 1), 'application/json'); break;
      case 'import': $('#importFile').click(); break;
      case 'csv':
        download(`kakeibo-kaimono-${stamp()}.csv`, K.toCSV(S), 'text/csv');
        setTimeout(() => download(`kakeibo-matome-${stamp()}.csv`, K.toSummaryCSV(S), 'text/csv'), 600); break;
      case 'delmonth': {
        if (!confirm(`${K.ymLabel(S.current)}のデータ（買い物メモ含む）を消します。元に戻せません。`)) break;
        const keys = Object.keys(S.months);
        if (keys.length === 1) { S.months[S.current] = K.emptyMonth(); }
        else { delete S.months[S.current]; S.current = Object.keys(S.months).sort().pop(); }
        save(); closeSheet(); toast('消しました'); break;
      }
    }
  });
  document.addEventListener('input', e => { if (sheetMode === 'settings' && e.target.matches('input[data-k]')) onSettingsInput(e.target); });

  $('#fab').addEventListener('click', () => openEntry(null));
  $('#openSettings').addEventListener('click', () => openSettings(null));
  $('#prevMonth').addEventListener('click', () => goMonth(K.addMonth(S.current, -1)));
  $('#nextMonth').addEventListener('click', () => goMonth(K.addMonth(S.current, 1)));
  $('#monthLabel').addEventListener('click', () => { if (S.current !== todayYM()) goMonth(todayYM()); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !sheet.hidden) closeSheet();
    if (sheetMode === 'entry' && document.activeElement.tagName !== 'INPUT') {
      if (/^\d$/.test(e.key) && entry.amount.length < 9) { entry.amount = (entry.amount + e.key).replace(/^0+/, ''); updateEntryView(); }
      else if (e.key === 'Backspace') { entry.amount = entry.amount.slice(0, -1); updateEntryView(); }
      else if (e.key === 'Enter') saveEntry();
    }
  });
  window.addEventListener('storage', e => { if (e.key === K.KEY && e.newValue) { try { S = K.normalize(JSON.parse(e.newValue)); render(); } catch (_) {} } });

  try { const t = localStorage.getItem('kakeibo-theme'); if (t && t !== 'auto') document.documentElement.dataset.theme = t; } catch (_) {}
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
