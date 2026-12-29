// 不碰畫面的部分：GitHub 存取、OpenRouter 呼叫、資料計算、AI 提示詞。test.mjs 直接測這個檔。

export const CATS = ['上衣', '下身', '外套', '連身', '鞋子', '包包', '配件'];
export const SEASONS = ['春', '夏', '秋', '冬'];
export const emptyDb = () => ({ items: [], styles: [], outfits: [], tags: [] });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// 單品用 4 碼短 id，AI 回傳時比較不會抄錯
export function shortId(taken) {
  let id = '';
  while (id.length !== 4 || taken.has(id)) id = Math.random().toString(36).slice(2, 6);
  return id;
}

export const ymd = d =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function seasonOf(d = new Date()) {
  const m = d.getMonth() + 1;
  return m === 12 || m <= 2 ? '冬' : m <= 5 ? '春' : m <= 8 ? '夏' : '秋';
}

export function utf8ToB64(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
export const b64ToUtf8 = b64 =>
  new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));

// ---------- 資料計算 ----------

export const itemLine = it =>
  `#${it.id}｜${it.category}｜${it.name}｜顏色:${it.color || '?'}｜材質:${it.material || '?'}｜季節:${(it.seasons || []).join('') || '?'}｜${(it.tags || []).join('、')}${it.note ? `｜備註:${it.note}` : ''}`;

export const wardrobeText = items => (items.length ? items.map(itemLine).join('\n') : '（衣櫃是空的）');

