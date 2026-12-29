import * as L from './lib.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const DEFAULTS = { repo: 'xuan150/wardrobe-data', model: 'google/gemini-3.8-flash' };
let cfg = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('cfg') || '{}') };
if (!cfg.model.includes('/')) cfg.model = `google/${cfg.model}`; // 以前直連 Gemini 時存的模型名稱
delete cfg.geminiKey;
let store = null, db = L.emptyDb(), sha = null;
let tagsOpen = false; // 風格分頁標籤管理區的收合狀態，重畫時保留，才不會編輯完就收起來

const ui = {
  tab: 'wardrobe',
  o: { picked: new Set(), season: L.seasonOf(), styleId: '', note: '', chat: null }, // 幫我搭
  b: { photos: [], note: '', chat: null }, // 該不該買
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  edit: null, // 編輯中的穿搭紀錄
  itemTags: null, // 單品編輯頁正在挑的標籤（Set）
  s: null, // 討論中的風格
};
const TITLES = { wardrobe: '衣櫃', outfit: '幫我搭', buy: '該不該買', log: '穿搭紀錄', style: '風格' };

// 線條圖示（24×24，顏色跟著文字）
const ICONS = {
  hanger: '<path d="M9.8 6.3a2.2 2.2 0 1 1 2.2 2.2v1.6"/><path d="M12 10.1 3.4 16.4c-.8.6-.4 1.8.6 1.8h16c1 0 1.4-1.2.6-1.8L12 10.1z"/>',
  wand: '<path d="M15.2 3.4l1.41 3.46 3.73.27-2.86 2.41.89 3.63-3.17-1.97-3.17 1.97.89-3.63-2.86-2.41 3.73-.27z"/><path d="M12.2 11.8 4.2 19.8"/><path d="M5.6 5v3M4.1 6.5h3"/><circle class="dot" cx="19.6" cy="17.6" r="1.1"/>',
  bag: '<path d="M5.6 8.5h12.8l-.9 10.4a2 2 0 0 1-2 1.8H8.5a2 2 0 0 1-2-1.8l-.9-10.4z"/><path d="M9 11V7.5a3 3 0 0 1 6 0V11"/>',
  calendar: '<rect x="3.8" y="5.2" width="16.4" height="15" rx="4"/><path d="M3.8 9.8h16.4M8.3 3.3v3.6M15.7 3.3v3.6"/><path d="M12 17.6s-2.7-1.5-2.7-3.2a1.35 1.35 0 0 1 2.7-.5 1.35 1.35 0 0 1 2.7.5c0 1.7-2.7 3.2-2.7 3.2z"/>',
  palette: '<path d="M12 3.6c-4.8 0-8.6 3.7-8.6 8.4s3.8 8.4 8.6 8.4c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2a1.7 1.7 0 0 1 1.2-2.9h2.1c2.4 0 4-1.8 4-4.1 0-3.8-3.8-6.9-8.6-6.9z"/><circle class="dot" cx="7.6" cy="11.6" r="1.2"/><circle class="dot" cx="9.7" cy="7.7" r="1.2"/><circle class="dot" cx="14.2" cy="7.5" r="1.2"/><circle class="dot" cx="16.9" cy="10.7" r="1.2"/>',
  sliders: '<path d="M4 7.5h8.3M16.7 7.5H20M4 16.5h3.3M11.7 16.5H20"/><circle cx="14.5" cy="7.5" r="2.2"/><circle cx="9.5" cy="16.5" r="2.2"/>',
  camera: '<path d="M4 9.2A2.2 2.2 0 0 1 6.2 7h1.6l1.4-2h5.6l1.4 2h1.6A2.2 2.2 0 0 1 20 9.2v8.6a2.2 2.2 0 0 1-2.2 2.2H6.2A2.2 2.2 0 0 1 4 17.8z"/><circle cx="12" cy="13.3" r="3.3"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><circle cx="9" cy="10" r="1.6"/><path d="m4 17 4.5-4.5 3.5 3.5 2.5-2.5 5.5 5"/>',
  left: '<path d="M14.5 6 8.5 12l6 6"/>',
  right: '<path d="m9.5 6 6 6-6 6"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.8 4.5v4.2h-4.2"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  close: '<path d="M7 7 17 17M17 7 7 17"/>',
};
const ic = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const TABS = [['wardrobe', 'hanger', '衣櫃'], ['outfit', 'wand', '幫我搭'], ['buy', 'bag', '該買嗎'], ['log', 'calendar', '紀錄'], ['style', 'palette', '風格']];
const byId = id => db.items.find(i => i.id === id);
const byStyle = id => db.styles.find(s => s.id === id);

// ---------- 照片 ----------

const blobs = new Map(), urls = new Map();
function photoBlob(path) {
  if (!blobs.has(path)) blobs.set(path, store.readBlob(path).catch(e => (blobs.delete(path), Promise.reject(e))));
  return blobs.get(path);
}
async function photoUrl(path) {
  if (!urls.has(path)) urls.set(path, URL.createObjectURL(await photoBlob(path)));
  return urls.get(path);
}
const blobToB64 = blob =>
  new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.split(',')[1]);
    r.onerror = fail;
    r.readAsDataURL(blob);
  });
const photoB64 = async path => blobToB64(await photoBlob(path));

// 縮到長邊 900px 的 JPEG，一張大約幾十 KB
async function compress(file, max = 900) {
  const src = URL.createObjectURL(file);
  try {
    const im = new Image();
    im.src = src;
    await im.decode();
    const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * k);
    c.height = Math.round(im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.75));
    return { blob, b64: await blobToB64(blob), url: URL.createObjectURL(blob) };
  } finally {
    URL.revokeObjectURL(src);
  }
}

// 照片從私人 repo 讀，要帶 token，所以捲到附近才載入
const io = new IntersectionObserver(
  entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      photoUrl(e.target.dataset.photo).then(u => (e.target.src = u), () => e.target.classList.add('broken'));
    }
  },
  { rootMargin: '300px' },
);
const hydrate = root => root.querySelectorAll('img[data-photo]').forEach(im => io.observe(im));
const img = (path, cls = '') => (path ? `<img class="${cls}" data-photo="${esc(path)}" alt="">` : `<div class="${cls} nophoto"></div>`);

// ---------- 存取 ----------

let chain = Promise.resolve();
function serial(fn) {
  // GitHub 同時寫入會互相衝突，一律排隊
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}
const save = msg => serial(async () => (sha = await store.writeJson('data.json', db, sha, msg)));
async function upload(photo) {
  const path = `photos/${L.uid()}.jpg`;
  await serial(() => store.writeFile(path, photo.b64, '新增照片'));
  blobs.set(path, Promise.resolve(photo.blob));
  return path;
}
async function connect() {
  const s = L.githubStore(cfg.ghToken, cfg.repo);
  await s.ping();
  const r = await s.readJson('data.json');
  store = s;
  db = { ...L.emptyDb(), ...(r?.data || {}) };
  if (!r?.data?.tags) db.tags = [...new Set(db.items.flatMap(i => i.tags || []))]; // 舊資料：把既有單品標籤收成集中清單
  sha = r?.sha || null;
  ui.o.styleId = (db.styles.find(x => x.primary) || db.styles[0])?.id || '';
}

