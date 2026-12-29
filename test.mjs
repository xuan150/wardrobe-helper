// 執行：node test.mjs
// 加跑真的 GitHub 讀寫：GH_TOKEN=<token> GH_REPO=<帳號>/wardrobe-data node test.mjs
import assert from 'node:assert/strict';
import * as L from './lib.js';

const s = '冬天的深藍 wool 大衣 ✓ "quote" 😀';
assert.equal(L.b64ToUtf8(L.utf8ToB64(s)), s);

assert.equal(L.seasonOf(new Date(2026, 11, 14)), '冬');
assert.equal(L.seasonOf(new Date(2026, 1, 28)), '冬');
assert.equal(L.seasonOf(new Date(2026, 2, 1)), '春');
assert.equal(L.seasonOf(new Date(2026, 6, 1)), '夏');
assert.equal(L.seasonOf(new Date(2026, 8, 30)), '秋');

const items = [
  { id: 'a1b2', name: '白襯衫' },
  { id: 'c3d4', name: '牛仔褲' },
  { id: 'e5f6', name: '大衣' },
];
assert.deepEqual(L.validIds(['#a1b2', 'c3d4', 'zzzz', 'a1b2', ' e5f6 '], items), ['a1b2', 'c3d4', 'e5f6']);
assert.deepEqual(L.validIds(undefined, items), []);

// 內文 #id 拆片段：換成名稱、吃掉後面重複名稱、查無的丟掉並收進 missing
{
  const r = L.refSegments('可搭 #a1b2 白襯衫，或換 #c3d4，少了 #zzzz 米白外套。', items);
  assert.deepEqual(r.segs, [
    { text: '可搭' },
    { id: 'a1b2', name: '白襯衫' },
    { text: '，或換' },
    { id: 'c3d4', name: '牛仔褲' },
    { text: '，少了 米白外套。' },
  ]);
  assert.deepEqual(r.missing, ['zzzz']);
  assert.deepEqual(L.refSegments('沒有任何代號的句子。', items), { segs: [{ text: '沒有任何代號的句子。' }], missing: [] });
}

// 標籤改名／合併／刪除
assert.deepEqual(L.remapTag(['仙氣', '甜美'], '仙氣', '仙女風'), ['仙女風', '甜美']); // 改名
assert.deepEqual(L.remapTag(['仙氣', '甜美'], '仙氣', '甜美'), ['甜美']); // 合併去重
assert.deepEqual(L.remapTag(['仙氣', '甜美'], '仙氣', ''), ['甜美']); // 刪除
assert.deepEqual(L.remapTag(['仙氣'], '沒這個', '別的'), ['仙氣']); // 不相干不動
assert.deepEqual(L.remapTag(undefined, 'a', 'b'), []);
// 只留清單裡有的標籤，去空白、去重
assert.deepEqual(L.pickTags([' 仙氣 ', '沒收錄', '仙氣', '甜美'], ['仙氣', '甜美']), ['仙氣', '甜美']);
assert.deepEqual(L.pickTags(undefined, ['仙氣']), []);

const outfits = [
  { date: '2026-12-10', itemIds: ['a1b2', 'c3d4', 'e5f6'] },
  { date: '2026-12-01', itemIds: ['a1b2', 'c3d4'] },
];
const st = L.stats(outfits);
assert.equal(st.count.a1b2, 2);
assert.equal(st.pairs.a1b2.c3d4, 2);
assert.equal(st.pairs.a1b2.e5f6, 1);
assert.equal(st.pairs.e5f6.e5f6, undefined);
assert.deepEqual(st.dates.c3d4, ['2026-12-10', '2026-12-01']);

const today = new Date(2026, 11, 14);
assert.equal(L.recentText(outfits, items, today), '2026-12-01：白襯衫、牛仔褲\n2026-12-10：白襯衫、牛仔褲、大衣');
assert.equal(L.recentText(outfits, items, today, 7), '2026-12-10：白襯衫、牛仔褲、大衣');
assert.equal(L.recentText([], items, today), '（最近沒有紀錄）');