// AI 回傳的 id 可能帶 # 或根本不存在，只留衣櫃裡真的有的
export function validIds(ids, items) {
  const have = new Set(items.map(i => i.id));
  return [...new Set((ids || []).map(x => String(x).replace(/^#/, '').trim()))].filter(id => have.has(id));
}

// 把 AI 回覆內文裡的 #id 拆成片段：{text} 是純文字，{id,name} 是一筆引用（前端渲染成可點名稱）。
// AI 常在 #id 後面又寫一次名稱，吃掉那段重複。查無的 id 直接丟掉（只留後面文字），並收進 missing 讓 App 記 log。
export function refSegments(text, items) {
  const byId = id => items.find(i => i.id === id);
  const segs = [], missing = [], re = /#([a-z0-9]{4})/gi;
  let last = 0, plain = '', m;
  while ((m = re.exec(text))) {
    plain += text.slice(last, m.index);
    last = re.lastIndex;
    const it = byId(m[1]), after = text.slice(last), sp = after.match(/^\s*/)[0];
    if (!it) {
      missing.push(m[1]);
      if (sp) last += 1; // 丟掉 #id 連同後面一個空白，避免和前面的空白疊成雙空白
    } else {
      const dup = after.slice(sp.length).startsWith(it.name); // 後面又重複寫了名稱
      last += dup ? sp.length + it.name.length : after.match(/^[ \t]*/)[0].length; // 去掉重複名稱，或只吃掉 #id 後的空白
      plain = plain.replace(/[ \t]+$/, ''); // #id 前的空白也去掉：中文句子不空格，間距交給藥丸樣式
      if (plain) { segs.push({ text: plain }); plain = ''; }
      segs.push({ id: it.id, name: it.name });
    }
    re.lastIndex = last; // 和調整過的指標對齊，避免 exec 從舊位置重掃
  }
  plain += text.slice(last);
  if (plain) segs.push({ text: plain });
  return { segs, missing };
}

// 單品標籤改名／合併（to 是別的既有標籤就合併、去重）／刪除（to 留空）
export const remapTag = (tags, from, to) =>
  [...new Set((tags || []).flatMap(t => (t === from ? (to ? [to] : []) : [t])))];

// 只留清單（vocab）裡真的有的標籤，去空白、去重；AI 亂給或沒同意的新標籤會被擋掉
export const pickTags = (tags, vocab) =>
  [...new Set((tags || []).map(t => String(t).trim()).filter(t => vocab.includes(t)))];

// 每件穿過幾次、跟誰一起穿過幾次、哪些日子穿過
export function stats(outfits) {
  const count = {}, pairs = {}, dates = {};
  for (const o of outfits) {
    for (const a of o.itemIds) {
      count[a] = (count[a] || 0) + 1;
      (dates[a] ||= []).push(o.date);
      for (const b of o.itemIds) if (b !== a) (pairs[a] ||= {})[b] = (pairs[a][b] || 0) + 1;
    }
  }
  return { count, pairs, dates };
}

export function recentText(outfits, items, today, days = 14) {
  const from = ymd(new Date(today.getTime() - days * 864e5));
  const name = id => items.find(i => i.id === id)?.name;
  const lines = outfits
    .filter(o => o.date >= from)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(o => `${o.date}：${o.itemIds.map(name).filter(Boolean).join('、')}`);
  return lines.length ? lines.join('\n') : '（最近沒有紀錄）';
}

// 給 AI 看的穿搭習慣：常穿、常一起穿、沒有紀錄的單品，加上最近的實際穿搭。
// 紀錄太少時「沒有紀錄」幾乎是整個衣櫃，列出來只會誤導，所以滿 HABIT_MIN 筆才給。
export const HABIT_MIN = 10;
export function habitsText(outfits, items, recent = 20) {
  if (!outfits.length) return '（還沒有穿搭紀錄，請以風格錨定為準）';
  const have = new Map(items.map(i => [i.id, `#${i.id} ${i.name}`]));
  const { count, pairs } = stats(outfits);
  const top = (list, n) => list.filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]).slice(0, n).map(([t, c]) => `${t}（${c} 次）`).join('、');
  const worn = top([...have].map(([id, t]) => [t, count[id] || 0]), 12);
  const ids = [...have.keys()];
  const together = top(ids.flatMap((a, k) => ids.slice(k + 1).map(b => [`${have.get(a)}＋${have.get(b)}`, pairs[a]?.[b] || 0])), 10);
  const unworn = ids.filter(id => !count[id]).map(id => have.get(id)).join('、');
  const enough = outfits.length >= HABIT_MIN;
  const log = [...outfits].sort((a, b) => b.date.localeCompare(a.date)).slice(0, recent)
    .map(o => `${o.date}：${o.itemIds.map(id => have.get(id)).filter(Boolean).join('、')}${o.note ? `｜備註:${o.note}` : ''}`);
  return [
    `共 ${outfits.length} 筆紀錄${enough ? '' : '（還很少，只能當參考，不足以斷定習慣）'}`,
    worn && `最常穿：${worn}`,
    together && `最常一起穿：${together}`,
    enough && unworn && `沒有穿著紀錄：${unworn}`,
    '最近的實際穿搭：', ...log,
  ].filter(Boolean).join('\n');
}

// ---------- GitHub：私人 repo 當資料庫 ----------

export class ConflictError extends Error {}

export function githubStore(token, repo) {
  const api = `https://api.github.com/repos/${repo}`;
  const headers = (accept = 'application/vnd.github+json') => ({ Authorization: `Bearer ${token}`, Accept: accept });
  const go = (url, opts) =>
    fetch(url, opts).catch(() => {
      throw new Error('連不上 GitHub，請檢查網路');
    });
  async function check(res, what) {
    if (res.ok) return;
    const why =
      res.status === 401 ? 'GitHub token 無效或已過期，請到右上角的設定換一把'
      : res.status === 403 ? 'GitHub 拒絕存取（token 需要 Contents 的 Read and write 權限）'
      : res.status === 404 ? `找不到 ${repo}（repo 名稱不對，或 token 沒勾這個 repo）`
      : `GitHub 錯誤 ${res.status}`;
    throw new Error(`${why}［${what}］`);
  }
  return {
    async ping() {
      await check(await go(api, { headers: headers() }), 'repo');
    },
    // ponytail: contents API 只回傳 1MB 以內的檔案；data.json 幾年內都遠低於此，真的超過再改用 git blob API
    async readJson(path) {
      // 加時間參數避開瀏覽器快取（GitHub 回應會被快取 60 秒，讀到舊的 sha 會造成存檔衝突）
      const res = await go(`${api}/contents/${path}?t=${Date.now()}`, { headers: headers() });
      if (res.status === 404) return null;
      await check(res, path);
      const j = await res.json();
      return { data: JSON.parse(b64ToUtf8(j.content)), sha: j.sha };
    },
    async writeJson(path, data, sha, message) {
      const body = { message, content: utf8ToB64(JSON.stringify(data, null, 1)), ...(sha && { sha }) };
      const res = await go(`${api}/contents/${path}`, { method: 'PUT', headers: headers(), body: JSON.stringify(body) });
      if (res.status === 409 || res.status === 422) throw new ConflictError('資料在別台裝置被改過了，請重新整理頁面再操作一次。');
      await check(res, path);
      return (await res.json()).content.sha;
    },
    async writeFile(path, b64, message) {
      const res = await go(`${api}/contents/${path}`, { method: 'PUT', headers: headers(), body: JSON.stringify({ message, content: b64 }) });
      await check(res, path);
    },
    async readBlob(path) {
      const res = await go(`${api}/contents/${path}`, { headers: headers('application/vnd.github.raw+json') });
      await check(res, path);
      return new Blob([await res.arrayBuffer()], { type: 'image/jpeg' });
    },
  };
}

// ---------- OpenRouter ----------

const OPENROUTER = 'https://openrouter.ai/api/v1';

export const imagePart = b64 => ({ image: b64 });

export async function checkAI(key, model) {
  const get = path =>
    fetch(OPENROUTER + path, { headers: { Authorization: `Bearer ${key}` } }).catch(() => {
      throw new Error('連不上 OpenRouter，請檢查網路');
    });
  const [k, m] = await Promise.all([get('/key'), get(`/models/${model}/endpoints`)]);
  if (!k.ok) throw new Error(`OpenRouter API key 有問題：${(await k.json().catch(() => ({}))).error?.message || k.status}`);
  if (!m.ok) throw new Error(m.status === 404 ? `找不到 AI 模型「${model}」` : `查不到 AI 模型（${m.status}），等一下再試`);
}

// 主要模型忙線、逾時或次數超過上限時依序改用（都能看圖）
export const FALLBACK_MODELS = ['google/gemini-3.6-flash', 'google/gemini-3.5-flash-lite'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

const toMessage = ({ role, parts }) => ({
  role,
  content: parts.map(p =>
    p.image ? { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${p.image}` } } : { type: 'text', text: p.text }),
});

// 送一次請求；逾時當成 408。OpenRouter 有時會用 HTTP 200 包錯誤，所以狀態以內容裡的錯誤為準。
async function post(key, body, timeout) {
  let res, text;
  try {
    res = await fetch(`${OPENROUTER}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body,
      signal: AbortSignal.timeout(timeout),
    });
    text = await res.text();
  } catch (e) {
    if (e.name === 'TimeoutError') return { status: 408, msg: `等了 ${timeout / 1000} 秒沒有回覆` };
    throw new Error('連不上 AI，請檢查網路');
  }
  let j = {};
  try { j = JSON.parse(text); } catch {}
  const err = j.error || j.choices?.[0]?.error;
  if (res.ok && !err) return { status: 200, j };
  return { status: res.ok ? Number(err.code) || 502 : res.status, msg: err?.message || '' };
}

// contents 是整段對話（role: user / assistant）；回傳解析好的 JSON 和這輪 AI 的 content（接著聊時放回對話）。
// 依序試：設定的模型 → 備用模型。伺服器忙（5xx）同一模型等一下再試一次；逾時（408）、次數上限（429）、找不到模型（404）直接換下一個。
// effort 是思考程度，不給就用模型預設。log 收到每次失敗（含幾張圖、請求多大），App 拿去寫錯誤紀錄。
export async function askAI({ key, model, effort, system, contents, schema, log = () => {}, retryDelay = 2500, timeout = 60000 }) {
  const payload = {
    messages: [{ role: 'system', content: system }, ...contents.map(toMessage)],
    response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema } },
    provider: { require_parameters: true }, // 只用支援固定 JSON 格式的供應商
    ...(effort && { reasoning: { effort } }),
  };
  const info = { images: contents.flatMap(c => c.parts).filter(p => p.image).length, kb: Math.round(JSON.stringify(payload).length / 1024) };
  let last;
  for (const m of [model, ...FALLBACK_MODELS.filter(x => x !== model)]) {
    const body = JSON.stringify({ model: m, ...payload });
    for (let attempt = 0; attempt < 2; attempt++) {
      const { j, ...r } = await post(key, body, timeout);
      if (r.status === 200) {
        if (m !== model) log({ ...info, model: m, status: 200, msg: '主要模型忙線，改由這個備用模型回答' });
        return parseReply(j);
      }
      last = r;
      log({ ...info, model: m, ...last });
      if (last.status >= 500 && attempt === 0) {
        await sleep(retryDelay);
        continue;
      }
      if (last.status >= 500 || [404, 408, 429].includes(last.status)) break; // 換下一個模型
      throw new Error(`AI 錯誤 ${last.status}：${last.msg}`);
    }
  }
  throw new Error(
    last.status === 429
      ? 'AI 請求次數暫時超過上限，等一下再試。'
      : `AI 目前忙線（${last.status}），備用模型也試過了，過幾分鐘再試。`,
  );
}

function parseReply(j) {
  const c = j.choices?.[0], text = c?.message?.content;
  if (!text) throw new Error(`AI 沒有回覆（${c?.finish_reason || '原因不明'}）`);
  try {
    return { result: JSON.parse(text), content: { role: 'assistant', parts: [{ text }] } };
  } catch {
    throw new Error(`AI 回覆不完整（${c.finish_reason || '格式錯誤'}），再送一次試試`);
  }
}

// ---------- AI 提示詞 ----------

export const TAG_SYSTEM =
  '你是服裝整理師。使用者會依序給你幾張單品照片，每張是一件衣物或配件。請依照片順序每張回傳一筆資料，筆數必須和照片數一樣。風格標籤（tags）只能從訊息開頭「可用的風格標籤」清單裡挑最貼切的；清單裡真的沒有合適的，才把你想新增的放進 newTags（簡短、通用，不要和現有標籤語意重複，寧缺勿濫），沒有就留空。全部用繁體中文。';
// additionalProperties: false 是 GPT 等模型嚴格模式的必要條件
export const TAG_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          category: { type: 'string', enum: CATS },
          name: { type: 'string', description: '簡短好認的名稱，例如「深藍直筒牛仔褲」' },
          color: { type: 'string' },
          material: { type: 'string' },
          seasons: { type: 'array', items: { type: 'string', enum: SEASONS }, description: '適合穿的季節' },
          tags: { type: 'array', items: { type: 'string' }, description: '從「可用的風格標籤」清單裡挑 1~4 個最貼切的，只能用清單裡有的' },
          newTags: { type: 'array', items: { type: 'string' }, description: '清單裡真的沒有貼切的時候才在這裡提議新標籤，沒有就留空陣列' },
        },
        required: ['category', 'name', 'color', 'material', 'seasons', 'tags', 'newTags'],
      },
    },
  },
  required: ['items'],
};