// ---------- AI ----------

const ai = (system, contents, schema, opts) =>
  L.askAI({
    key: cfg.orKey, model: cfg.model, ...opts, system, contents, schema,
    log(e) {
      addLog(`AI ${e.model}`, `${e.status} ${e.msg}（${e.images} 張圖，${e.kb} KB）`);
      if (e.status !== 200) busyLabel('AI 忙線中，自動重試／換備用模型…');
    },
  });
// 幫我搭／該買嗎用這個模型（實測最會參考穿搭紀錄），其他功能用設定頁的模型；嫌慢就把 effort 改 'medium'
const ADVISOR = { model: 'openai/gpt-6.2-sol', effort: 'high' };
async function chatSend(chat, system, schema, parts, opts) {
  chat.contents.push({ role: 'user', parts });
  try {
    const { result, content } = await ai(system, chat.contents, schema, opts);
    chat.contents.push(content);
    return result;
  } catch (e) {
    chat.contents.pop();
    throw e;
  }
}
const turnOf = (kind, r) => {
  const { missing } = L.refSegments(r.reply, db.items);
  if (missing.length) addLog('AI 引用了不存在的單品', missing.map(id => '#' + id).join('、'));
  return kind === 'outfit'
    ? { text: r.reply, itemIds: L.validIds(r.itemIds, db.items) }
    : { text: r.reply, verdict: r.verdict, pairsWith: L.validIds(r.pairsWith, db.items), similar: L.validIds(r.similar, db.items) };
};

// ---------- 介面小工具 ----------

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = err ? 'err' : '';
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), err ? 8000 : 3500);
}
// 錯誤紀錄：手機上看不到 console，留最近 30 筆在右上角的設定裡
const logs = JSON.parse(localStorage.getItem('log') || '[]');
function addLog(what, msg) {
  logs.unshift({ t: new Date().toLocaleString('zh-TW', { hour12: false }), what, msg });
  logs.length = Math.min(logs.length, 30);
  localStorage.setItem('log', JSON.stringify(logs));
}