const taken = new Set(['aaaa']);
for (let i = 0; i < 200; i++) {
  const id = L.shortId(taken);
  assert.equal(id.length, 4);
  assert(!taken.has(id));
  taken.add(id);
}
// habitsText：紀錄少不列「沒有紀錄」的單品；夠多才列；已刪除的單品不出現
{
  const o = (n, itemIds, note = '') => ({ date: `2026-01-${String(n).padStart(2, '0')}`, itemIds, note });
  assert.match(L.habitsText([], items), /還沒有穿搭紀錄/);
  const few = L.habitsText([o(1, ['a1b2', 'c3d4', 'gone'], '有點冷'), o(2, ['a1b2', 'c3d4'])], items);
  assert.match(few, /只能當參考/);
  assert.match(few, /最常一起穿：#a1b2 白襯衫＋#c3d4 牛仔褲（2 次）/);
  assert.match(few, /2026-01-01：#a1b2 白襯衫、#c3d4 牛仔褲｜備註:有點冷/);
  assert(!few.includes('沒有穿著紀錄') && !few.includes('gone'));
  const many = L.habitsText(Array.from({ length: 10 }, (_, k) => o(k + 1, ['a1b2'])), items);
  assert.match(many, /沒有穿著紀錄：#c3d4 牛仔褲、#e5f6 大衣/);
  assert(!many.includes('只能當參考'));
}
// askAI：忙線重試、逾時、換備用模型、記下每次失敗（用假的 fetch）
{
  const realFetch = globalThis.fetch;
  const calls = [], logs = [], replies = [];
  let sent;
  globalThis.fetch = async (url, { body, signal }) => {
    sent = JSON.parse(body);
    calls.push(sent.model);
    const [status, j] = replies.shift();
    if (status === 'hang') return new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
    return new Response(JSON.stringify(j), { status });
  };
  const ask = (log = () => {}, more = {}) => L.askAI({ ...more, key: 'k', model: 'main', system: 's', contents, schema: {}, log, retryDelay: 0 });
  const contents = [{ role: 'user', parts: [{ text: 'hi' }, L.imagePart('AAAA')] }];

  replies.push(
    [503, { error: { message: 'high demand' } }], // 主要模型
    [503, { error: { message: 'high demand' } }], // 主要模型重試一次
    [429, { error: { message: 'quota' } }], // 備用 1 額度用完 → 直接換
    [200, { choices: [{ message: { content: '{"ok":1}', reasoning: '想一下' } }] }],
  );
  const r = await ask(e => logs.push(e));
  assert.deepEqual(calls, ['main', 'main', ...L.FALLBACK_MODELS]);
  assert.deepEqual(r.result, { ok: 1 });
  assert.deepEqual(r.content, { role: 'assistant', parts: [{ text: '{"ok":1}' }] }); // 不含思考內容
  assert.deepEqual(sent.messages[1].content[1], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } });
  assert(!('reasoning' in sent)); // 沒指定就用模型預設的思考程度
  assert.deepEqual(logs.map(e => e.status), [503, 503, 429, 200]);
  assert.equal(logs[0].images, 1);

  calls.length = logs.length = 0; // 逾時、HTTP 200 包著錯誤：都換下一個模型
  const good = [200, { choices: [{ message: { content: '{"ok":2}' } }] }];
  const alive = setTimeout(() => {}, 5000); // AbortSignal.timeout 不會讓 node 保持執行
  replies.push(['hang'], [200, { error: { code: 429, message: 'rate' } }], good);
  assert.deepEqual((await ask(e => logs.push(e), { timeout: 20, effort: 'low' })).result, { ok: 2 });
  clearTimeout(alive);
  assert.deepEqual(calls, ['main', ...L.FALLBACK_MODELS]);
  assert.deepEqual(logs.map(e => e.status), [408, 429, 200]);
  assert.deepEqual(sent.reasoning, { effort: 'low' });

  calls.length = 0; // 請求本身有錯（400）：不換模型，直接報錯
  replies.push([400, { error: { message: 'bad field' } }]);
  await assert.rejects(ask(), /400：bad field/);
  assert.equal(calls.length, 1);

  replies.push(...Array(6).fill([503, {}])); // 全部忙線 → 友善訊息
  await assert.rejects(ask(), /忙線/);
  assert.equal(replies.length, 0);
  globalThis.fetch = realFetch;
}
console.log('lib 檢查通過');

const { GH_TOKEN, GH_REPO } = process.env;
if (GH_TOKEN && GH_REPO) {
  const store = L.githubStore(GH_TOKEN, GH_REPO);
  await store.ping();
  const json = `_selftest-${Date.now()}.json`, bin = `_selftest-${Date.now()}.jpg`;

  const sha1 = await store.writeJson(json, { s }, null, 'selftest');
  const r = await store.readJson(json);
  assert.equal(r.data.s, s);
  assert.equal(r.sha, sha1);
  await store.writeJson(json, { s: 2 }, sha1, 'selftest');
  await assert.rejects(store.writeJson(json, { s: 3 }, sha1, 'selftest'), L.ConflictError); // 舊 sha 要被擋下
  assert.equal(await store.readJson('_not-there.json'), null);

  const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0, 1, 2, 250]);
  await store.writeFile(bin, Buffer.from(bytes).toString('base64'), 'selftest');
  assert.deepEqual(new Uint8Array(await (await store.readBlob(bin)).arrayBuffer()), bytes);

  // 清掉測試檔
  const api = `https://api.github.com/repos/${GH_REPO}/contents/`;
  const h = { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json' };
  for (const p of [json, bin]) {
    const { sha } = await (await fetch(`${api}${p}?t=${Date.now()}`, { headers: h })).json();
    await fetch(api + p, { method: 'DELETE', headers: h, body: JSON.stringify({ message: 'selftest cleanup', sha }) });
  }
  console.log('GitHub 讀寫檢查通過');
}