export const STYLE_SYSTEM = `你是專業造型師，正在幫使用者建立「風格錨定」：一份讓任何造型師只看文字，就能照著幫對方搭配的風格說明。
使用者會給你文字描述和參考圖片。每一輪你要：
1. reply：用口語簡短說出你目前的理解，並提出 1~3 個最能釐清風格的具體問題（例如偏好的色系、版型鬆緊、常出席的場合、絕對不穿的東西）。如果已經很清楚，就請對方確認，不必硬問。
2. anchor：輸出目前最新、完整的風格錨定，條列寫出：核心關鍵字、色彩（主色／點綴色／避免的顏色）、版型輪廓、材質、代表單品、避免的元素、搭配原則。
3. name：這個風格的簡短名稱。
全部用繁體中文。`;
export const STYLE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    reply: { type: 'string', description: '對使用者說的話：目前理解的重點，加上確認問題' },
    name: { type: 'string' },
    anchor: { type: 'string', description: '目前最新、完整的風格錨定' },
  },
  required: ['reply', 'name', 'anchor'],
};

const PERSONAL = `個人化原則：
- 先守住風格錨定（色彩、版型、避免的元素、搭配原則），再參考【穿搭習慣】裡對方實際怎麼搭：常用的組合、疊穿方式、配件數量、備註裡的體感。
- 理由要具體指出依據的是哪一條風格原則或哪一筆紀錄，不要說套在誰身上都成立的話。
- 紀錄少時以風格錨定為主，不要把一兩次穿搭說成習慣。沒有穿著紀錄不代表沒穿過，只能說「紀錄裡沒看到」。
- 實際穿法和風格錨定有落差時，直接點出來。`;