const busyLabel = s => ($('#busy span').textContent = s);
async function busy(label, fn) {
  busyLabel(label);
  $('#busy').hidden = false;
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    addLog(label, e.message || String(e));
    toast(e.message || String(e), true);
  } finally {
    $('#busy').hidden = true;
  }
}
// title 要先 esc 過
function sheet(title, html, barRight = '') {
  const s = $('#sheet');
  if (s.hidden) history.pushState({ sheet: 1 }, ''); // 留一筆紀錄，iPhone 左滑才能返回
  s.innerHTML = `<div class="sheet-bar"><button class="icon-btn" data-act="close" aria-label="返回">${ic('left')}</button><h2>${title}</h2>${barRight}</div><div class="sheet-body">${html}</div>`;
  s.hidden = false;
  hydrate(s);
}
function hideSheet() {
  $('#sheet').hidden = true;
  ui.edit = ui.s = null;
}
// 連同那筆紀錄一起退掉，返回鍵和左滑才會一致
function closeSheet() {
  hideSheet();
  if (history.state?.sheet) history.back();
}
// App 自己的確認框（取代系統的 confirm／prompt）；給 value 會多一個輸入框，按確定後從 $('#ask [name=v]') 讀
function ask(msg, { ok = '好', danger = false, value } = {}) {
  const d = $('#ask'), f = d.querySelector('form');
  f.querySelector('p').textContent = msg;
  Object.assign(f.elements.ok, { textContent: ok, className: `btn ${danger ? 'danger' : 'primary'}` });
  f.elements.v.hidden = value === undefined;
  d.classList.toggle('with-input', value !== undefined); // 有輸入框就貼齊上方，避開鍵盤
  f.elements.v.value = value ?? '';
  d.returnValue = '';
  d.showModal();
  if (value !== undefined) f.elements.v.focus();
  return new Promise(r => d.addEventListener('close', () => r(d.returnValue === 'ok'), { once: true }));
}
const toBottom = () => requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight));
// 底部輸入框隨內容長高，最多到畫面 40%
function grow(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(ta.scrollHeight + 2, innerHeight * 0.4)}px`;
}
function toggle(set, el) {
  const id = el.dataset.id;
  set.has(id) ? set.delete(id) : set.add(id);
  el.classList.toggle('on', set.has(id));
}
const chips = (list, cur, act) =>
  `<div class="chips">${list.map(c => `<button type="button" class="chip${c === cur ? ' on' : ''}" data-act="${act}" data-v="${c}">${c}</button>`).join('')}</div>`;
const thumbs = ids =>
  `<div class="strip">${ids.map(byId).filter(Boolean).map(i => `<button class="thumb" data-act="item" data-id="${i.id}">${img(i.photo)}<span>${esc(i.name)}</span></button>`).join('')}</div>`;

// 從衣櫃挑單品（類別篩選只切換顯示，不重畫，免得打到一半的字不見）
function picker(sel, act) {
  return `<div class="picker">${chips(['全部', ...L.CATS], '全部', 'pickfilter')}
  <div class="grid small">${
    [...db.items].reverse().map(i => `<button type="button" class="card${sel.has(i.id) ? ' on' : ''}" data-cat="${esc(i.category)}" data-act="${act}" data-id="${i.id}">${img(i.photo)}<span>${esc(i.name)}</span></button>`).join('') ||
    '<p class="hint">衣櫃裡還沒有單品。</p>'
  }</div></div>`;
}

// 表單裡只顯示「已選的」，每個右上角 ✕ 可移除；要加按「＋」開底部挑選器
const selectedItems = (set, rmAct) =>
  set.size
    ? `<div class="strip">${[...set].map(byId).filter(Boolean).map(i => `<div class="thumb">${img(i.photo)}<button class="x" data-act="${rmAct}" data-id="${i.id}">✕</button><span>${esc(i.name)}</span></div>`).join('')}</div>`
    : '<p class="hint">尚未加入單品。</p>';
const selectedTagsHtml = set =>
  set && set.size
    ? `<div class="tagwrap">${[...set].map(t => `<button type="button" class="chip sel" data-act="untag" data-v="${esc(t)}">${esc(t)}<i class="x">${ic('close')}</i></button>`).join('')}</div>`
    : '<p class="hint">尚未選標籤。</p>';

// 底部滑上來的挑選器：點選直接改 pick.set，再叫 pick.onChange 更新表單裡的「已選」區
let pick = null;
const tagsPickBody = () =>
  `<input data-pick-search autocomplete="off" placeholder="搜尋標籤…">
  <div class="tagwrap">${db.tags.map(t => `<button type="button" class="chip${pick.set.has(t) ? ' on' : ''}" data-act="pick-tag" data-v="${esc(t)}">${esc(t)}</button>`).join('')}<button type="button" class="chip add" data-act="pick-new-tag" aria-label="新增標籤">＋</button></div>`;
function renderPick() {
  $('#pick .pick-sheet').innerHTML = `<div class="pick-body">${pick.mode === 'tags' ? tagsPickBody() : picker(pick.set, 'pick-item')}</div>`;
  hydrate($('#pick'));
}
function openPick(opts) {
  pick = opts;
  renderPick();
  $('#pick').hidden = false;
  $('.pick-sheet', $('#pick')).animate([
    { transform: 'translateY(100%)', easing: 'cubic-bezier(.2,.9,.3,1)' },
    { transform: 'translateY(-10px)', offset: .72, easing: 'cubic-bezier(.3,0,.5,1)' },
    { transform: 'none' },
  ], { duration: 440 }); // 衝過頭 10px 再落回＝彈跳感；.pick-sheet 底部有緩衝不會露背景
}
function closePick() {
  const p = $('#pick');
  if (p.hidden) return;
  $('.pick-sheet', p).animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], { duration: 200, easing: 'ease-in' }).onfinish = () => (p.hidden = true);
}

const HELP = `<details class="help"><summary>怎麼拿到這兩把鑰匙？</summary>
<p><b>OpenRouter API key</b>（用多少算多少，建議設花費上限）</p>
<ol><li>打開 <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener">openrouter.ai/settings/keys</a> 登入</li>
<li>建立一把 key（sk-or- 開頭），複製貼上</li></ol>
<p><b>GitHub token</b></p>
<ol><li>打開 <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub 建立 token 的頁面</a></li>
<li>名稱隨便取，到期日（Expiration）選最長</li>
<li>Repository access 選「Only select repositories」，只勾 <b>wardrobe-data</b></li>
<li>權限（Permissions）加入 <b>Contents</b>，設成「Read and write」</li>
<li>按 Generate token，複製貼上</li></ol>
<p class="hint">鑰匙只存在這台裝置。iPhone 請先「加入主畫面」，從圖示打開後再貼（主畫面 App 和 Safari 是分開存的）。換裝置時再貼一次就好，資料都在 GitHub 上。</p></details>`;

const setupForm = () => `<form data-form="setup" class="stack">
  <label>OpenRouter API key<input name="orKey" type="password" autocomplete="off" required value="${esc(cfg.orKey)}"></label>
  <label>GitHub token<input name="ghToken" type="password" autocomplete="off" required value="${esc(cfg.ghToken)}"></label>
  <label>資料 repo<input name="repo" required value="${esc(cfg.repo)}"></label>
  <label>AI 模型（辨識照片、風格對話）<input name="model" required value="${esc(cfg.model)}"></label>
  <button class="btn primary block">儲存並連線</button></form>`;

// ---------- 畫面 ----------

const VIEWS = {
  wardrobe() {
    const { count } = L.stats(db.outfits);
    return `<div class="pad stack">
    <label class="btn primary block">${ic('camera')}拍照／選照片新增（可多張）<input type="file" accept="image/*" multiple hidden data-change="add-items"></label>
    ${db.items.length ? '' : `<p class="hint">衣櫃還是空的。建議先到「風格」建立你的風格，再把衣服一件件拍進來（一張照片一件、背景單純，AI 比較好辨識）。</p>`}
    <div class="picker">${chips(['全部', ...L.CATS], '全部', 'pickfilter')}
    <div class="grid">${[...db.items].reverse().map(i => `<button class="card" data-cat="${esc(i.category)}" data-act="item" data-id="${i.id}">${img(i.photo)}<span>${esc(i.name)}</span><small>${count[i.id] ? `穿過 ${count[i.id]} 次` : '還沒穿過'}</small></button>`).join('')}</div></div></div>`;
  },

  outfit() {
    const o = ui.o;
    if (o.chat) return chatView(o.chat, 'outfit');
    return `<div class="pad">
    <h3>已經決定要穿的（可以不選）</h3>${selectedItems(o.picked, 'unpick-o')}
    <button class="btn block gap" data-act="pick-add-o">＋ 加入單品</button>
    <h3>季節</h3>${chips(L.SEASONS, o.season, 'season')}
    ${db.styles.length
      ? `<h3>風格</h3><select data-bind="o.styleId">${db.styles.map(s => `<option value="${s.id}"${s.id === o.styleId ? ' selected' : ''}>${esc(s.name)}${s.primary ? '（主要）' : ''}</option>`).join('')}</select>`
      : '<p class="hint">還沒有設定風格，建議先到「風格」建立。</p>'}
    <h3>補充</h3><textarea data-bind="o.note" placeholder="例如：今天要見客戶、會走很多路、晚上會變冷">${esc(o.note)}</textarea>
    <button class="btn primary block gap" data-act="outfit-go">幫我搭</button></div>`;
  },

  buy() {
    const b = ui.b;
    if (b.chat) return chatView(b.chat, 'buy');
    return `<div class="pad stack">
    <label class="btn primary block">${ic('camera')}拍下想買的單品（可多張）<input type="file" accept="image/*" multiple hidden data-change="buy-photos"></label>
    ${b.photos.length ? `<div class="strip">${b.photos.map((p, k) => `<div class="thumb"><img src="${p.url}" alt=""><button class="x" data-act="buy-rm" data-k="${k}">✕</button></div>`).join('')}</div>` : ''}
    <textarea data-bind="b.note" placeholder="補充：價格、品牌、尺寸、材質、打算什麼場合穿…">${esc(b.note)}</textarea>
    <button class="btn primary block" data-act="buy-go"${b.photos.length ? '' : ' disabled'}>幫我判斷</button></div>`;
  },

  log() {
    const m = ui.month, y = m.getFullYear(), mo = m.getMonth();
    const today = L.ymd(new Date()), byDate = {};
    for (const o of db.outfits) (byDate[o.date] ||= []).push(o);
    const cells = Array.from({ length: new Date(y, mo, 1).getDay() }, () => '<div></div>');
    for (let d = 1; d <= new Date(y, mo + 1, 0).getDate(); d++) {
      const key = L.ymd(new Date(y, mo, d)), list = byDate[key] || [];
      const cover = list.map(o => o.photo || byId(o.itemIds[0])?.photo).find(Boolean);
      cells.push(`<button class="day${key === today ? ' today' : ''}" data-act="day" data-d="${key}">${cover ? img(cover) : ''}<span>${d}</span></button>`);
    }
    return `<div class="pad"><div class="panel">
    <div class="month"><button class="icon-btn" data-act="month" data-v="-1" aria-label="上個月">${ic('left')}</button><b>${y} 年 ${mo + 1} 月</b><button class="icon-btn" data-act="month" data-v="1" aria-label="下個月">${ic('right')}</button></div>
    <div class="cal">${[...'日一二三四五六'].map(w => `<div class="wd">${w}</div>`).join('')}${cells.join('')}</div></div>
    <button class="btn primary block gap" data-act="day" data-d="${today}">${ic('camera')}記錄今天的穿搭</button></div>`;
  },

  style() {
    return `<div class="pad stack">
    <details class="tagbox" id="tagbox"${tagsOpen ? ' open' : ''}><summary>風格標籤（${db.tags.length}）</summary>
      <p class="hint">所有風格共用的標籤。點標籤可改名；改成已有的名稱＝合併，清空＝刪除。</p>
      <div class="tagwrap">${db.tags.map(t => `<button class="chip" data-act="tag-edit" data-v="${esc(t)}">${esc(t)}</button>`).join('')}<button class="chip add" data-act="tag-add">＋ 新增</button></div>
    </details>
    ${db.styles.map(s => `<div class="style-card">
      <div class="row between"><b>${esc(s.name)}</b>${s.primary ? '<span class="badge">主要</span>' : `<button class="btn small" data-act="style-primary" data-id="${s.id}">設為主要</button>`}</div>
      ${s.refs?.length ? `<div class="strip">${s.refs.map(p => img(p)).join('')}</div>` : ''}
      <details><summary>看風格錨定</summary><p class="pre">${esc(s.anchor)}</p></details>
      <div class="row"><button class="btn" data-act="style-edit" data-id="${s.id}">調整這個風格</button><button class="btn danger" data-act="style-del" data-id="${s.id}">刪除</button></div>
    </div>`).join('') || '<p class="hint">還沒有風格。按下面開始：貼上你整理好的文字、加幾張參考圖，AI 會跟你來回確認，直到抓準你的風格。</p>'}
    <button class="btn primary block" data-act="style-new">＋ 新增風格</button></div>`;
  },
};

// 設定：版本與更新、連線、錯誤紀錄。版本 = GitHub Pages 這次上線的時間（每個檔案的 Last-Modified 都一樣）
function openSettings() {
  const ver = new Date(document.lastModified).toLocaleString('zh-TW', { hour12: false });
  sheet('設定', `<div class="panel"><h3>版本與更新</h3><p class="hint">目前版本：${ver} 上線</p>
    <button class="btn primary block" data-act="check-update">${ic('refresh')}檢查更新</button></div>
  <div class="panel"><h3>連線設定</h3>${setupForm()}${HELP}</div>
  <div class="panel"><h3>錯誤紀錄（${logs.length}）</h3>${
    logs.length
      ? `<div class="pre log">${logs.map(l => esc(`${l.t}｜${l.what}\n${l.msg}`)).join('\n\n')}</div><button class="btn small gap" data-act="clear-log">清除紀錄</button>`
      : '<p class="hint">目前沒有錯誤。</p>'
  }</div>`);
}

function chatView(chat, kind) {
  const bubbles = chat.turns.map(t => (t.me ? meBubble(t) : aiBubble(t, kind))).join('');
  const actions =
    kind === 'outfit'
      ? '<button class="btn small primary" data-act="wear">今天就穿這套</button><button class="btn small" data-act="outfit-reset">重新開始</button>'
      : '<button class="btn small primary" data-act="buy-add">買了！加入衣櫃</button><button class="btn small" data-act="buy-reset">換一件</button>';
  return `<div class="pad"><div class="chat">${bubbles}</div>
  <div class="dock"><div class="row">${actions}</div>
  <form data-form="follow" data-kind="${kind}" class="dock-row"><textarea name="q" rows="1" placeholder="${kind === 'outfit' ? '想調整什麼？例如：外套換掉' : '想追問什麼？'}"></textarea><button class="btn primary">送出</button></form></div></div>`;
}
const meBubble = t =>
  `<div class="bubble me">${t.imgs?.length ? `<div class="strip">${t.imgs.map(u => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}${t.text ? `<p>${esc(t.text)}</p>` : ''}</div>`;
// 內文裡的 #id 換成可點的單品名稱（點了跳到該單品），其餘純文字照常跳脫
const replyHtml = text =>
  L.refSegments(text, db.items).segs
    .map(s => (s.id ? `<span class="ref" data-act="item" data-id="${s.id}">${ic('hanger')}<span>${esc(s.name)}</span></span>` : esc(s.text)))
    .join('');
function aiBubble(t, kind) {
  const strip = (ids, label) => (ids?.length ? `<h4>${label}</h4>${thumbs(ids)}` : '');
  return `<div class="bubble ai">
  ${t.verdict ? `<span class="verdict v${['建議買', '可以考慮', '不建議'].indexOf(t.verdict)}">${esc(t.verdict)}</span>` : ''}
  ${kind === 'outfit' ? strip(t.itemIds, '這一套') : ''}
  <p>${replyHtml(t.text)}</p>
  ${kind === 'buy' ? strip(t.pairsWith, '能搭的單品') + strip(t.similar, '很像／重複的單品') : ''}</div>`;
}

function render() {
  $('#title').textContent = store ? TITLES[ui.tab] : '穿搭小幫手';
  $('#tabs').hidden = $('#gear').hidden = !store;
  $('#tabs').style.setProperty('--i', TABS.findIndex(t => t[0] === ui.tab));
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === ui.tab));
  const v = $('#view');
  v.innerHTML = store
    ? VIEWS[ui.tab]()
    : `<div class="pad"><div class="welcome"><div class="blob">${ic('hanger')}</div><h2>嗨，一起來整理衣櫃吧</h2><p class="hint">第一次使用：貼上兩把鑰匙就能開始（只存在這台裝置）。</p></div>
    <div class="panel"><h3>連線設定</h3>${setupForm()}${HELP}</div></div>`;
  hydrate(v);
}

