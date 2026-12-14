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