export const OUTFIT_SYSTEM = `你是使用者的私人造型師。根據對方的風格錨定和衣櫃，把已選的單品補成一整套穿搭。
規則：只能從衣櫃清單裡挑，用 id 指定；一定要包含已選的單品；要符合季節和補充的情境；搭法要像對方會穿的樣子，但不要整套照抄【最近穿過】的組合。
${PERSONAL}
衣櫃真的湊不齊時，在 reply 裡簡短說明缺什麼。
reply 內文要提到某件衣櫃單品時，只用它的 #id 指稱即可（例如「外套搭 #a3f2」），不用再寫出名稱，系統會自動換成名稱；#id 只能用衣櫃清單裡真的有的。
之後對方可能要求調整（例如換外套），每次都回傳調整後的完整一套。全部用繁體中文。`;
export const OUTFIT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    itemIds: { type: 'array', items: { type: 'string' }, description: '整套用到的衣櫃單品 id（含已選的），不要加 #' },
    reply: { type: 'string', description: '為什麼這樣搭、怎麼穿（紮法、捲袖、配色重點）' },
  },
  required: ['itemIds', 'reply'],
};

export const BUY_SYSTEM = `你是使用者的私人造型師兼理性購物顧問。對方在考慮買照片裡的單品。
請根據風格錨定和現有衣櫃誠實評估：能跟衣櫃搭出幾套、符不符合風格（會不會把風格帶偏）、會不會跟現有單品重複、有沒有補到衣櫃的缺口、照對方平常的穿法會不會真的常穿。給中肯、明確的結論，好壞都要講，不要為了討好而建議買。
${PERSONAL}
reply 內文要提到某件衣櫃單品時，只用它的 #id 指稱即可（例如「可搭 #a3f2」），不用再寫出名稱，系統會自動換成名稱；#id 只能用衣櫃清單裡真的有的。
之後對方可能追問，每次都回傳完整欄位。全部用繁體中文。`;
export const BUY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    verdict: { type: 'string', enum: ['建議買', '可以考慮', '不建議'] },
    pairsWith: { type: 'array', items: { type: 'string' }, description: '衣櫃裡能跟它搭的單品 id，不要加 #' },
    similar: { type: 'array', items: { type: 'string' }, description: '衣櫃裡跟它重複或很像的單品 id，不要加 #' },
    reply: { type: 'string', description: '分析：好不好搭、大概能搭出幾套、風格符合度、是否重複、最後建議' },
  },
  required: ['verdict', 'pairsWith', 'similar', 'reply'],
};