// ---------- 彈出頁 ----------

function openItem(id) {
  const it = byId(id);
  if (!it) return;
  ui.itemTags = new Set(it.tags);
  const st = L.stats(db.outfits);
  const dates = [...(st.dates[id] || [])].sort().reverse();
  const covers = {};
  for (const o of db.outfits) if (o.itemIds.includes(id)) covers[o.date] ||= o.photo || it.photo;
  const wornDates = Object.keys(covers).sort().reverse();
  const pairs = Object.entries(st.pairs[id] || {}).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([p, n]) => [byId(p), n]).filter(([p]) => p);
  sheet(esc(it.name), `<div class="hero-wrap">${img(it.photo, 'hero')}<label class="icon-btn hero-cam" aria-label="換照片">${ic('camera')}<input type="file" accept="image/*" hidden data-change="item-photo" data-id="${id}"></label></div>
  <form data-form="item" data-id="${id}" class="stack">
    <label>名稱<input name="name" value="${esc(it.name)}"></label>
    <label>類別<select name="category">${L.CATS.map(c => `<option${c === it.category ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
    <label>顏色<input name="color" value="${esc(it.color)}"></label>
    <label>材質<input name="material" value="${esc(it.material)}"></label>
    <fieldset><legend>季節</legend>${L.SEASONS.map(s => `<label class="chk"><input type="checkbox" name="seasons" value="${s}"${it.seasons.includes(s) ? ' checked' : ''}>${s}</label>`).join('')}</fieldset>
    <fieldset><legend>風格標籤</legend><div id="itemtags">${selectedTagsHtml(ui.itemTags)}</div><button type="button" class="btn small gap" data-act="pick-add-tags" aria-label="選標籤">＋</button></fieldset>
    <label>備註<textarea name="note" placeholder="例如：偏大一號、怕皺">${esc(it.note)}</textarea></label>
    <button class="btn primary block">儲存修改</button>
  </form>
  <h3>穿過 ${dates.length} 次</h3>
  ${wornDates.length ? `<div class="strip">${wornDates.map(d => `<button class="thumb" data-act="day" data-d="${d}">${img(covers[d])}<span>${d.slice(5)}</span></button>`).join('')}</div>` : '<p class="hint">還沒有紀錄。</p>'}
  ${pairs.length ? `<h3>常一起搭</h3><div class="strip strip-sm">${pairs.map(([p, n]) => `<button class="thumb" data-act="item" data-id="${p.id}">${img(p.photo)}<span>${esc(p.name)} ×${n}</span></button>`).join('')}</div>` : ''}
  <button class="btn danger block gap" data-act="del-item" data-id="${id}">刪除這件</button>`);
}

function openDay(date) {
  const list = db.outfits.filter(o => o.date === date);
  sheet(date, `${list.map(o => `<div class="entry">${o.photo ? img(o.photo, 'hero') : ''}${thumbs(o.itemIds)}${o.note ? `<p>${esc(o.note)}</p>` : ''}
    <div class="row"><button class="btn" data-act="edit-outfit" data-id="${o.id}">編輯${o.photo ? '' : '／補照片'}</button><button class="btn danger" data-act="del-outfit" data-id="${o.id}">刪除</button></div></div>`).join('') || '<p class="hint">這天還沒有紀錄。</p>'}
  <button class="btn primary block" data-act="new-outfit" data-d="${date}">＋ 新增這天的穿搭</button>`);
}

function openEditor() {
  const e = ui.edit;
  sheet(`${e.date} 的穿搭`, `<label class="btn block">${ic('camera')}${e.photo || e.newPhoto ? '換一張' : '拍／選'}穿搭照（可以不拍）<input type="file" accept="image/*" hidden data-change="ootd-photo"></label>
  ${e.newPhoto ? `<img class="hero gap" src="${e.newPhoto.url}" alt="">` : e.photo ? img(e.photo, 'hero gap') : ''}
  <h3>穿了哪些單品</h3>${selectedItems(e.sel, 'unpick-edit')}
  <button class="btn block gap" data-act="pick-add-edit">＋ 加入單品</button>
  <h3>備註</h3><textarea data-bind="edit.note" placeholder="場合、心得…">${esc(e.note)}</textarea>
  <button class="btn primary block gap" data-act="save-outfit">儲存</button>`);
}

function openStyleChat() {
  const s = ui.s, base = s.styleId && byStyle(s.styleId);
  const bubbles = s.chat.turns
    .map(t => (t.me ? meBubble(t) : `<div class="bubble ai"><p>${esc(t.text)}</p><details><summary>目前的風格錨定草稿</summary><p class="pre">${esc(t.anchor)}</p></details></div>`))
    .join('');
  sheet(base ? `調整「${esc(base.name)}」` : '建立新風格', `<div class="chat">${bubbles || `<p class="hint">${base ? '說說想怎麼調整，或加新的參考圖。' : '把你整理好的風格描述貼上來，再加幾張參考圖（喜歡的穿搭照）。'}</p>`}</div>
  ${s.latest ? '<p class="hint gap">滿意了就按右上角「✓ 存起來」，還想調整就繼續說。</p>' : ''}
  <div class="dock">
    ${s.pending.length ? `<div class="strip">${s.pending.map((p, k) => `<div class="thumb"><img src="${p.url}" alt=""><button class="x" data-act="style-rm" data-k="${k}">✕</button></div>`).join('')}</div>` : ''}
    <form data-form="style-send" class="dock-row">
      <label class="btn" aria-label="加圖片">${ic('image')}<input type="file" accept="image/*" multiple hidden data-change="style-imgs"></label>
      <textarea data-bind="s.draft" rows="1" placeholder="輸入文字…">${esc(s.draft)}</textarea>
      <button class="btn primary">送出</button>
    </form>
  </div>`, s.latest ? '<button class="bar-save" data-act="style-save">✓ 存起來</button>' : '');
  const ta = $('#sheet .dock textarea');
  if (s.draft) grow(ta);
  if (s.chat.turns.length) requestAnimationFrame(() => ($('#sheet').scrollTop = 1e9));
}

// ---------- 動作 ----------

async function addPhotos(photos) {
  // 每 6 張一批、最多同時送 3 批；某批失敗不影響其他批
  const tagList = db.tags.length ? db.tags.join('、') : '（目前還沒有任何標籤）';
  const starts = photos.flatMap((_, i) => (i % 6 ? [] : [i])), queue = [...starts], done = {}, failed = [];
  let finished = 0, firstError;
  const progress = () => busyLabel(`AI 辨識中（完成 ${finished}/${photos.length}）…`);
  const recognize = async i => {
    const batch = photos.slice(i, i + 6);
    const parts = [{ text: `可用的風格標籤：${tagList}` }, ...batch.flatMap((p, k) => [{ text: `第 ${k + 1} 張：` }, L.imagePart(p.b64)])];
    try {
      const { result } = await ai(L.TAG_SYSTEM, [{ role: 'user', parts }], L.TAG_SCHEMA, { effort: 'low' });
      done[i] = batch.map((p, k) => [p, result.items?.[k] || {}]);
    } catch (e) {
      firstError ??= e;
      failed.push(`${i + 1}～${i + batch.length}`);
      addLog(`辨識第 ${failed.at(-1)} 張`, e.message);
    }
    finished += batch.length;
    progress();
  };
  progress();
  await Promise.all([1, 2, 3].map(async () => { while (queue.length) await recognize(queue.shift()); }));
  const tagged = starts.flatMap(i => done[i] || []); // 照原本的照片順序
  if (!tagged.length) throw firstError;

  // AI 想用清單外的新標籤 → 讓使用者同意（全加或全不加，之後可在「風格」分頁刪）
  const proposed = [...new Set(tagged.flatMap(([, t]) => t.newTags || []).map(s => String(s).trim()).filter(Boolean))].filter(t => !db.tags.includes(t));
  const approved = new Set();
  if (proposed.length && (await ask(`AI 想新增這些風格標籤「${proposed.join('、')}」，要一起加入嗎？（之後可在「風格」分頁刪）`, { ok: '加入' }))) {
    proposed.forEach(t => (db.tags.push(t), approved.add(t)));
  }

  busyLabel('上傳中…');
  const taken = new Set(db.items.map(i => i.id));
  for (const [p, t] of tagged) {
    const id = L.shortId(taken);
    taken.add(id);
    const tags = L.pickTags([...(t.tags || []), ...(t.newTags || [])], db.tags); // 沒同意的新標籤不在 db.tags 裡，自然被擋掉
    db.items.push({
      id,
      photo: await upload(p),
      category: L.CATS.includes(t.category) ? t.category : L.CATS[0],
      name: t.name || '未命名',
      color: t.color || '',
      material: t.material || '',
      seasons: (t.seasons || []).filter(s => L.SEASONS.includes(s)),
      tags,
      note: '',
      createdAt: L.ymd(new Date()),
    });
  }
  await save(`新增 ${tagged.length} 件單品`);
  if (failed.length) toast(`已加入 ${tagged.length} 件；第 ${failed.join('、')} 張辨識失敗，請重新選那幾張`, true);
  else toast(`已加入 ${tagged.length} 件，點進去可以修改`);
}

async function compressAll(files, push) {
  for (const [k, f] of files.entries()) {
    busyLabel(`處理照片（${k + 1}/${files.length}）…`);
    push(await compress(f));
  }
}

const ACT = {
  async close() {
    if (ui.s?.chat.turns.length && !(await ask('風格還沒存起來，確定離開？', { ok: '離開' }))) return;
    closeSheet();
  },
  item: el => openItem(el.dataset.id),
  pickfilter(el) {
    const box = el.closest('.picker');
    box.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === el));
    box.querySelectorAll('.card').forEach(c => (c.hidden = el.dataset.v !== '全部' && c.dataset.cat !== el.dataset.v));
  },
  // 挑選器裡點選／移除；pick.onChange 負責更新開在底下那張表單的「已選」區
  'pick-item'(el) { toggle(pick.set, el); pick.onChange(); },
  'pick-tag'(el) {
    const t = el.dataset.v;
    pick.set.has(t) ? pick.set.delete(t) : pick.set.add(t);
    el.classList.toggle('on', pick.set.has(t));
    pick.onChange();
  },
  async 'pick-new-tag'() {
    if (!(await ask('新增標籤', { ok: '新增', value: '' }))) return;
    const name = $('#ask [name=v]').value.trim();
    if (!name) return;
    if (!db.tags.includes(name)) db.tags.push(name);
    pick.set.add(name);
    renderPick();
    pick.onChange();
  },
  'pick-add-o': () => openPick({ title: '加入單品', mode: 'items', set: ui.o.picked, onChange: render }),
  'pick-add-edit': () => openPick({ title: '加入單品', mode: 'items', set: ui.edit.sel, onChange: openEditor }),
  'pick-add-tags': () => openPick({ title: '選風格標籤', mode: 'tags', set: ui.itemTags, onChange: () => ($('#itemtags').innerHTML = selectedTagsHtml(ui.itemTags)) }),
  'unpick-o'(el) { ui.o.picked.delete(el.dataset.id); render(); },
  'unpick-edit'(el) { ui.edit.sel.delete(el.dataset.id); openEditor(); },
  'untag'(el) { ui.itemTags.delete(el.dataset.v); $('#itemtags').innerHTML = selectedTagsHtml(ui.itemTags); },
  async 'tag-add'() {
    if (!(await ask('新增標籤', { ok: '新增', value: '' }))) return;
    const name = $('#ask [name=v]').value.trim();
    if (!name || db.tags.includes(name)) return;
    db.tags.push(name);
    await busy('儲存中…', () => save(`新增標籤：${name}`));
    render();
  },
  async 'tag-edit'(el) {
    const old = el.dataset.v;
    if (!(await ask('改名；改成已有的名稱＝合併，清空＝刪除', { ok: '儲存', value: old }))) return;
    const name = $('#ask [name=v]').value.trim();
    if (name === old) return;
    db.tags = db.tags.filter(t => t !== old);
    if (name && !db.tags.includes(name)) db.tags.push(name);
    db.items.forEach(i => (i.tags = L.remapTag(i.tags, old, name)));
    await busy('儲存中…', () => save(name ? `標籤改名：${old}→${name}` : `刪除標籤：${old}`));
    render();
  },
  season(el) {
    ui.o.season = el.dataset.v;
    el.parentElement.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === el));
  },

  async 'del-item'(el) {
    const it = byId(el.dataset.id);
    if (!(await ask(`確定刪除「${it.name}」？穿搭紀錄裡也會拿掉這件。`, { ok: '刪除', danger: true }))) return;
    db.items = db.items.filter(i => i !== it);
    db.outfits.forEach(o => (o.itemIds = o.itemIds.filter(id => id !== it.id)));
    await busy('刪除中…', async () => {
      await save(`刪除 ${it.name}`);
      closeSheet();
    });
    render();
  },

  async 'outfit-go'() {
    if (!db.items.length) return toast('衣櫃還是空的，先去新增幾件吧', true);
    await busy('造型師思考中…', async () => {
      const o = ui.o, style = byStyle(o.styleId), note = o.note.trim();
      const picked = db.items.filter(i => o.picked.has(i.id));
      const text = [
        `【風格錨定${style ? `：${style.name}` : ''}】`, style?.anchor || '（還沒設定風格，請以耐看、協調為原則）', '',
        '【衣櫃】', L.wardrobeText(db.items), '',
        '【穿搭習慣】', L.habitsText(db.outfits, db.items), '',
        '【最近穿過】', L.recentText(db.outfits, db.items, new Date()), '',
        '【這次】', `季節：${o.season}`,
        `已選：${picked.length ? `\n${picked.map(L.itemLine).join('\n')}` : '沒有指定，請幫我挑一整套'}`,
        `補充：${note || '無'}`,
      ].join('\n');
      const parts = [{ text }];
      for (const i of picked) parts.push({ text: `已選單品 #${i.id} 的照片：` }, L.imagePart(await photoB64(i.photo)));
      const chat = { contents: [], turns: [] };
      const r = await chatSend(chat, L.OUTFIT_SYSTEM, L.OUTFIT_SCHEMA, parts, ADVISOR);
      chat.turns.push({ me: true, text: [o.season, picked.map(i => i.name).join('、') || '全部交給你', note].filter(Boolean).join('｜') }, turnOf('outfit', r));
      o.chat = chat;
    });
    render();
  },
  async wear() {
    const last = [...ui.o.chat.turns].reverse().find(t => t.itemIds);
    if (!last?.itemIds.length) return toast('這一套沒有可以記錄的單品', true);
    db.outfits.push({ id: L.uid(), date: L.ymd(new Date()), itemIds: last.itemIds, photo: null, note: '' });
    await busy('記錄中…', async () => {
      await save('記錄今天的穿搭');
      toast('已記到今天，可以到「紀錄」補上穿搭照');
    });
  },
  'outfit-reset'() {
    Object.assign(ui.o, { picked: new Set(), note: '', chat: null });
    render();
  },

  'buy-rm'(el) {
    ui.b.photos.splice(+el.dataset.k, 1);
    render();
  },
  async 'buy-go'() {
    await busy('造型師評估中…', async () => {
      const b = ui.b, note = b.note.trim();
      const styles = db.styles.map(s => `【風格錨定：${s.name}${s.primary ? '（主要）' : ''}】\n${s.anchor}`).join('\n\n') || '（還沒設定風格）';
      const text = `${styles}\n\n【衣櫃】\n${L.wardrobeText(db.items)}\n\n【穿搭習慣】\n${L.habitsText(db.outfits, db.items)}\n\n【考慮要買的單品】\n補充：${note || '無'}\n照片如下：`;
      const chat = { contents: [], turns: [] };
      const r = await chatSend(chat, L.BUY_SYSTEM, L.BUY_SCHEMA, [{ text }, ...b.photos.map(p => L.imagePart(p.b64))], ADVISOR);
      chat.turns.push({ me: true, text: note || '這件值得買嗎？', imgs: b.photos.map(p => p.url) }, turnOf('buy', r));
      b.chat = chat;
    });
    render();
  },
  async 'buy-add'() {
    if (!(await ask('用第一張照片把它加入衣櫃？', { ok: '加入' }))) return;
    await busy('加入衣櫃…', () => addPhotos([ui.b.photos[0]]));
    render();
  },
  'buy-reset'() {
    ui.b.photos.forEach(p => URL.revokeObjectURL(p.url));
    ui.b = { photos: [], note: '', chat: null };
    render();
  },

  month(el) {
    ui.month = new Date(ui.month.getFullYear(), ui.month.getMonth() + +el.dataset.v, 1);
    render();
  },
  day: el => openDay(el.dataset.d),
  'new-outfit'(el) {
    ui.edit = { id: null, date: el.dataset.d, sel: new Set(), photo: null, newPhoto: null, note: '' };
    openEditor();
  },
  'edit-outfit'(el) {
    const o = db.outfits.find(x => x.id === el.dataset.id);
    ui.edit = { id: o.id, date: o.date, sel: new Set(o.itemIds), photo: o.photo, newPhoto: null, note: o.note };
    openEditor();
  },
  async 'save-outfit'() {
    const e = ui.edit;
    if (!e.sel.size && !e.newPhoto && !e.photo) return toast('至少拍張照或選一件單品', true);
    const ok = await busy('儲存中…', async () => {
      const data = { date: e.date, itemIds: [...e.sel], photo: e.newPhoto ? await upload(e.newPhoto) : e.photo, note: e.note.trim() };
      if (e.id) Object.assign(db.outfits.find(o => o.id === e.id), data);
      else db.outfits.push({ id: L.uid(), ...data });
      await save(`穿搭紀錄 ${e.date}`);
      return true;
    });
    if (ok) openDay(e.date);
    render();
  },
  async 'del-outfit'(el) {
    const o = db.outfits.find(x => x.id === el.dataset.id);
    if (!(await ask('確定刪除這筆穿搭紀錄？', { ok: '刪除', danger: true }))) return;
    db.outfits = db.outfits.filter(x => x !== o);
    await busy('刪除中…', () => save(`刪除穿搭紀錄 ${o.date}`));
    openDay(o.date);
    render();
  },

  'style-new'(el) {
    ui.s = { styleId: el.dataset.id || null, chat: { contents: [], turns: [] }, pending: [], newRefs: [], latest: null, draft: '' };
    openStyleChat();
  },
  'style-edit': el => ACT['style-new'](el),
  'style-rm'(el) {
    ui.s.pending.splice(+el.dataset.k, 1);
    openStyleChat();
  },
  async 'style-save'() {
    const s = ui.s;
    if (!(await ask('幫這個風格取個名字', { ok: '存起來', value: s.latest.name }))) return;
    const name = $('#ask [name=v]').value;
    await busy('儲存風格…', async () => {
      const refs = [];
      for (const p of s.newRefs) refs.push(await upload(p));
      let st = s.styleId && byStyle(s.styleId);
      if (!st) db.styles.push((st = { id: L.uid(), refs: [], primary: !db.styles.length }));
      Object.assign(st, { name: name.trim() || s.latest.name, anchor: s.latest.anchor, refs: [...st.refs, ...refs] });
      await save(`風格：${st.name}`);
      ui.o.styleId ||= st.id;
      closeSheet();
      toast('風格已存好');
    });
    render();
  },
  settings: openSettings,
  'clear-log'() {
    logs.length = 0;
    localStorage.removeItem('log');
    openSettings();
  },
  // 把每個檔案都強制重抓一次（瀏覽器快取跟著換成新版），首頁比現在這版新就重新載入
  async 'check-update'() {
    const newer = await busy('檢查更新…', async () => {
      const [page] = await Promise.all(['./', 'app.js', 'lib.js', 'manifest.webmanifest', 'icon.png'].map(f => fetch(f, { cache: 'reload' })));
      return new Date(page.headers.get('last-modified')) > new Date(document.lastModified);
    });
    if (newer) {
      toast('有新版，重新載入中…');
      setTimeout(() => location.reload(), 600);
    } else if (newer === false) toast('已經是最新版');
  },
  async 'style-primary'(el) {
    db.styles.forEach(s => (s.primary = s.id === el.dataset.id));
    await busy('儲存中…', () => save('更換主要風格'));
    render();
  },
  async 'style-del'(el) {
    const st = byStyle(el.dataset.id);
    if (!(await ask(`確定刪除風格「${st.name}」？`, { ok: '刪除', danger: true }))) return;
    db.styles = db.styles.filter(s => s !== st);
    if (st.primary && db.styles[0]) db.styles[0].primary = true;
    if (ui.o.styleId === st.id) ui.o.styleId = db.styles[0]?.id || '';
    await busy('刪除中…', () => save(`刪除風格：${st.name}`));
    render();
  },
};

const CHANGE = {
  async 'add-items'(files) {
    await busy('處理照片…', async () => {
      const photos = [];
      await compressAll(files, p => photos.push(p));
      await addPhotos(photos);
    });
    render();
  },
  async 'buy-photos'(files) {
    await busy('處理照片…', () => compressAll(files, p => ui.b.photos.push(p)));
    render();
  },
  async 'ootd-photo'(files) {
    await busy('處理照片…', async () => (ui.edit.newPhoto = await compress(files[0], 1000)));
    openEditor();
  },
  async 'item-photo'(files, el) {
    const it = byId(el.dataset.id);
    const ok = await busy('更換照片…', async () => {
      it.photo = await upload(await compress(files[0]));
      await save(`更換 ${it.name} 的照片`);
      return true;
    });
    if (!ok) return;
    const h = $('#sheet .hero-wrap .hero, #sheet .hero-wrap .nophoto'); // 只換大圖，保留表單裡未存的編輯
    if (h) h.outerHTML = `<img class="hero" src="${esc(await photoUrl(it.photo))}" alt="">`;
    render();
  },
  async 'style-imgs'(files) {
    await busy('處理照片…', () => compressAll(files, p => ui.s.pending.push(p)));
    openStyleChat();
  },
};

const FORM = {
  async setup(form) {
    const f = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.trim()]));
    cfg = { ...cfg, ...f };
    localStorage.setItem('cfg', JSON.stringify(cfg));
    const ok = await busy('連線中…', async () => {
      await L.checkAI(cfg.orKey, cfg.model);
      await connect();
      toast('連線成功');
      return true;
    });
    if (ok) closeSheet();
    render();
  },
  async item(form) {
    const it = byId(form.dataset.id), f = new FormData(form);
    const tags = [...ui.itemTags];
    tags.forEach(t => db.tags.includes(t) || db.tags.push(t)); // 挑選器裡現場新增的標籤一併進清單
    Object.assign(it, {
      name: f.get('name').trim() || it.name,
      category: f.get('category'),
      color: f.get('color').trim(),
      material: f.get('material').trim(),
      seasons: f.getAll('seasons'),
      tags,
      note: f.get('note').trim(),
    });
    await busy('儲存中…', async () => {
      await save(`修改 ${it.name}`);
      closeSheet();
      toast('已儲存');
    });
    render();
  },
  async follow(form) {
    const q = form.q.value.trim();
    if (!q) return;
    const kind = form.dataset.kind, chat = kind === 'outfit' ? ui.o.chat : ui.b.chat;
    const [system, schema] = kind === 'outfit' ? [L.OUTFIT_SYSTEM, L.OUTFIT_SCHEMA] : [L.BUY_SYSTEM, L.BUY_SCHEMA];
    await busy('思考中…', async () => {
      const r = await chatSend(chat, system, schema, [{ text: q }], ADVISOR);
      chat.turns.push({ me: true, text: q }, turnOf(kind, r));
    });
    render();
    toBottom();
  },
  async 'style-send'() {
    const s = ui.s, q = s.draft.trim();
    if (!q && !s.pending.length) return;
    await busy('造型師整理中…', async () => {
      const parts = [], base = s.styleId && byStyle(s.styleId);
      if (base && !s.chat.contents.length) {
        parts.push({ text: `【目前的風格錨定：${base.name}】\n${base.anchor}\n\n以下是我想調整或補充的地方。原本的參考圖也附上。` });
        for (const p of base.refs.slice(0, 6)) parts.push(L.imagePart(await photoB64(p)));
      }
      if (q) parts.push({ text: q });
      s.pending.forEach(p => parts.push(L.imagePart(p.b64)));
      const r = await chatSend(s.chat, L.STYLE_SYSTEM, L.STYLE_SCHEMA, parts);
      s.chat.turns.push({ me: true, text: q, imgs: s.pending.map(p => p.url) }, { text: r.reply, anchor: r.anchor });
      s.latest = { name: r.name, anchor: r.anchor };
      s.newRefs.push(...s.pending);
      s.pending = [];
      s.draft = '';
    });
    openStyleChat();
  },
};

// ---------- 事件 ----------

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act],[data-tab]');
  if (!el) return;
  if (el.dataset.tab) {
    ui.tab = el.dataset.tab;
    render();
    window.scrollTo(0, 0);
  } else ACT[el.dataset.act]?.(el);
});
document.addEventListener('change', e => {
  const name = e.target.dataset.change;
  if (!name) return;
  const files = [...e.target.files];
  const el = e.target;
  el.value = ''; // 同一張可以再選一次
  if (files.length) CHANGE[name](files, el);
});
document.addEventListener('input', e => {
  if (e.target.matches('.dock textarea')) grow(e.target);
  if (e.target.matches('[data-pick-search]')) {
    const q = e.target.value.trim();
    $('#pick').querySelectorAll('.chip[data-act="pick-tag"]').forEach(c => (c.hidden = !!q && !c.dataset.v.includes(q)));
    return;
  }
  const b = e.target.dataset.bind;
  if (!b) return;
  const [o, k] = b.split('.');
  ui[o][k] = e.target.value;
});
document.addEventListener('submit', e => {
  if (e.target.method === 'dialog') return; // 確認框自己關
  e.preventDefault();
  FORM[e.target.dataset.form]?.(e.target);
});
$('#toast').addEventListener('click', e => (e.currentTarget.hidden = true));
// 挑選器：點半透明背景關閉；往下拖超過一段距離也關（內容捲到頂才接管，不然會跟捲動打架）
$('#pick').addEventListener('click', e => e.target.id === 'pick' && closePick());
{
  const s = $('#pick .pick-sheet');
  let sy = null;
  s.addEventListener('touchstart', e => {
    const body = s.querySelector('.pick-body');
    // 清單捲到頂才接管下拖，免得跟捲動打架（抓柄在最上方，碰到時 scrollTop 為 0）
    sy = !body || body.scrollTop <= 0 ? e.touches[0].clientY : null;
  }, { passive: true });
  s.addEventListener('touchmove', e => {
    if (sy === null) return;
    const dy = e.touches[0].clientY - sy;
    if (dy > 8) s.style.transform = `translateY(${dy - 8}px)`;
  }, { passive: true });
  s.addEventListener('touchend', e => {
    if (sy === null) return;
    const dy = e.changedTouches[0].clientY - sy;
    sy = null;
    if (dy > 110) {
      s.animate([{ transform: `translateY(${dy - 8}px)` }, { transform: 'translateY(100%)' }], { duration: 160, easing: 'ease-in' }).onfinish = () => (($('#pick').hidden = true), (s.style.transform = ''));
      return;
    }
    s.style.transition = 'transform .2s';
    s.style.transform = '';
    setTimeout(() => (s.style.transition = ''), 200);
  }, { passive: true });
}
// toggle 不會冒泡，用捕獲記住標籤管理區的收合狀態，重畫時才不會被重設成收合
document.addEventListener('toggle', e => e.target.id === 'tagbox' && (tagsOpen = e.target.open), true);
// iPhone 左滑返回：關掉彈出頁。左滑沒辦法中途攔住，風格還沒存就先補回紀錄再問
addEventListener('popstate', async () => {
  if ($('#sheet').hidden) return;
  if (!ui.s?.chat.turns.length) return hideSheet();
  history.pushState({ sheet: 1 }, '');
  if (await ask('風格還沒存起來，確定離開？', { ok: '離開' })) closeSheet();
});
if (history.state?.sheet) history.replaceState(null, ''); // 重新載入時彈出頁已經關了

$('#tabs').innerHTML = TABS.map(([t, i, label]) => `<button data-tab="${t}">${ic(i)}${label}</button>`).join('');
$('#gear').innerHTML = ic('sliders');
// 背景慢慢飄落的星星：白、檸檬黃、粉、藍綠、淡藍
const STAR_COLORS = ['#fff', '#ffe86b', '#ffaecb', '#86dcd8', '#aab8f4'];
$('#sky').insertAdjacentHTML('beforeend', Array.from({ length: 18 }, (_, k) => {
  const d = 18 + Math.random() * 12, dot = k % 4 === 3;
  return `<i${dot ? ' class="o"' : ''} style="--x:${Math.random() * 100}%;--s:${dot ? 6 : 11 + Math.random() * 8}px;--c:${STAR_COLORS[k % 5]};--d:${d}s;--w:${-Math.random() * d}s;--sway:${-20 - Math.random() * 60}px"></i>`;
}).join(''));

if (cfg.ghToken && cfg.orKey) await busy('讀取衣櫃…', connect);
render();
