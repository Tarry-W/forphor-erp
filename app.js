/* FORPHOR 库存 — 试用版（数据存在本机浏览器）。
   数据结构：products 产品 / channels 渠道 / tx 流水。库存全部由流水计算。 */
(() => {
'use strict';
const APP_VERSION = '2026-12-30b';
const KEY = 'forphor-erp-v2', UKEY = 'forphor-erp-user';
const USERS = ['Long', 'Burke'];
// need: 该类型需要哪一类渠道；null = 不需要渠道
const TYPES = {
  in:     { l: '进货',     need: null,      hint: '本仓 +' },
  sale:   { l: '销售',     need: 'sale',    hint: '本仓 −' },
  gift:   { l: '赠送',     need: 'gift',    hint: '本仓 −' },
  c_out:  { l: '寄出',     need: 'consign', hint: '本仓 → 寄售店，仍属于我们' },
  c_sold: { l: '寄售售出', need: 'consign', hint: '寄售店已卖出，店内库存 −' },
  c_back: { l: '调回',     need: 'consign', hint: '寄售店 → 本仓' },
  ret:    { l: '退货',     need: null,      hint: '本仓 +' },
  adj:    { l: '调整',     need: null,      hint: '盘点差异，可填负数' },
};
const CH_TYPES = { sale: '直营', whole: '订货', drop: '代发', gift: '赠送', consign: '寄售' };
const fits = (c, need) => c.type === need || (need === 'sale' && (c.type === 'drop' || c.type === 'whole'));
const EYE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = EYE.replace('</svg>', '<path d="M4 4l16 16"/></svg>');
const VIEWS = [['stock', '库存'], ['ship', '出货'], ['ledger', '流水'], ['settle', '对账'], ['products', '产品'], ['channels', '渠道'], ['settings', '设置']];

/* ---------- 存储层 ----------
   本机版：页面里带着 data/seed.js，数据存在这个浏览器里。
   线上版：页面里没有内置数据，数据存在 GitHub 私有仓库的 data.json，每次修改自动写回；两人同时改时按每条记录合并。 */
const CLOUD = !window.FORPHOR_SEED;
const CKEY = 'forphor-erp-cloud', CACHE = 'forphor-erp-cache-v1';
const EMPTY = () => ({ version: 6, products: [], channels: [], tx: [], settles: [], ships: [], view: {}, patches: [] });
const clone = o => o == null ? o : JSON.parse(JSON.stringify(o));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const Store = {
  load() {
    if (CLOUD) { try { const c = JSON.parse(localStorage.getItem(CACHE)); if (c && c.s && c.s.products) return c.s; } catch (e) {} return EMPTY(); }
    try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.products) return s; } catch (e) {}
    return JSON.parse(JSON.stringify(window.FORPHOR_SEED));
  },
  save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch (e) { return false; }
  },
};
/* data.json 的写法：每条记录一行，GitHub 的修改历史里能一眼看出改了哪几条 */
function dump(s) {
  return '{\n' + Object.keys(s).map(k => {
    const v = s[k], rows = Array.isArray(v) && v.length && v[0] && typeof v[0] === 'object';
    return ' ' + JSON.stringify(k) + ': ' + (rows ? '[\n' + v.map(x => '  ' + JSON.stringify(x)).join(',\n') + '\n ]' : JSON.stringify(v));
  }).join(',\n') + '\n}\n';
}
function toB64(text) { const b = new TextEncoder().encode(text); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
function fromB64(b64) { const s = atob(String(b64 || '').replace(/\s/g, '')); return new TextDecoder().decode(Uint8Array.from(s, c => c.charCodeAt(0))); }
/* 三方合并：base = 上次同步时的数据，mine = 我这边，theirs = GitHub 上最新的。
   有 id 的列表（流水、对账、产品、渠道）按每一条合并：双方各自新增的都保留，只有一方改过的取改过的，两边都改了同一条时以我这边为准。 */
function merge3(base, mine, theirs) {
  base = base || {}; const out = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const b = base[k], l = mine[k], r = theirs[k];
    const idList = v => Array.isArray(v) && v.every(x => x && typeof x === 'object' && x.id != null);
    if (idList(l) && idList(r) && (b == null || idList(b))) out[k] = mergeList(b || [], l, r);
    else if (same(l, b)) out[k] = r;
    else if (same(r, b)) out[k] = l;
    else if (l && r && typeof l === 'object' && typeof r === 'object' && !Array.isArray(l) && !Array.isArray(r)) out[k] = merge3(b && typeof b === 'object' ? b : {}, l, r);
    else out[k] = l;
    if (out[k] === undefined) delete out[k];
  }
  return out;
}
function mergeList(b, l, r) {
  const B = new Map(b.map(x => [x.id, x])), L = new Map(l.map(x => [x.id, x])), R = new Map(r.map(x => [x.id, x]));
  const pick = id => {
    const bx = B.get(id), lx = L.get(id), rx = R.get(id);
    if (lx && rx) return same(lx, bx) ? rx : lx;          // 两边都有：我没改就用对方的
    if (lx && !rx) return bx && same(lx, bx) ? null : lx;  // 对方删了：我也没改就跟着删
    if (rx && !lx) return bx && same(rx, bx) ? null : rx;  // 我删了：对方也没改就删
    return null;
  };
  const orderChanged = !same(b.map(x => x.id).filter(id => L.has(id)), l.map(x => x.id).filter(id => B.has(id)));
  const first = orderChanged ? l : r, second = orderChanged ? r : l, seen = new Set(), out = [];
  for (const x of [...first, ...second]) { if (seen.has(x.id)) continue; seen.add(x.id); const v = pick(x.id); if (v) out.push(v); }
  return out;
}
/* GitHub 读写 */
const Cloud = {
  cfg: (() => { try { return JSON.parse(localStorage.getItem(CKEY)) || {}; } catch (e) { return {}; } })(),
  sha: null, base: null, dirty: false, rev: 0, loaded: false, busy: false, again: false, timer: 0, last: null, err: '', missing: false, ok: false,
  ready() { return !!(this.cfg.token && this.cfg.owner && this.cfg.repo); },
  path() { return this.cfg.path || 'data.json'; },
  api(p) { return 'https://api.github.com/repos/' + encodeURIComponent(this.cfg.owner) + '/' + encodeURIComponent(this.cfg.repo) + (p ? '/' + p : ''); },
  async req(method, p, body) {
    let r;
    try {
      r = await fetch(this.api(p), { method, cache: 'no-store', headers: Object.assign({ Authorization: 'Bearer ' + this.cfg.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    } catch (e) { const x = new Error('连不上 GitHub（可能没联网）'); x.net = true; throw x; }
    const j = await r.json().catch(() => ({}));
    return { status: r.status, j };
  },
  fail(r) {
    const m = r.status === 401 ? '访问令牌不对或已过期，请到「设置」重新填写'
      : r.status === 403 ? '这个令牌没有数据仓库的写入权限（Contents 要选 Read and write）'
      : r.status === 404 ? '找不到数据仓库：检查 GitHub 用户名、仓库名，以及令牌是否选了这个仓库'
      : 'GitHub 返回错误 ' + r.status + (r.j && r.j.message ? '：' + r.j.message : '');
    return new Error(m);
  },
  async getFile(path) {
    const r = await this.req('GET', 'contents/' + path.split('/').map(encodeURIComponent).join('/'));
    if (r.status === 404) { const repo = await this.req('GET', ''); if (repo.status !== 200) throw this.fail(repo); return { missing: true }; }
    if (r.status !== 200) throw this.fail(r);
    let b64 = r.j.content;
    if (!b64 && r.j.size) { const bl = await this.req('GET', 'git/blobs/' + r.j.sha); if (bl.status !== 200) throw this.fail(bl); b64 = bl.j.content; }   // 超过 1MB 的文件要从 blob 取
    return { sha: r.j.sha, text: fromB64(b64 || '') };
  },
  async putFile(path, text, message, sha) {
    const body = { message, content: toB64(text) }; if (sha) body.sha = sha;
    const r = await this.req('PUT', 'contents/' + path.split('/').map(encodeURIComponent).join('/'), body);
    if (r.status === 200 || r.status === 201) return r.j.content.sha;
    if (r.status === 409 || r.status === 422) return null;   // 对方刚改过，需要先合并
    throw this.fail(r);
  },
  async get() { const r = await this.getFile(this.path()); return r.missing ? r : { sha: r.sha, s: JSON.parse(r.text) }; },
  put(text, message) { return this.putFile(this.path(), text, message, this.sha); },
  cache() { try { localStorage.setItem(CACHE, JSON.stringify({ s: S, base: this.base, sha: this.sha, dirty: this.dirty, repo: this.cfg.owner + '/' + this.cfg.repo })); } catch (e) {} },
};
/* ---------- 产品小图 ----------
   单独一个 img.json 放在数据仓库（和 data.json 同一层），不进 data.json：图片很少改，免得每记一笔都把图片传一遍。
   data.json 里只记 S.imgRev（img.json 的版本号），另一台电脑看到版本变了才重新下载。没连 GitHub 时只存在这台电脑上。 */
const IMGKEY = 'forphor-erp-img-v1', IMG_PX = 160;
function dataBlob(d) { const i = d.indexOf(','), mime = (/data:([^;,]+)/.exec(d.slice(0, i)) || [])[1] || 'image/jpeg', bin = atob(d.slice(i + 1)), a = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) a[k] = bin.charCodeAt(k); return new Blob([a], { type: mime }); }
const Img = {
  m: {}, sha: null, pend: {}, url: {}, busy: false, again: false, err: '', t: 0, got: false,
  key() { return CLOUD && Cloud.ready() ? Cloud.cfg.owner + '/' + Cloud.cfg.repo : 'local'; },
  path() { const p = Cloud.path(), i = p.lastIndexOf('/'); return (i >= 0 ? p.slice(0, i + 1) : '') + 'img.json'; },
  boot() { try { const j = JSON.parse(localStorage.getItem(IMGKEY)); if (j && j.key === this.key()) { this.m = j.m || {}; this.sha = j.sha || null; this.pend = j.pend || {}; } } catch (e) {} },
  keep() { try { localStorage.setItem(IMGKEY, JSON.stringify({ key: this.key(), m: this.m, sha: this.sha, pend: this.pend })); } catch (e) {} },
  has(pid) { return !!this.m[pid]; },
  src(pid) {   // 用 blob: 短链接放进页面，不把整串图片数据塞进 HTML
    const d = this.m[pid]; if (!d) return ''; const o = this.url[pid]; if (o && o.d === d) return o.u;
    if (o) URL.revokeObjectURL(o.u); let u = d; try { u = URL.createObjectURL(dataBlob(d)); } catch (e) {} this.url[pid] = { d, u }; return u;
  },
  set(pid, d) { if (d) this.m[pid] = d; else delete this.m[pid]; this.pend[pid] = d || null; this.keep(); this.push(); },
  setMany(o) { for (const k in o) { this.m[k] = o[k]; this.pend[k] = o[k]; } this.keep(); this.push(); },
  async pull() {   // 取回 GitHub 上的图片，再把这台电脑还没传上去的改动叠上去
    if (!CLOUD || !Cloud.ready()) return false;
    const r = await Cloud.getFile(this.path()); let items = {};
    if (!r.missing) { try { items = JSON.parse(r.text).items || {}; } catch (e) {} }
    for (const k in this.pend) { if (this.pend[k]) items[k] = this.pend[k]; else delete items[k]; }
    const ch = (r.missing ? null : r.sha) !== this.sha || !this.got; this.m = items; this.sha = r.missing ? null : r.sha; this.got = true; this.keep(); return ch;
  },
  push() { if (!CLOUD) return; clearTimeout(this.t); this.t = setTimeout(() => this.flush(), 600); },
  async flush() {
    if (!CLOUD || !Cloud.ready() || !Object.keys(this.pend).length) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      if (!this.got) await this.pull();   // 第一次传之前先拿到仓库里已有的图，免得把另一台电脑加的图盖掉
      for (let i = 0; ; i++) {
        const snap = Object.assign({}, this.pend), n = Object.keys(snap).length;
        const sha = await Cloud.putFile(this.path(), JSON.stringify({ v: 1, px: IMG_PX, items: this.m }), `${user}：产品图片 ${n} 张`, this.sha);
        if (sha) { this.sha = sha; for (const k in snap) if (this.pend[k] === snap[k]) delete this.pend[k]; this.keep(); this.err = ''; if (S.imgRev !== sha) { S.imgRev = sha; save(); } break; }
        if (i >= 3) throw new Error('图片保存冲突，等一下再试');
        await this.pull();
      }
    } catch (e) { this.err = e.message; toast('图片还没传到 GitHub：' + e.message + '（先存在这台电脑上，下次会再传）'); }
    this.busy = false; if (this.again) { this.again = false; this.flush(); }
  },
};
Img.boot();
function makeThumb(file) {   // 选的图片缩成 160 × 160 的小图：整张放进去，空的地方补福图底色
  return new Promise((ok, no) => {
    if (!file) return no(new Error('没有选到图片'));
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      let src = im, w = im.naturalWidth, h = im.naturalHeight;
      while (Math.max(w, h) > IMG_PX * 2.5) { const c2 = document.createElement('canvas'); c2.width = Math.round(w / 2); c2.height = Math.round(h / 2); c2.getContext('2d').drawImage(src, 0, 0, c2.width, c2.height); src = c2; w = c2.width; h = c2.height; }   // 大图分几次缩，边缘不起锯齿
      const c = document.createElement('canvas'); c.width = c.height = IMG_PX; const g = c.getContext('2d'); g.fillStyle = '#E8E4D9'; g.fillRect(0, 0, IMG_PX, IMG_PX);
      const k = Math.min(IMG_PX / w, IMG_PX / h), dw = w * k, dh = h * k; g.imageSmoothingQuality = 'high'; g.drawImage(src, (IMG_PX - dw) / 2, (IMG_PX - dh) / 2, dw, dh);
      URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.82));
    };
    im.onerror = () => { URL.revokeObjectURL(u); no(new Error('这张图打不开：请用 JPG 或 PNG（iPhone 的 HEIC 先导出成 JPG）')); };
    im.src = u;
  });
}
const thumb = (p, cls = '') => { const u = Img.src(p.id); return u ? `<img class="pth ${cls}" src="${u}" alt="" draggable="false" data-pv="${p.id}">` : ''; };
function importPack(pack) {   // Claude 做的图片包：按「品类 + 名称」对产品，对不上再按款号
  const items = (pack && pack.items) || [], set = {}, used = new Set(), norm = x => String(x || '').replace(/\s+/g, '').toLowerCase(); let skip = 0, miss = 0;
  for (const it of items) {
    if (!it || !/^data:image\//.test(it.d || '')) continue;
    let c = S.products.filter(p => norm(p.series) === norm(it.series) && norm(p.name) === norm(it.name));
    if (c.length !== 1 && it.sku) { const k = S.products.filter(p => norm(p.sku) === norm(it.sku)); c = k.length === 1 ? k : k.filter(p => norm(p.name) === norm(it.name)); }
    if (c.length !== 1 || used.has(c[0].id)) { miss++; continue; }
    used.add(c[0].id); if (Img.has(c[0].id)) { skip++; continue; } set[c[0].id] = it.d;
  }
  Img.setMany(set); return { n: Object.keys(set).length, skip, miss };
}
let S = Store.load();
let user = (() => { try { return localStorage.getItem(UKEY); } catch (e) { return null; } })() || USERS[0];
const ui = { addto: null, addch: null, edit: false, rn: null, lp: '', cclosed: {}, q: '', act: null, show: 'all', cat: '', gen: null, smode: 'sold', simp: null, sopen: {}, scal: false, scalAdd: [], open: {}, closed: {}, lq: '', lt: '', lc: '', lh: false, lmax: 200, pq: '', pf: '', sch: '' };

const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const uid = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const money = v => v == null ? '—' : '¥' + v.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const P = id => S.products.find(p => p.id === id);
const C = id => S.channels.find(c => c.id === id);
const pname = p => p ? p.series + ' · ' + p.name : '（已删除）';

function save() {
  if (CLOUD) {
    if (!Cloud.loaded) return;
    Cloud.dirty = true; Cloud.rev++; Cloud.cache(); syncStatus();
    clearTimeout(Cloud.timer); Cloud.timer = setTimeout(cloudPush, 1200); return;
  }
  const ok = Store.save(S);
  $('#saved').textContent = ok ? '已保存在本机 ' + new Date().toTimeString().slice(0, 5) : '保存失败';
}

/* ---------- 计算库存 ---------- */
function compute() {
  const m = {};
  const drop = new Set(S.channels.filter(c => c.type === 'drop').map(c => c.id));
  for (const p of S.products) m[p.id] = { wh: 0, ch: {}, cum: {}, retc: {}, csold: {}, in: 0, ret: 0, adj: 0, sold: 0 };
  for (const t of S.tx) {
    const r = m[t.pid]; if (!r) continue;
    const q = t.qty, add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
    switch (t.type) {
      case 'in': r.wh += q; r.in += q; break;
      case 'sale': r.wh -= q; add(r.cum, t.ch, q); r.sold += q; break;
      case 'gift': r.wh -= q; add(r.cum, t.ch, q); break;
      case 'c_out': r.wh -= q; add(r.ch, t.ch, q); add(r.cum, t.ch, q); break;
      case 'c_sold': add(r.ch, t.ch, -q); add(r.csold, t.ch, q); r.sold += q; break;
      case 'c_back': add(r.ch, t.ch, -q); add(r.cum, t.ch, -q); r.wh += q; break;
      case 'ret': r.wh += q; if (drop.has(t.ch)) add(r.retc, t.ch, q); else r.ret += q; break;
      case 'adj': if (t.ch) add(r.ch, t.ch, q); else r.wh += q; r.adj += q; break;
    }
  }
  for (const k in m) m[k].out = Object.values(m[k].ch).reduce((a, b) => a + b, 0);
  for (const p of S.products) if (p.stockOnly && m[p.id]) { const r = m[p.id]; r.soSold = r.sold; r.soOut = r.out; r.sold = 0; r.out = 0; r.so = true; }   // 灯架：照常登记、照常扣本仓；它自己的卖出 / 在店不算进合计（一盏灯按灯罩算，避免重复）
  return m;
}
const num = (v, cls = '') => `<td class="n ${v === 0 ? 'zero' : v < 0 ? 'neg' : ''} ${cls}">${v}</td>`;
function groups(list) {
  const g = new Map();
  for (const p of list) { if (!g.has(p.series)) g.set(p.series, []); g.get(p.series).push(p); }
  return g;
}
function match(p, q) {
  if (!q) return true;
  q = q.toLowerCase();
  return [p.series, p.name, p.sku, p.barcode, p.en].some(v => String(v || '').toLowerCase().includes(q));
}

/* ---------- 产品颜色：按名字里的颜色词自动判断，可在行内手动改 ---------- */
const CMAP = [['2025 月华图', '#8e6bb8'], ['墨菊|黑', '#2b2b2b'], ['幽兰|兑白|白', '#f7f5ef'], ['银灰|灰|月松', '#b5b5b0'], ['棕|山峦|财鹿', '#8a6244'],
  ['丈青|藏青|菩提|夜空', '#27365e'], ['牛仔蓝', '#5b7fa6'], ['水蓝|波澜|晴空|流云|雪人', '#a9d0ec'], ['宝相|蓝|行云流水|月华图', '#3f6fb5'], ['沧浪', '#3e8c8a'],
  ['薄荷', '#aee0cc'], ['玉|锦鱼', '#9fd2b8'], ['绿|雪竹|吉象', '#4e9a6b'], ['粉紫|木兰', '#c9a7d8'], ['紫|冷梅|离火', '#8e6bb8'], ['豆沙', '#b5666b'],
  ['酒红|枣红', '#8e2a32'], ['桃|粉|喜鹊|连钱', '#f4afbd'], ['橙|橘|柿蒂', '#f08a3c'], ['红|灵龙|龙年毯', '#c8322b'], ['浅杏|腾云|化蝶|杯垫', '#ead7b7'],
  ['沙丘', '#d9b77e'], ['鹅黄|浅黄', '#f5e594'], ['黄|金|铜钱|春晓|摇钱树', '#f2c230']];
function guessColor(name) {
  let best = null, bi = 1e9, bl = 0;
  for (const [keys, hex] of CMAP) for (const k of keys.split('|')) {
    const i = String(name || '').indexOf(k);
    if (i >= 0 && (i < bi || (i === bi && k.length > bl))) { best = hex; bi = i; bl = k.length; }
  }
  return best;
}
/* 款号：FF + 系列 + 品类 + 颜色 + 序号，例如 FFSPTBBL01。颜色码决定这一行的底色 */
const SKU_SER = [['SP', '草木风骨'], ['NR', '自然灵境'], ['GP', '玄机几何'], ['MC', '瑞兽呈祥']];
const SKU_CAT = [['TB', '托特包', 'Accessories'], ['CB', '斜挎包 / 手机包', 'Accessories'], ['SB', '腋下包', 'Accessories'], ['PC', '收纳包', 'Accessories'], ['LS', '电脑包', 'Stationery'], ['PN', '笔袋', 'Stationery'], ['BC', '手账书衣', 'Stationery'],
  ['BK', '盖毯（旧：书衣也用过）', 'Homeware'], ['BT', '盖毯', 'Homeware'], ['WG', '挂毯', 'Homeware'], ['CS', '抱枕', 'Homeware'], ['CT', '杯垫', 'Homeware'], ['PM', '餐垫', 'Homeware'], ['KB', '针织碗', 'Homeware'], ['OB', '八角碗', 'Homeware'], ['VS', '容器', 'Homeware'], ['IH', '香插', 'Homeware'], ['CR', '筷架', 'Homeware'], ['OM', '挂件', 'Homeware'], ['SC', '围巾', 'Accessories'], ['LP', '灯', 'Lights']];
const SKU_COL = [['WH', '白', '#f7f5ef'], ['BE', '米白', '#ead7b7'], ['LA', '浅杏', '#f0d9b8'], ['BK', '黑', '#2b2b2b'], ['GR', '灰', '#b5b5b0'], ['GY', '灰', '#b5b5b0'], ['SL', '银', '#c4c6c8'], ['CH', '炭灰', '#55565a'], ['BR', '棕', '#8a6244'], ['KK', '卡其', '#d9b77e'],
  ['RD', '红', '#c8322b'], ['WN', '酒红', '#8e2a32'], ['MR', '枣红', '#8e2a32'], ['DR', '枣红', '#8e2a32'], ['TC', '砖红', '#b5563c'], ['PM', '豆沙红', '#b5666b'], ['PK', '粉', '#f4afbd'], ['OG', '橙', '#f08a3c'], ['YL', '黄', '#f2c230'], ['YE', '黄', '#f2c230'], ['LY', '浅黄', '#f5e594'], ['GD', '金', '#c9a44a'],
  ['GN', '绿', '#4e9a6b'], ['DG', '深绿', '#2f5d46'], ['MT', '抹茶', '#9db46a'], ['JD', '青玉', '#9fd2b8'], ['LB', '湖蓝', '#a9d0ec'], ['DB', '雾蓝', '#8fa9c2'], ['BL', '蓝', '#3f6fb5'], ['BU', '蓝', '#3f6fb5'], ['NB', '牛仔蓝', '#5b7fa6'], ['NV', '丈青 / 深蓝', '#27365e'], ['PR', '紫', '#8e6bb8'], ['PL', '紫', '#8e6bb8'], ['MV', '粉紫', '#c9a7d8'], ['MIX', '混色', '']];
const skuParts = sku => { const m = /^FF([A-Z]{2})([A-Z]{2})(MIX|[A-Z]{2})(\d{1,2})$/.exec(String(sku || '').trim().toUpperCase()); return m ? { ser: m[1], cat: m[2], col: m[3], num: m[4] } : null; };
function codeColor(sku) { const k = skuParts(sku), c = k && SKU_COL.find(x => x[0] === k.col); return c && c[2] ? c[2] : null; }
const colorOf = p => p.color || codeColor(p.sku) || guessColor(p.name);
const CATS4 = ['Lights', 'Homeware', 'Accessories', 'Stationery'];
function swatch(p) {
  const c = colorOf(p); if (!c) return '';
  const n = parseInt(c.slice(1), 16), lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return `background:${c};color:${lum > 0.6 ? '#161616' : '#fff'}`;
}
function addChannel(name, type) {
  name = String(name || '').trim(); if (!name) return null;
  let c = S.channels.find(x => x.name === name);
  if (c) c.active = true; else { c = { id: 'c' + uid(), name, type: type || 'consign', active: true }; S.channels.push(c); }
  save(); return c;
}
function moveChannel(id, targetId, after) {
  const c = C(id); if (!c || id === targetId) return;
  S.channels = S.channels.filter(x => x !== c);
  const i = S.channels.findIndex(x => x.id === targetId);
  S.channels.splice(i < 0 ? S.channels.length : i + (after ? 1 : 0), 0, c); save();
}
// 改渠道类型时，把这个渠道以前的流水一起换成新口径，数量不丢
function retypeChannel(c, type) {
  if (c.type === type) return;
  const out = { sale: 'sale', whole: 'sale', drop: 'sale', gift: 'gift', consign: 'c_out' }[type], keep = [];
  for (const t of S.tx) {
    if (t.ch !== c.id) { keep.push(t); continue; }
    if (['sale', 'gift', 'c_out'].includes(t.type)) { t.type = out; keep.push(t); }
    else if (t.type === 'c_back' && type === 'drop') { t.type = 'ret'; keep.push(t); }   // 代发：调回记成这个渠道的退货
    else if (t.type === 'c_back') { t.type = out; t.qty = -t.qty; keep.push(t); }   // 调回 = 少出了这么多
    else if (t.type === 'ret') keep.push(t);
    // 寄售售出、店内调整：换成直营 / 赠送后不再需要
  }
  S.tx = keep; c.type = type; save();
}
function addProduct(name, series, cat) {
  name = String(name || '').trim(); if (!name) return null;
  const sib = S.products.find(x => x.series === (series || '未分类') && (cat == null || (x.cat || '') === cat));
  const p = { id: 'p' + uid(), series: series || '未分类', cat: cat != null ? cat : sib ? sib.cat : (ui.cat || ''), name, en: '', sku: '', barcode: '', cost: null, price: null, note: '', active: true };
  let at = -1; S.products.forEach((x, i) => { if (x.series === p.series) at = i; });
  if (at < 0) S.products.push(p); else S.products.splice(at + 1, 0, p);
  save(); return p;
}

function seriesOptions(def) {   // 「分类 → 品类」下拉：新产品放进哪个品类
  const vs = viewState(), cats = [...vs.catOrder, ...new Set(S.products.map(p => p.cat || '').filter(c => !vs.catOrder.includes(c)))];
  return cats.map(c => { const ss = [...new Set(S.products.filter(p => (p.cat || '') === c && p.series !== '未分类').map(p => p.series))]; return ss.length ? `<optgroup label="${esc(c || '未分类')}">${ss.map(x => `<option value="${esc(c + '|' + x)}" ${c + '|' + x === def ? 'selected' : ''}>${esc(x)}</option>`).join('')}</optgroup>` : ''; }).join('')
    + `<option value="|未分类" ${def ? '' : 'selected'}>先放「未分类」，以后再拖过去</option>`;
}
function guessSeries(typed) {   // 按名字猜品类：名字里含品类名，或和已有产品名开头相同（「灯罩 · 绿」→ 灯罩所在的品类）
  const t = String(typed || '').replace(/\s/g, ''); let best = null, bl = 1;
  for (const x of S.products) {
    if (x.series === '未分类') continue;
    const sn = String(x.series).replace(/\s/g, ''), n = String(x.name).replace(/\s/g, '');
    if (sn && t.includes(sn) && sn.length > bl) { best = x; bl = sn.length; }
    let k = 0; while (k < n.length && k < t.length && n[k] === t[k]) k++;
    if (k > bl) { best = x; bl = k; }
  }
  return best ? (best.cat || '') + '|' + best.series : '';
}
const splitSeries = v => { const i = String(v || '').indexOf('|'); return i < 0 ? ['', v || '未分类'] : [v.slice(0, i), v.slice(i + 1) || '未分类']; };

/* ---------- 库存（可直接改数字的表格） ---------- */
const GSHORT = { sale: '直营', whole: '订货', drop: '代发', gift: '赠送', consign: '寄售' };
let C1W = 128; try { C1W = Math.min(360, Math.max(90, +localStorage.getItem('forphor-erp-c1w') || 128)); } catch (e) {}
function autoShort(n) {   // 表头简称：「淘宝 TAO」→ 淘宝，「寄售（未分店）」→ 未分店；自己填了简称就用自己的
  n = String(n || '').trim(); let m = n.match(/^.+?[（(](.+)[）)]$/); if (m) return m[1].trim();
  m = n.match(/^([\u3400-\u9fff]+)\s+[A-Za-z][A-Za-z ]*$/); return m ? m[1] : n;
}
const chShort = c => c ? (c.short || autoShort(c.name)) : '';
function commitShort(inp) { const c = C(inp.dataset.short); if (c) { const v = inp.value.trim(); if (!v || v === autoShort(c.name)) delete c.short; else c.short = v; save(); } ui.rn = null; render(); }
const GROUPS0 = 0, GROUPS = [['sale', '直营'], ['whole', '订货（对方直接买货，发出即卖出）'], ['drop', '代发（有订单才发，发出即售出）'], ['gift', '赠送'], ['consign', '寄售（现在还在店里的数量，仍属于我们）']];
function viewState() { S.view = S.view || {}; if (!S.view.soInit) { S.view.soInit = 1; for (const p of S.products || []) if (/灯架/.test(p.name || '') && p.stockOnly == null) p.stockOnly = true; } S.view.hideSeries = S.view.hideSeries || []; S.view.hideCat = S.view.hideCat || []; S.view.catOrder = S.view.catOrder || [...CATS4, '']; S.view.order = (S.view.order || []).filter(t => GSHORT[t]); for (const [t] of GROUPS) if (!S.view.order.includes(t)) { const i = t === 'whole' ? S.view.order.indexOf('sale') : -1; if (i >= 0) S.view.order.splice(i + 1, 0, t); else S.view.order.push(t); } S.view.fold = S.view.fold || {}; return S.view; }
function gridCols() {
  const v = viewState();
  return v.order.map(t => { const all = S.channels.filter(c => c.type === t), vis = all.filter(c => c.active !== false); return { t, l: GROUPS.find(g => g[0] === t)[1], fold: !!v.fold[t], chs: ui.edit ? all : vis, vis }; });
}
function moveGroup(t, target, after) {
  const v = viewState(); if (t === target) return;
  v.order = v.order.filter(x => x !== t); const i = v.order.indexOf(target);
  v.order.splice(i < 0 ? v.order.length : i + (after ? 1 : 0), 0, t); save();
}
function cellVal(r, k) { return k === 'in' ? r.in : k === 'ret' ? r.ret : k === 'wh' ? r.wh : k.startsWith('rt:') ? (r.retc[k.slice(3)] || 0) : ((C(k.slice(3)) || {}).type === 'consign' ? r.ch : r.cum)[k.slice(3)] || 0; }
function applyDelta(pid, k, d) {
  if (!d) return;
  let type, ch = null;
  if (k === 'in') type = 'in'; else if (k === 'ret') type = 'ret'; else if (k === 'wh') type = 'adj';
  else if (k.startsWith('rt:')) { ch = k.slice(3); type = 'ret'; }
  else { ch = k.slice(3); type = { sale: 'sale', whole: 'sale', drop: 'sale', gift: 'gift', consign: 'c_out' }[C(ch).type]; }
  const date = today();
  const t = S.tx.find(x => x.auto && x.pid === pid && x.type === type && x.ch === ch && x.date === date && x.by === user);
  if (t) { t.qty += d; if (!t.qty) S.tx = S.tx.filter(x => x !== t); }
  else S.tx.push({ id: uid(), date, pid, type, ch, qty: d, by: user, note: '表格录入', auto: true });
  save();
}
function parseCell(el) {   // 读输入框：进货格填的是「这次的数量」；其他格填新的累计数；+3 / -2 = 在原来基础上加减；=80 = 直接改成累计 80
  const raw = String(el.value || '').trim().replace(/＋/g, '+').replace(/[－—]/g, '-').replace(/＝/g, '=').replace(/\s/g, ''), k = el.dataset.col, pid = el.dataset.pid;
  if (raw === '' || (el.dataset.mode !== 'add' && raw === el.dataset.v)) return { d: 0 };
  const cur = cellVal(compute()[pid], k); let d;
  if (/^[+-]\d+$/.test(raw)) d = parseInt(raw, 10);
  else if (/^=\d+$/.test(raw)) d = parseInt(raw.slice(1), 10) - cur;
  else if (/^\d+$/.test(raw)) d = el.dataset.mode === 'add' ? parseInt(raw, 10) : parseInt(raw, 10) - cur;
  else return { err: '只能填数字；加减写 +3 或 -2' };
  if (k !== 'wh' && cur + d < 0) return { err: `不能少于 0（现在是 ${cur}）` };
  return { d, cur, k, pid };
}
function commitInput() {
  const el = $('#cellin'); if (!el || el.dataset.done) return false;
  const r = parseCell(el); if (r.err) { toast(r.err); return false; }
  el.dataset.done = '1'; if (!r.d) return false;
  applyDelta(r.pid, r.k, r.d);
  if (r.k === 'in') toast(`${(P(r.pid) || {}).name}：进货 ${r.d > 0 ? '+' : ''}${r.d}，累计 ${r.cur} → ${r.cur + r.d}，本仓跟着 ${r.d > 0 ? '+' : ''}${r.d}`);
  return true;
}
function previewCell(el) {   // 打字时在下面的明细栏预告：回车后会变成多少
  const sb = $('#sbar'); if (!sb) return; const r = parseCell(el), p = P(el.dataset.pid) || {};
  const lab = el.dataset.col === 'in' ? '累计进货' : el.dataset.col === 'wh' ? '本仓' : '这一格';
  sb.innerHTML = r.err ? `<span class="neg">${esc(r.err)}</span>` : !r.d ? `<span class="hint">${el.dataset.col === 'in' ? '填这次进了多少，例如 20；回车存好' : '填新的累计数，或写 +3 / -2；回车存好，Esc 取消'}</span>`
    : `<b>${esc(p.name || '')}</b>　回车存好后：${lab} ${r.cur} → <b>${r.cur + r.d}</b>（${r.d > 0 ? '+' : ''}${r.d}）${['in', 'ret'].includes(el.dataset.col) || el.dataset.col.startsWith('rt:') ? `，本仓 ${r.d > 0 ? '+' : ''}${r.d}` : el.dataset.col === 'wh' ? '' : `，本仓 ${r.d > 0 ? '−' : '+'}${Math.abs(r.d)}`}`;
}
const CAL_HOW = {
  back: { l: '退回本仓', type: 'c_back', dir: -1, fx: '本仓 +' },
  sold: { l: '其实卖掉了', type: 'c_sold', dir: -1, fx: '算卖出，账单金额另补' },
  loss: { l: '丢失 / 损坏 / 样品', type: 'adj', dir: -1, fx: '记为损耗，本仓不变' },
  out:  { l: '发货漏登', type: 'c_out', dir: 1, fx: '本仓 −' },
  plus: { l: '盘点多出', type: 'adj', dir: 1, fx: '本仓不变' },
};
function calSelect(diff) {   // diff < 0 店里少了，> 0 店里多了，0 还没改
  const opts = Object.entries(CAL_HOW).filter(([, h]) => !diff || Math.sign(diff) === h.dir).map(([k, h]) => `<option value="${k}" data-dir="${h.dir}">${h.l}（${h.fx}）</option>`).join('');
  return `<select class="calsel" ${diff ? '' : 'disabled'}><option value="">${diff ? '选去向…' : '—'}</option>${opts}</select>`;
}
function openVis() {   // 显示设置：分类 → 品类 → 产品，勾选 = 在库存页显示
  const vs = viewState(), hc = new Set(vs.hideCat), hs = new Set(vs.hideSeries), catOf = p => p.cat || '';
  const cats = [...vs.catOrder.filter(c => S.products.some(p => catOf(p) === c)), ...new Set(S.products.map(catOf).filter(c => !vs.catOrder.includes(c)))];
  const tree = cats.map(cat => {
    const cps = S.products.filter(p => catOf(p) === cat), sers = groups(cps);
    return `<details open class="vc"><summary><label><input type="checkbox" data-vis="c:${esc(cat)}" ${hc.has(cat) ? '' : 'checked'}> <b>${esc(cat || '未分类')}</b></label> <span class="hint">${sers.size} 个品类</span></summary><div class="vkids">${[...sers].map(([se, ps]) => `<details class="vs"><summary><label><input type="checkbox" data-vis="s:${esc(se)}" ${hs.has(se) ? '' : 'checked'}> ${esc(se)}</label> <span class="hint">${ps.length} 款</span></summary><div class="vkids vleaf">${ps.map(p => `<label class="vp" style="${swatch(p)}"><input type="checkbox" data-vis="p:${p.id}" ${p.active === false ? '' : 'checked'}> ${esc(p.name)}</label>`).join('')}</div></details>`).join('')}</div></details>`;
  }).join('');
  $('#dlg').innerHTML = `<h2>显示设置</h2><p class="hint">勾选的才在库存页显示；取消勾选 = 隐藏，数量都保留。上一级取消勾选时，下面的会一起隐藏。点品类名字左边的小三角可以展开到每个颜色。</p><div class="vtree">${tree}</div><div class="tools"><button class="primary" data-act="close">完成</button></div>`;
  $('#dlg').showModal();
}
function histTotal(id) {   // 对账记录最下面的合计：累计卖出件数、累计结算金额
  const rs = S.settles.filter(x => x.ch === id && !x.kind); if (!rs.length) return '';
  const n = rs.reduce((a, x) => a + x.lines.reduce((b, l) => b + (l.qty || 0), 0), 0), amt = Math.round(rs.reduce((a, x) => a + x.lines.reduce((b, l) => b + (l.price != null ? l.qty * l.price : 0), 0), 0) * 100) / 100;
  const m = compute(), tx = S.tx.filter(t => t.ch === id), sum = ty => tx.filter(t => ty.includes(t.type)).reduce((a, t) => a + t.qty, 0);
  const out = sum(['c_out']), back = sum(['c_back']), adj = sum(['adj']), ins = S.products.reduce((a, p) => a + (m[p.id].ch[id] || 0), 0);
  const loss = -tx.filter(t => t.type === 'adj' && t.qty < 0).reduce((a, t) => a + t.qty, 0), plus = tx.filter(t => t.type === 'adj' && t.qty > 0).reduce((a, t) => a + t.qty, 0);
  return `<tr class="htot"><td><b>合计（${rs.length} 次结算）</b></td><td class="n"><b>卖出 ${n} 件</b></td><td class="n"><b>${money(amt)}</b></td><td colspan="2"></td></tr>`
    + `<tr class="htot"><td colspan="5">在店 = 累计发出 <b>${out}</b> − 卖出 <b>${S.products.reduce((a, p) => a + (m[p.id].csold[id] || 0), 0)}</b>${back ? ` − 退回 <b>${back}</b>` : ''}${plus ? ` + 盘点多出 <b>${plus}</b>` : ''}${loss ? ` − 损耗 / 差异 <b>${loss}</b>` : ''} = <b>${ins}</b>${S.products.some(p => (m[p.id].ch[id] || 0) < 0) ? '　<span class="neg">有产品是负数：卖出比登记的发货多，发货可能漏登</span>' : ''}</td></tr>`;
}
function vStock() {
  const m = compute(), ed = !!ui.edit, groupsCh = gridCols().filter(g => ed || g.chs.length);
  const cols = [];
  for (const g of groupsCh) {
    if (g.fold) { cols.push({ k: 'sum', g }); continue; }
    for (const c of g.chs) { const off = c.active === false; cols.push({ k: 'ch:' + c.id, c, g, off }); if (c.type === 'drop') cols.push({ k: 'rt:' + c.id, c, g, sub: '退回', off }); }
    if (g.t === 'sale') cols.push({ k: 'ret', g, sub: '退货' });
    if (ed && (ui.addch === g.t || !g.chs.length)) cols.push({ k: 'add', g });
  }
  const vs = viewState(), hs = new Set(vs.hideSeries), hc = new Set(vs.hideCat), catOf = p => p.cat || '';
  const isHid = p => p.active === false || hs.has(p.series) || hc.has(catOf(p));
  const list = S.products.filter(p => (ed || !isHid(p)) && (!ui.cat || p.cat === ui.cat) && match(p, ui.q) && !(ui.show === 'stock' && m[p.id].wh === 0 && m[p.id].out === 0 && !m[p.id].soOut));
  let wh = 0, out = 0, val = 0, retail = 0, noCost = 0, noPrice = 0;
  for (const p of S.products) { if (p.active === false) continue; const r = m[p.id], q = r.wh + (r.so ? r.soOut || 0 : r.out); wh += r.wh; out += r.out; if (q <= 0) continue; if (p.cost != null) val += q * p.cost; else noCost++; if (p.price != null) retail += q * p.price; else noPrice++; }
  const nHid = S.products.filter(p => p.active === false && !hs.has(p.series) && !hc.has(catOf(p))).length + [...hs].filter(x => S.products.some(p => p.series === x && !hc.has(catOf(p)))).length + hc.size + S.channels.filter(c => c.active === false).length;
  const catsAll = [...vs.catOrder.filter(c => S.products.some(p => catOf(p) === c)), ...new Set(S.products.map(catOf).filter(c => !vs.catOrder.includes(c)))];
  const cats = catsAll.filter(c => list.some(p => catOf(p) === c)), visCats = cats.filter(c => !hc.has(c));
  const first = c => c === cols.find(x => x.g === c.g) ? 'gl' : '';
  const soldTag = n => n ? `<small class="sold" title="这家店累计卖出 ${n} 件">卖${n}</small>` : '';
  const sumCells = ps0 => { const ps = ps0.filter(p => !p.stockOnly); return `<td class="n c2">${ps0.reduce((a, p) => a + m[p.id].wh, 0)}</td><td class="n cumin">${ps0.reduce((a, p) => a + m[p.id].in, 0) || ''}</td><td class="n cumin cumsold">${ps.reduce((a, p) => a + m[p.id].sold, 0) || ''}</td>${cols.map(c => {
      if (c.k === 'add') return '<td class="addc"></td>';
      const cs = c.g.t === 'consign', sum = f => ps.reduce((a, p) => a + (f(m[p.id]) || 0), 0);
      if (c.k === 'sum') return `<td class="n gl ${cs ? 'cs' : ''}">${sum(r => c.g.vis.reduce((a, x) => a + ((cs ? r.ch : r.cum)[x.id] || 0), 0)) || ''}${cs ? soldTag(sum(r => c.g.vis.reduce((a, x) => a + (r.csold[x.id] || 0), 0))) : ''}</td>`;
      const v = sum(r => cellVal(r, c.k));
      return `<td class="n ${cs ? 'cs' : ''} ${c.sub ? 'rt' : ''} ${first(c)} ${c.off ? 'off' : ''}">${v || ''}${c.c && c.c.type === 'consign' && !c.sub ? soldTag(sum(r => r.csold[c.c.id])) : ''}</td>`;
    }).join('')}`; };
  const ncol = cols.length + 4;
  const cell = (p, r, k, cls = '', sub = '') => {
    const v = cellVal(r, k);
    if (ui.act === p.id + '|' + k) { const add = k === 'in'; return `<td class="cell on ${cls}"><span class="stp"><button data-act="step" data-d="-1" tabindex="-1">－</button><input id="cellin" type="text" inputmode="numeric" autocomplete="off" data-pid="${p.id}" data-col="${k}" data-v="${add ? '' : v}" ${add ? 'data-mode="add" placeholder="+本次"' : ''} value="${add ? '' : v}" title="${add ? `累计进货 ${v}。填这次进了多少（例如 20），回车存好；写 -3 是退回工厂 / 改错` : '填新的累计数，或写 +3 / -2 在原来的基础上加减；回车存好，Esc 取消'}"><button data-act="step" data-d="1" tabindex="-1">＋</button></span></td>`; }
    return `<td class="n cell ${v < 0 ? 'neg' : ''} ${cls}" data-act="cell" data-pid="${p.id}" data-col="${k}">${v === 0 && k !== 'wh' ? '' : v}${sub}</td>`;
  };
  const colCell = (p, r, c) => {
    if (c.k === 'add') return '<td class="addc"></td>';
    const cs = c.g.t === 'consign';
    if (c.k === 'sum') { const v = c.g.vis.reduce((a, x) => a + ((cs ? r.ch : r.cum)[x.id] || 0), 0); return `<td class="n ro gl ${cs ? 'cs' : ''}">${v || ''}${cs ? soldTag(c.g.vis.reduce((a, x) => a + (r.csold[x.id] || 0), 0)) : ''}</td>`; }
    const tag = c.c && c.c.type === 'consign' && !c.sub ? soldTag(r.csold[c.c.id] || 0) : '';
    if (c.off) { const v = cellVal(r, c.k); return `<td class="n ro off ${cs ? 'cs' : ''} ${c.sub ? 'rt' : ''} ${first(c)}">${v || ''}${tag}</td>`; }
    return cell(p, r, c.k, (cs ? 'cs ' : '') + (c.sub ? 'rt ' : '') + first(c), tag);
  };
  const eyeBtn = (act, attr, off, what) => `<button class="x eye" data-act="${act}" ${attr} title="${off ? '恢复显示' : '隐藏' + what + '（数量保留）'}">${off ? EYE_OFF : EYE}</button>`;
  let rows = '';
  for (const cat of cats) {
    const cpsAll = list.filter(p => catOf(p) === cat), chid = hc.has(cat), cclosed = chid || (ui.cclosed[cat] && !ui.q);
    const sers = [...groups(cpsAll).keys()], visSers = sers.filter(s => !hs.has(s));
    const cctl = ed ? `<span class="sacts">${chid ? '' : `${ui.q ? '' : `<button class="x mv" data-act="cmove" data-k="${esc(cat)}" data-d="-1" title="上移这个分类" ${visCats[0] === cat ? 'disabled' : ''}>↑</button><button class="x mv" data-act="cmove" data-k="${esc(cat)}" data-d="1" title="下移这个分类" ${visCats[visCats.length - 1] === cat ? 'disabled' : ''}>↓</button>`}<button class="x add" data-act="addto" data-k="${esc('cat:' + cat)}" title="在 ${esc(cat || '未分类')} 里加一个新品类">＋品类</button>`}${eyeBtn('hidecat', `data-k="${esc(cat)}"`, chid, '整个分类')}</span>` : '';
    rows += `<tr class="catrow ${chid ? 'off' : ''}" data-act="cfold" data-k="${esc(cat)}" ${!ui.q && !chid ? `draggable="true" data-drag="k:${esc(cat)}" data-drop="k:${esc(cat)}" data-dir="v" title="按住可以上下拖动，调整分类顺序；把品类拖到这一行，就换到这个分类"` : ''}><td class="c1" title="${esc(cat || '未分类')}"><b class="tw">${cclosed ? '▸' : '▾'}</b>${esc(cat || '未分类')}${cctl}</td>${sumCells(chid ? cpsAll : cpsAll.filter(p => !isHid(p)))}</tr>`;
    if (!cclosed) for (const [series, psAll] of groups(cpsAll)) {
      const shid = hs.has(series), closed = shid || (ui.closed[cat + '|' + series] && !ui.q);
      const sctl = ed ? `<span class="sacts">${shid ? '' : `${ui.q ? '' : `<button class="x mv" data-act="smove" data-k="${esc(series)}" data-c="${esc(cat)}" data-d="-1" title="上移这个品类" ${visSers[0] === series ? 'disabled' : ''}>↑</button><button class="x mv" data-act="smove" data-k="${esc(series)}" data-c="${esc(cat)}" data-d="1" title="下移这个品类" ${visSers[visSers.length - 1] === series ? 'disabled' : ''}>↓</button>`}<button class="x add" data-act="addto" data-k="${esc(cat + '|' + series)}" title="在 ${esc(series)} 里加一个新颜色 / 花纹">＋颜色</button>`}${eyeBtn('hides', `data-k="${esc(series)}"`, shid, '整个品类')}</span>` : '';
      rows += `<tr class="grp ${shid ? 'off' : ''}" data-act="fold" data-k="${esc(cat + '|' + series)}" ${!ui.q && !shid ? `draggable="true" data-drag="s:${esc(series)}" data-drop="s:${esc(series)}" data-dir="v" title="按住可以上下拖动，调整品类顺序"` : ''}><td class="c1" title="${esc(series)}">${closed ? '＋' : '－'} ${esc(series || '未分类')}${sctl}</td>${sumCells(shid ? psAll : psAll.filter(p => p.active !== false))}</tr>`;
      if (closed) continue;
      for (const p of psAll) {
        const r = m[p.id], off = p.active === false;
        rows += `<tr class="${off ? 'off' : ''}" ${ui.q ? '' : `data-drop="p:${p.id}" data-dir="v"`}><td class="c1 nm ${Img.has(p.id) ? 'hasimg' : ''} ${p.note ? 'hasnote' : ''}" style="${swatch(p)}" ${ui.q ? '' : `draggable="true" data-drag="p:${p.id}" title="按住可以上下拖动，调整同品类里的顺序"`}>${thumb(p)}<button class="link" data-act="open" data-id="${p.id}">${esc(p.name)}</button>${p.note ? '<i class="dot" title="有待确认事项"></i>' : ''}${eyeBtn('hidep', `data-id="${p.id}"`, off, '这个产品')}</td>`
          + cell(p, r, 'wh', 'c2 wh') + cell(p, r, 'in', 'cumin') + (p.stockOnly ? `<td class="n ro cumin cumsold so" title="灯架自己出库 ${r.soSold || 0} 个，括号 = 不计入卖出合计（卖灯按灯罩算）">${r.soSold ? '(' + r.soSold + ')' : ''}</td>` : `<td class="n ro cumin cumsold" title="各渠道累计卖出（直营 + 代发 + 寄售店已结算）">${r.sold || ''}</td>`) + cols.map(c => colCell(p, r, c)).join('') + `</tr>`;
        if (ui.open[p.id]) {
          const at = Object.entries(r.ch).filter(e => e[1]).map(([k, v]) => `${esc(C(k)?.name || k)} ${v}`).join('　') || '无';
          const f = (k, l, w, type = 'text') => `<label>${l}<input type="${type}" ${type === 'number' ? 'step="0.01" min="0"' : ''} ${k === 'series' ? 'list="serlist"' : ''} style="width:${w}px" data-pid="${p.id}" data-f="${k}" value="${esc(p[k] ?? '')}"></label>`;
          rows += `<tr class="det"><td colspan="${ncol}"><div class="edit">${f('name', '名称', 110)}${f('series', '系列', 150)}<label>分类<select data-pid="${p.id}" data-f="cat"><option value=""></option>${CATS4.map(c => `<option ${p.cat === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>${f('sku', '款号', 110)}<button class="sm" data-act="gen" data-id="${p.id}">${ui.gen === p.id ? '收起' : '生成款号'}</button>${f('barcode', '条码', 130)}${f('cost', '成本 ¥', 70, 'number')}${f('price', '售价 ¥', 70, 'number')}<label>颜色<input type="color" data-pid="${p.id}" data-f="color" value="${colorOf(p) || '#e8e4da'}"></label>${imgCtl(p)}<label class="chk" title="比如灯架：只看本仓和进货，不算卖出、不在渠道格里记"><input type="checkbox" data-pid="${p.id}" data-f="stockOnly" ${p.stockOnly ? 'checked' : ''}> 不计入卖出合计（灯架等配件：照常登记扣库存）</label><button class="sm" data-act="hidep" data-id="${p.id}">${p.active === false ? '恢复显示' : '隐藏'}</button></div>
            ${ui.gen === p.id ? (() => { const k = skuParts(p.sku) || {}; const opt = (list, cur) => list.map(x => `<option value="${x[0]}" ${x[0] === cur ? 'selected' : ''}>${x[0]} · ${x[1]}</option>`).join('');
              return `<div class="gen" data-pid="${p.id}"><span>款号 = FF + 系列 + 品类 + 颜色 + 序号</span><select id="gser"><option value="">系列</option>${opt(SKU_SER, k.ser)}</select><select id="gcat"><option value="">品类</option>${opt(SKU_CAT, k.cat)}</select><select id="gcol"><option value="">颜色</option>${opt(SKU_COL, k.col)}</select><input id="gnum" type="number" min="1" max="99" placeholder="序号" value="${k.num ? Number(k.num) : ''}" style="width:64px"><b id="gout"></b><i id="gsw"></i><button class="sm" data-act="genok" data-id="${p.id}">用这个款号</button><span class="hint" id="ghint"></span></div>`; })() : ''}
            <div class="cp"><span>各渠道单价</span>${S.channels.filter(c => c.active !== false && c.type !== 'gift' && ((r.cum[c.id] || 0) > 0 || (r.ch[c.id] || 0) !== 0)).map(c => { const o = S.cprice && S.cprice[c.id] && S.cprice[c.id][p.id], d = p.price == null ? '' : Math.round(p.price * rateOf(c) * 100) / 100; const cr = S.crate && S.crate[c.id] && S.crate[c.id][p.id]; return `<label>${esc(c.name)}<input data-cp="${c.id}" data-pid="${p.id}" value="${o != null ? o : cr != null ? Math.round(cr * 100) + '%' : ''}" placeholder="${d}"></label>`; }).join('')}<span class="hint">只列出这个产品进过的店。留空 = 零售价 × 这家店的结算比例（直营就是零售价）；也可以填一口价（如 395）或单独的比例（如 40%）</span></div>
            <div>${p.en ? esc(p.en) + '　' : ''}现在在寄售店：${at}${r.adj ? '　盘点调整 ' + r.adj : ''}${p.note ? '<br>待确认：' + esc(p.note) : ''}</div></td></tr>`;
        }
      }
      if (ed && !ui.q && ui.addto === cat + '|' + series) rows += `<tr class="add"><td colspan="${ncol}"><div class="addrow"><input data-add="product" data-series="${esc(series)}" data-cat="${esc(cat)}" placeholder="${esc(series)} 的新颜色 / 花纹，输入名字" autofocus>${newPick()}<button class="primary sm" data-act="addgo">添加</button><button class="sm" data-act="addto" data-k="" title="Esc">取消</button><span class="hint">按回车也可以</span></div></td></tr>`;
    }
    if (ed && !ui.q && !chid && ui.addto === 'cat:' + cat) rows += `<tr class="add"><td colspan="${ncol}"><div class="addrow"><input data-add="series" data-cat="${esc(cat)}" placeholder="${esc(cat || '未分类')} 里的新品类，输入名字" autofocus><button class="primary sm" data-act="addgo">添加</button><button class="sm" data-act="addto" data-k="" title="Esc">取消</button><span class="hint">按回车也可以</span></div></td></tr>`;
  }
  const h1 = `<th class="c1" rowspan="2">产品<span class="c1rz" title="按住左右拖动，调整产品名这一列的宽度　双击恢复"></span></th><th class="n c2" rowspan="2" data-col="wh" title="现在仓库里的数量">本仓</th><th class="n cx" rowspan="2" data-col="in" title="累计进货">进货</th><th class="n cx" rowspan="2" data-col="sold" title="累计卖出：直营 + 代发 + 寄售店已结算的">卖出</th>` + groupsCh.map((g, gi) => {
    const fold = `<button class="fold" data-act="gfold" data-id="${g.t}" title="${g.fold ? '展开这一组' : '收起成一列'}">${g.fold ? '＋' : '－'}</button>`;
    const ctl = ed ? `<span class="gctl">${!g.chs.length ? '' : `<button class="x mv" data-act="gmove" data-id="${g.t}" data-d="-1" title="整组往左移" ${gi === 0 ? 'disabled' : ''}>‹</button><button class="x mv" data-act="gmove" data-id="${g.t}" data-d="1" title="整组往右移" ${gi === groupsCh.length - 1 ? 'disabled' : ''}>›</button>`}${g.fold ? '' : `<button class="x mv add1 ${ui.addch === g.t ? 'on' : ''}" data-act="addch" data-id="${g.t}" title="在「${GSHORT[g.t]}」里加一个新渠道">＋</button>`}${g.fold || !g.chs.length ? '' : fold}</span>` : g.fold ? '' : `<span class="gctl">${fold}</span>`;
    return `<th class="gh ${g.t} ${g.fold ? 'folded' : ''}" colspan="${cols.filter(c => c.g === g).length}" draggable="true" data-drag="g:${g.t}" data-drop="g:${g.t}" title="${esc(g.l)}　按住可以整组左右拖动">${g.fold ? fold : ''}<span class="gn">${GSHORT[g.t]}</span>${ctl}</th>`;
  }).join('');
  const h2 = cols.map(c => {
    if (c.k === 'add') return ui.addch === c.g.t ? `<th class="r2 addc on"><span class="addrow2"><input data-add="channel" data-type="${c.g.t}" placeholder="新${GSHORT[c.g.t]}渠道名字" autofocus><button class="primary sm" data-act="addgo">添加</button><button class="sm" data-act="addch" data-id="${c.g.t}" title="Esc">取消</button></span></th>` : `<th class="r2 addc solo"></th>`;
    if (c.k === 'sum') return `<th class="n r2 sub gl">${c.g.t === 'consign' ? '在店' : '合计'}</th>`;
    if (c.sub) return `<th class="n r2 sub ${c.off ? 'off' : ''}" data-col="${c.k}" title="${c.c ? esc(c.c.name) + ' 退回给我们的数量' : '直营渠道的客人退货'}"><span class="cn">${c.sub}</span></th>`;
    const tip = `${esc(c.c.name)}（${CH_TYPES[c.c.type]}）`;
    if (!ed) return `<th class="n r2 ${c.c.type} ${first(c)}" draggable="true" data-drag="${c.c.id}" data-drop="${c.c.id}" data-col="ch:${c.c.id}" title="${tip}　按住可以左右拖动排序"><span class="cn">${esc(chShort(c.c))}</span></th>`;
    const nm = ui.rn === c.c.id ? `<input class="rn" data-short="${c.c.id}" value="${esc(chShort(c.c))}" placeholder="${esc(autoShort(c.c.name))}" title="表头简称，留空 = 自动">` : `<span class="cn nmc" data-act="rnch" data-id="${c.c.id}" title="点一下改表头简称　全名：${esc(c.c.name)}">${esc(chShort(c.c))}</span>`;
    return `<th class="n r2 ${c.c.type} ${first(c)} ${c.off ? 'off' : ''}" draggable="true" data-drag="${c.c.id}" data-drop="${c.c.id}" data-col="ch:${c.c.id}" title="${tip}　按住可以左右拖动排序">${nm}<span class="ctl">${eyeBtn('hidec', `data-id="${c.c.id}"`, c.off, '这个渠道')}</span></th>`;
  }).join('');
  const HELP = '点任意一格直接改数字或按 ＋ －，自动保存。回车 = 存好并跳到下一行，Tab = 右边一格，↑ ↓ 上下移，Esc 取消。\n鼠标停在格子上，最下面一行显示这一格的明细，点「看流水」看这一格的全部记录。\n点分类、品类的名字可以收起；渠道组右边的 － 收起成一列。\n按住产品名或品类名可以上下拖动排序；产品拖到别的品类那一行上，就换到那个品类；产品名右边的眼睛 = 隐藏。拖「产品」表头的右边线，可以调整这一列的宽度。\n点「整理」：隐藏的东西会浅色出现在原来的位置，点眼睛隐藏 / 恢复；＋ 点在哪里就加在哪里（新颜色、新品类、新渠道）；点表头名字改简称；按住拖动排序。\n寄售店的格子是现在还在店里的数量，旁边的小字是累计卖出。';
  return `<div class="tools st">
    <input type="search" id="q" placeholder="搜索名称 / 款号 / 条码" value="${esc(ui.q)}">
    <div class="seg">${[['', '全部'], ...CATS4.map(c => [c, c])].map(([k, l]) => `<button data-act="cat" data-v="${k}" class="${ui.cat === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="seg">${[['all', '全部'], ['stock', '有库存']].map(([k, l]) => `<button data-act="show" data-v="${k}" class="${(ui.show === 'stock' ? 'stock' : 'all') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${ed ? `<button class="primary" data-act="edit">完成整理</button><span class="edhint">浅色 = 已隐藏，点眼睛恢复；点表头名字改简称</span><button data-act="vis" title="按 分类 → 品类 → 产品 一次勾选">批量勾选</button>`
      : `<button data-act="edit" title="隐藏 / 恢复、加新颜色 / 品类 / 渠道、排序、改表头简称">整理${nHid ? `<span class="badge">${nHid} 项隐藏</span>` : ''}</button>`}
    <button class="help" title="${esc(HELP)}">?</button>
    <span class="tot">本仓 <b>${wh}</b>　在店 <b>${out}</b>　进货 <b>${S.products.reduce((a, p) => a + m[p.id].in, 0)}</b>　卖出 <b>${S.products.reduce((a, p) => a + m[p.id].sold, 0)}</b><span class="val" title="按本仓 + 寄售在店的数量算（灯架也算）。成本 = 成本价 × 数量${noCost ? `，有 ${noCost} 个有库存的产品还没填成本，没算进去` : ''}；货值 = 零售价 × 数量${noPrice ? `，有 ${noPrice} 个没填售价，没算进去` : ''}。">　成本 <b>${val ? money(val) : '未填'}</b>　货值 <b>${money(retail)}</b>${noCost ? '<i>*</i>' : ''}</span></span></div>
  ${(() => { const neg = S.tx.filter(t => t.type === 'in' && t.qty < 0 && t.auto); return neg.length ? `<p class="warnline">有 ${neg.length} 笔表格录入的进货是负数（${[...new Set(neg.map(t => pname(P(t.pid))))].slice(0, 3).map(esc).join('、')}${neg.length > 3 ? ' 等' : ''}）。如果不是退回工厂，多半是以前把「这次进了多少」填进了累计格。<button class="link" data-act="golog" data-t="in">去流水看看 →</button>　填错的在流水页删掉那一笔，再到进货格重新填这次的数量。</p>` : ''; })()}
  <div class="wrap grid ${ed ? 'editing' : ''}" style="--c1w:${C1W}px"><table><thead><tr>${h1}</tr><tr>${h2}</tr></thead><tbody>${rows || `<tr><td colspan="${ncol}" class="empty">没有符合的产品</td></tr>`}</tbody></table></div>
  <div id="sbar" class="sbar"><span class="hint">鼠标停在格子上，这里显示明细和最近记录。回车存好并跳到下一行，Tab 跳到右边。</span></div><datalist id="serlist">${[...new Set(S.products.map(p => p.series))].map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
}

/* ---------- 流水 ---------- */
function vLedger() {
  let list = S.tx.filter(t => (ui.lh || !t.hist) && (!ui.lp || t.pid === ui.lp) && (!ui.lt || t.type === ui.lt) && (!ui.lc || t.ch === ui.lc) && (!ui.lq || match(P(t.pid) || {}, ui.lq)));
  list = list.slice().reverse();
  const n = list.length; list = list.slice(0, ui.lmax);
  const rows = list.map(t => `<tr><td>${esc(t.date)}</td><td>${esc(TYPES[t.type]?.l || t.type)}</td><td>${esc(pname(P(t.pid)))}</td><td class="sku">${esc(P(t.pid)?.sku)}</td><td>${esc(t.ch ? C(t.ch)?.name || t.ch : '')}</td>${num(t.qty)}<td>${esc(t.by)}</td><td>${esc(t.note)}</td><td><button class="sm" data-act="del" data-id="${t.id}">删除</button></td></tr>`).join('');
  return `<div class="tools">${ui.lp && P(ui.lp) ? `<button class="chip on" data-act="lpclear" title="点一下看全部产品">只看：${esc(pname(P(ui.lp)))}　×</button>` : ''}<input type="search" id="lq" placeholder="搜索产品 / 款号 / 条码" value="${esc(ui.lq)}">
    <select id="lt"><option value="">全部类型</option>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${ui.lt === k ? 'selected' : ''}>${v.l}</option>`).join('')}</select>
    <select id="lc"><option value="">全部渠道</option>${S.channels.map(c => `<option value="${c.id}" ${ui.lc === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <label><input type="checkbox" id="lh" ${ui.lh ? 'checked' : ''}>显示历史导入</label><span class="hint">${n} 条</span></div>
  <div class="wrap"><table><thead><tr><th>日期</th><th>类型</th><th>产品</th><th>款号</th><th>渠道</th><th class="n">数量</th><th>记录人</th><th>备注</th><th></th></tr></thead>
  <tbody>${rows || `<tr><td colspan="9" class="empty">${ui.lh ? '没有记录' : '还没有新的记录。旧表导入的数据勾选「显示历史导入」可以看到。'}</td></tr>`}</tbody></table></div>
  ${n > ui.lmax ? '<div class="tools"><button data-act="more">显示更多</button></div>' : ''}`;
}

/* ---------- 渠道单价 ---------- */
const rateOf = c => c.rate != null ? c.rate : (c.type === 'consign' ? 0.6 : 1);
function priceFor(p, c) {
  const o = S.cprice && S.cprice[c.id] && S.cprice[c.id][p.id];
  if (o != null) return o;
  const r = S.crate && S.crate[c.id] && S.crate[c.id][p.id];
  return p.price == null ? null : Math.round(p.price * (r != null ? r : rateOf(c)) * 100) / 100;
}
function setPrice(cid, pid, v) {
  S.cprice = S.cprice || {}; S.cprice[cid] = S.cprice[cid] || {}; S.crate = S.crate || {}; S.crate[cid] = S.crate[cid] || {};
  if (typeof v === 'string') {   // 产品页里可以写「395」（一口价）、「40%」或「4折」（比例）
    const t = v.trim(), m = /^(\d+(?:\.\d+)?)\s*(%|折)$/.exec(t);
    delete S.crate[cid][pid];
    if (m) { S.crate[cid][pid] = m[2] === '%' ? Number(m[1]) / 100 : Number(m[1]) / 10; v = null; } else v = t === '' ? null : Number(t);
  }
  if (v == null || isNaN(v)) delete S.cprice[cid][pid]; else S.cprice[cid][pid] = v;
  save();
}
const lastMonth = () => { const d = new Date(); d.setDate(0); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };

/* ---------- 寄售对账 ---------- */
function vSettle() {
  ui.smode = 'sold'; const m = compute(), left = false;
  const cons = S.channels.filter(c => c.type === 'consign'), drops = S.channels.filter(c => c.type === 'drop' && c.active !== false);
  const inStore = c => S.products.reduce((a, p) => a + (m[p.id].ch[c.id] || 0), 0);
  if (!ui.sch || !C(ui.sch) || !['consign', 'drop'].includes(C(ui.sch).type)) ui.sch = (cons.find(c => c.active !== false && inStore(c) > 0) || cons[0] || drops[0] || {}).id || '';
  const shopBar = `<div class="tools shops">${cons.filter(c => c.active !== false || inStore(c)).map(c => `<button data-act="sch" data-id="${c.id}" class="${ui.sch === c.id ? 'on' : ''}">${esc(c.name)} <small>${inStore(c)}</small></button>`).join('')}${drops.map(c => `<button data-act="sch" data-id="${c.id}" class="${ui.sch === c.id ? 'on' : ''}">${esc(c.name)} <small>代发</small></button>`).join('')}</div>`;
  if (C(ui.sch) && C(ui.sch).type === 'drop') return vDrop(m, shopBar);
  const ch = C(ui.sch), imp = ui.simp && ui.simp.ch === ui.sch && !ui.simp.o ? ui.simp : null;
  const ps = S.products.filter(p => (m[p.id].ch[ui.sch] || 0) !== 0);
  const total = ps.reduce((a, p) => a + m[p.id].ch[ui.sch], 0);
  const rows = ps.map(p => { const n = m[p.id].ch[ui.sch], pr = priceFor(p, ch); return `<tr data-pid="${p.id}" data-have="${n}"><td class="nm" style="${swatch(p)}">${esc(pname(p))}</td><td class="n ${n < 0 ? 'neg' : ''}" ${n < 0 ? 'title="卖出的比系统里记的发货多，说明有补货没登记"' : ''}>${n}</td><td class="ed"><input class="num sold" type="number" min="0" max="${n}" inputmode="numeric"></td><td class="ed"><input class="num leftin" type="number" min="0" max="${n}" inputmode="numeric" value="${n}"></td>${imp && (imp.m || imp.f) ? '<td class="n bill"></td>' : ''}<td class="ed"><input class="num sp" type="number" min="0" step="0.01" inputmode="decimal" value="${pr ?? ''}" placeholder="单价"></td><td class="n amt"></td></tr>`; }).join('');
  // 以前的对账
  const list = (S.settles || []).filter(x => x.ch === ui.sch).slice().reverse().sort((a, b) => (b.manual ? b.date.slice(0, 7) : b.month || '').localeCompare(a.manual ? a.date.slice(0, 7) : a.month || ''));
  const hrows = list.map(x => {
    if (x.kind === 'calib') {
      let r = `<tr class="hrow" data-act="sopen" data-id="${x.id}"><td>${ui.sopen[x.id] ? '－' : '＋'} ${x.manual ? '手动校准在店数量' : `在店数量校准（截至 ${esc(x.month)}）`}${x.manual && x.src ? `<span class="hint">　${esc(x.src)}</span>` : ''}</td><td class="n">${x.lines.length} 款有调整</td><td class="n"></td><td>${esc(x.date)} 登记 · ${esc(x.by)}</td><td><button class="sm" data-act="unsettle" data-id="${x.id}">撤销</button></td></tr>`;
      if (ui.sopen[x.id]) r += `<tr class="det"><td colspan="5"><table class="lines"><thead><tr><th>产品</th><th class="n">校准前</th><th class="n">校准后</th><th class="n">调整</th><th>差异去向</th></tr></thead><tbody>${x.lines.map(l => `<tr><td>${esc(pname(P(l.pid)))}</td><td class="n">${l.from}</td><td class="n">${l.to}</td><td class="n">${l.to - l.from > 0 ? '+' : ''}${l.to - l.from}</td><td>${l.how && CAL_HOW[l.how] ? esc(CAL_HOW[l.how].l) + '<span class="hint">（' + CAL_HOW[l.how].fx + '）</span>' : '<span class="hint">没写去向：只改了在店数量，本仓和卖出都没动</span>'}</td></tr>`).join('')}</tbody></table><div>${x.manual ? '原因' : '依据'}：${esc(x.src)}。</div></td></tr>`;
      return r;
    }
    const n = x.lines.reduce((a, l) => a + l.qty, 0), amt = Math.round(x.lines.reduce((a, l) => a + (l.price != null ? l.qty * l.price : 0), 0) * 100) / 100, noPrice = x.lines.some(l => l.price == null), nb = (x.backs || []).reduce((a, l) => a + l.qty, 0);
    const lname = l => l.pid && P(l.pid) ? pname(P(l.pid)) : (l.name || '') + '（还没对上产品，没有扣库存）';
    let r = `<tr class="hrow" data-act="sopen" data-id="${x.id}"><td>${ui.sopen[x.id] ? '－' : '＋'} ${esc(x.month || x.date)} 结算${x.calib ? '（按剩余数校准）' : ''}${x.memo ? `<span class="hint">　${esc(x.memo)}</span>` : ''}</td><td class="n">卖出 ${n} 件${nb ? `<small class="sold">召回 / 调货 ${nb}（待确认）</small>` : ''}</td><td class="n">${money(amt)}${noPrice ? ' *' : ''}</td><td>${esc(x.date)} 登记 · ${esc(x.by)}</td><td><button class="sm" data-act="unsettle" data-id="${x.id}">撤销</button></td></tr>`;
    if (ui.sopen[x.id]) r += `<tr class="det"><td colspan="5"><table class="lines"><thead><tr><th>产品</th><th class="n">卖出</th><th class="n">结算单价</th><th class="n">金额</th></tr></thead><tbody>${x.lines.map(l => `<tr><td>${esc(lname(l))}${l.note ? `<span class="hint">　${esc(l.note)}</span>` : ''}</td><td class="n">${l.qty}</td><td class="n">${money(l.price)}</td><td class="n">${l.price == null ? '—' : money(Math.round(l.qty * l.price * 100) / 100)}</td></tr>`).join('')}${(x.backs || []).map(l => `<tr><td>${esc(pname(P(l.pid)))}<span class="hint">　${esc(l.note || '品牌召回')}，账单上写的，去向待确认，暂时没计入库存</span></td><td class="n">−${l.qty}</td><td class="n"></td><td class="n">—</td></tr>`).join('')}</tbody></table>${x.src ? `<div>来源：${esc(x.src)}</div>` : ''}${noPrice ? '<div>* 有的产品当时没填单价，金额不完整</div>' : ''}${x.priceNote ? `<div>${esc(x.priceNote)}</div>` : ''}</td></tr>`;
    return r;
  }).join('');
  if (ui.scal) {
    const cps = S.products.filter(p => (m[p.id].ch[ui.sch] || 0) !== 0 || ui.scalAdd.includes(p.id));
    const crow = cps.map(p => { const n = m[p.id].ch[ui.sch] || 0; return `<tr data-pid="${p.id}" data-have="${n}"><td class="nm" style="${swatch(p)}">${esc(pname(p))}</td><td class="n ${n < 0 ? 'neg' : ''}">${n}</td><td class="ed"><input class="num calin" type="number" min="0" inputmode="numeric" value="${Math.max(0, n)}"></td><td class="n caldiff">${n < 0 ? '+' + (-n) : ''}</td><td class="calhow">${calSelect(n < 0 ? -n : 0)}</td></tr>`; }).join('');
    return `<p class="note">店里的实际数量和系统对不上时用。改好「实际在店」后，每一处差异都要选它<b>去了哪里 / 从哪里来</b>：<br>店里少了 → 退回本仓（本仓 +）、其实卖掉了（算卖出）、丢失 / 损坏 / 样品（记为损耗）；店里多了 → 发货漏登（本仓 −）、盘点多出（本仓不变）。每次校准都留记录，可以撤销。</p>
    ${shopBar}
    <div class="wrap"><table class="settle"><thead><tr><th>产品</th><th class="n">系统里在店</th><th class="n">实际在店</th><th class="n">调整</th><th>差异去向</th></tr></thead><tbody>${crow || '<tr><td colspan="5" class="empty">这家店现在没有记录</td></tr>'}
    <tr class="add"><td colspan="5"><div class="addrow"><input id="caladd" list="plist3" placeholder="＋ 这家店还有别的产品，输入名字选一个"><datalist id="plist3">${S.products.filter(p => p.active !== false && !cps.includes(p)).map(x => `<option value="${esc(plabel(x))}">`).join('')}</datalist></div></td></tr></tbody></table></div>
    <div class="tools"><label>原因 <input id="calwhy" placeholder="比如：店铺退货 2 件、月底盘点" style="width:280px"></label><label>登记日期 <input type="date" id="sdate" value="${today()}"></label><button class="primary" data-act="calsave">保存校准</button><button data-act="scal">取消</button><p class="msg" id="smsg"></p></div>
    ${hrows ? `<h3 class="sub" id="hist">${esc(ch.name)} 的对账记录（点开看明细）</h3><div class="wrap hist"><table><tbody>${hrows}${histTotal(ch.id)}</tbody></table></div>` : ''}`;
  }
  let impBar = '';
  if (imp && imp.m) impBar = `<div class="tools imp"><b>${esc(imp.src || '粘贴的账单')}</b><span class="hint">是按月的进销存表，取哪个月？</span><select id="smi">${imp.m.months.map((x, i) => `<option value="${i}" ${i === imp.mi ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select><span class="hint" id="spres"></span><button class="sm" data-act="sclear">取消导入</button></div>`;
  else if (imp) impBar = `<div class="tools imp"><b>${esc(imp.f && imp.f.title ? imp.f.title : imp.src || '粘贴的账单')}</b><span class="hint" id="spres"></span><button class="sm" data-act="sclear">取消导入</button></div>`;
  return `<p class="note">每月收到店铺账单后：① 点店铺　② 导入账单或照着填数　③ 核对单价和金额　④ 保存。「账单上卖出」和「对账后还在店」填哪一个都行，另一个自动算。库存页那家店的数量会自动更新，每次对账都留有明细。</p>
  ${shopBar}
  ${rows ? `<div class="tools"><button data-act="sfile">导入账单 Excel</button><input type="file" id="sfile" accept=".xlsx,.xls,.csv" hidden>
    <button data-act="fillsold">全部卖完</button>
    <button data-act="scal">校准在店数量</button>
    ${list.length ? `<button class="link jump" data-act="tohist">已有 ${list.length} 条对账记录，点这里看 ↓</button>` : ''}
    <span class="hint">这家店我们拿 ${Math.round(rateOf(ch) * 100)}%（在「渠道」页改）</span>
    <details class="paste"><summary>没有 Excel 文件？从表格复制粘贴</summary><div><textarea id="spaste" rows="5" placeholder="选中账单表格（要有品名、款号或条码，以及数量），复制后粘贴到这里"></textarea><div class="tools"><button data-act="sparse">识别并填入</button></div></div></details></div>${impBar}` : ''}
  <div class="wrap"><table class="settle"><thead><tr><th>产品</th><th class="n">系统里在店</th><th class="n">账单上卖出</th><th class="n">对账后还在店</th>${imp && (imp.m || imp.f) ? '<th class="n">账单上的存</th>' : ''}<th class="n">结算单价</th><th class="n">金额</th></tr></thead>
  <tbody>${rows || `<tr><td colspan="6" class="empty">这家店现在没有我们的货</td></tr>`}</tbody>
  ${rows ? `<tfoot><tr><td>合计</td><td class="n">${total}</td><td class="n" id="sin">0</td><td class="n" id="sout">${left ? 0 : total}</td>${imp && (imp.m || imp.f) ? '<td></td>' : ''}<td></td><td class="n" id="samt">¥0</td></tr></tfoot>` : ''}</table></div>
  ${rows ? `<div class="tools"><label>结算月份 <input type="month" id="smonth" value="${lastMonth()}"></label><label>登记日期 <input type="date" id="sdate" value="${today()}"></label><button class="primary" data-act="settle">保存对账</button><p class="msg" id="smsg"></p></div>` : ''}
  ${hrows ? `<h3 class="sub" id="hist">${esc(ch.name)} 的对账记录（点开看明细）</h3><div class="wrap hist"><table><tbody>${hrows}${histTotal(ch.id)}</tbody></table></div>` : ''}`;
}
// 读一行：返回这次卖出的件数；null = 没填；NaN = 填错
function soldOf(tr) {
  const have = Number(tr.dataset.have), raw = tr.querySelector('.sold').value;
  if (raw === '') return null;
  const v = Number(raw); if (!Number.isInteger(v) || v < 0 || v > have) return NaN;
  return ui.smode === 'left' ? have - v : v;
}
function settleSum() {
  let a = 0, b = 0, amt = 0;
  document.querySelectorAll('#view tr[data-pid]').forEach(tr => {
    const have = Number(tr.dataset.have), s = soldOf(tr), i = tr.querySelector('.sold'), bad = Number.isNaN(s), left = ui.smode === 'left';
    const pr = tr.querySelector('.sp').value === '' ? null : Number(tr.querySelector('.sp').value);
    i.classList.toggle('bad', bad); tr.classList.toggle('done', !!s);
    const after = have - (s || 0);
    const li = tr.querySelector('.leftin'); if (document.activeElement !== li) li.value = bad ? '' : after;
    const amtEl = tr.querySelector('.amt'), ba = tr.dataset.bamt, mine = s && pr != null ? s * pr : 0, off = ba !== undefined && !bad && Math.abs(Number(ba) - mine) > 0.011;
    amtEl.textContent = (s && !bad ? (pr == null ? '缺单价' : money(mine)) : '') + (off ? ` ≠ 账单 ${money(Number(ba))}` : ''); amtEl.classList.toggle('neg', off);
    const bill = tr.querySelector('.bill'); if (bill && bill.dataset.v !== undefined && bill.dataset.v !== '') { const ok = Number(bill.dataset.v) === after; bill.textContent = bill.dataset.v + (ok ? '' : ' ≠'); bill.classList.toggle('neg', !ok); }
    if (bad) return;
    a += Number(i.value) || 0; b += left ? (s || 0) : after; if (s && pr != null) amt += s * pr;
  });
  if ($('#sin')) { $('#sin').textContent = a; $('#sout').textContent = b; $('#samt').textContent = money(amt); }
}
/* 导入账单：Excel 文件或粘贴的表格 → 二维数组 → 识别 */
const nz = x => String(x || '').replace(/福图|[\s\-—–·・\/【】（）()]/g, '');
function lcs(a, b) { let best = 0; const prev = new Array(b.length + 1).fill(0); for (let i = 1; i <= a.length; i++) { let diag = 0; for (let j = 1; j <= b.length; j++) { const t = prev[j]; prev[j] = a[i - 1] === b[j - 1] ? diag + 1 : 0; if (prev[j] > best) best = prev[j]; diag = t; } } return best; }
function billMatch(cells, ps) {   // cells[0] 是品名，其余是条码 / 款号等
  const line = nz(cells.join(' ')), name = String(cells[0] || '').trim(), nn = nz(name);
  let c = ps.filter(p => p.barcode && cells.includes(p.barcode));
  if (c.length !== 1) c = ps.filter(p => p.sku && cells.includes(p.sku));
  if (c.length !== 1) {
    const grams = p => { const t = nz(p.en) + '|' + nz(p.name), g = new Set(); for (let i = 0; i < t.length - 1; i++) if (!t.slice(i, i + 2).includes('|')) g.add(t.slice(i, i + 2)); return g; };
    const G = ps.map(grams), cnt = {}; G.forEach(g => g.forEach(x => { cnt[x] = (cnt[x] || 0) + 1; }));
    const sc = ps.map((p, pi) => {
      const en = nz(p.en), l = nn ? lcs(nn, en + nz(p.series) + nz(p.name)) : 0, uniq = [...G[pi]].filter(x => cnt[x] === 1 && line.includes(x)).length;
      const base = (en && line.includes(en) ? 100 : 0) + (name && name === p.name ? 60 : 0) + (nn.length >= 2 && en.includes(nn) ? 50 : 0) + (l >= 3 ? l * 2 : 0);
      return base ? base + (p.name && line.includes(nz(p.name)) ? nz(p.name).length : 0) + uniq * 0.5 : 0;
    });
    const mx = Math.max(0, ...sc); c = mx > 0 ? ps.filter((p, i) => sc[i] === mx) : [];
  }
  return c.length === 1 ? c[0] : null;
}
function detectFlat(rows) {   // 一行一个产品、带表头的结算单
  const hd = x => String(x).replace(/\s/g, '');
  const SOLD = /^销售$|^销量$|销售数量|本月销量|销量/;
  const h = rows.slice(0, 8).findIndex(r => r.some(x => SOLD.test(hd(x))) && r.some(x => /名称|品名|商品编码|条码/.test(hd(x))));
  if (h < 0) return null;
  const head = rows[h].map(hd), col = re => head.findIndex(x => re.test(x));
  const f = { name: col(/名称|品名|商品编码/), code: col(/条码|条形码/), sold: col(SOLD), left: col(/(期末|本月|月末|现有)库存/), retail: col(/零售|标准售价|^售价$/), disc: col(/折扣/), sprice: col(/结算单价|结算价/), samt: col(/结算金额|结算合计/) };
  if (f.name < 0 && f.code < 0) return null;
  const lines = [];
  for (let i = h + 1; i < rows.length; i++) { const r = rows[i]; if (/^(合计|总计|制表)/.test(hd(r[0]) || hd(r[1]))) break; if (r.some(x => x)) lines.push(r); }
  let month = '';
  for (const r of rows.slice(0, h)) for (const x of r) { const mm = /(?:(20\d\d)年)?(\d{1,2})月/.exec(x); if (mm && !month) { const now = new Date(); let y = mm[1] ? Number(mm[1]) : now.getFullYear(); if (!mm[1] && Number(mm[2]) > now.getMonth() + 1) y--; month = y + '-' + mm[2].padStart(2, '0'); } }
  if (!month) for (const r of rows.slice(0, h)) { const c = r.filter(x => x); const n = c.find(x => /^(1[0-2]|[1-9])$/.test(x)); if (n && c.length <= 2) { const now = new Date(); let y = now.getFullYear(); if (Number(n) > now.getMonth() + 1) y--; month = y + '-' + n.padStart(2, '0'); } }
  return lines.length ? { f, lines, month, title: /月/.test(String(rows[0].find(x => x) || '')) ? String(rows[0].find(x => x)) : (month ? month + ' 结算单' : String(rows[0].find(x => x) || '')) } : null;
}
const isNum = x => /^-?\d+(\.0+)?$/.test(String(x).trim());
const toNum = x => { const v = Number(String(x).replace(/[,¥￥\s]/g, '')); return String(x).trim() === '' || isNaN(v) ? null : v; };
function detectMatrix(rows) {   // 按月的「进 / 销 / 存」表
  const h = rows.findIndex(r => r.filter(x => String(x).trim() === '销').length >= 1 && r.some(x => String(x).trim() === '存'));
  if (h < 0) return null;
  const head = rows[h].map(x => String(x).trim()), top = (rows[h - 1] || []).map(x => String(x).trim()), months = [], seen = {};
  head.forEach((x, j) => {
    if (x !== '销') return;
    const jin = head.lastIndexOf('进', j), jleft = head.indexOf('存', j);
    let label = ''; for (let k = j; k >= 0 && !label; k--) label = top[k] || '';
    seen[label] = (seen[label] || 0) + 1;
    months.push({ label: (label || `第 ${months.length + 1} 组`) + (seen[label] > 1 ? `（第 ${seen[label]} 个）` : ''), jin: jin >= 0 && j - jin <= 2 ? jin : -1, j, jleft: jleft >= 0 && jleft - j <= 2 ? jleft : -1 });
  });
  const lines = [];
  for (let i = h + 1; i < rows.length; i++) { const r = rows[i].map(x => String(x).trim()); if (!r[0]) break; if (!r.slice(1).some(isNum)) break; lines.push(r); }
  if (!lines.length) return null;
  let mi = 0; months.forEach((mo, i) => { if (lines.some(r => isNum(r[mo.j]) || (mo.jleft >= 0 && isNum(r[mo.jleft])))) mi = i; });
  return { months, lines, mi };
}
function setImport(rows, src) {
  rows = rows.map(r => r.map(x => x == null ? '' : String(x).trim())).filter(r => r.some(x => x));
  if (!rows.length) return;
  const od = detectOrders(rows), isDrop = C(ui.sch).type === 'drop';
  if (isDrop || od) {
    if (isDrop && od) { ui.simp = { ch: ui.sch, src, o: od }; render(); return; }
    render(); if ($('#smsg')) $('#smsg').textContent = isDrop ? '这个文件不像订单明细（需要有「SKU名称」和「件数」两列）。' : '这个文件是订单明细，适用于代发店铺；寄售店请导入结算单。'; return;
  }
  const fl = detectFlat(rows);
  ui.simp = { ch: ui.sch, src, rows, f: fl, m: fl ? null : detectMatrix(rows) };
  if (ui.simp.m) ui.simp.mi = ui.simp.m.mi;
  if (fl) {   // 账单上的折扣和零售价，顺手补进系统
    const c = C(ui.sch), ds = [...new Set(fl.lines.map(r => toNum(r[fl.f.disc])).filter(x => x > 0 && x <= 1))], notes = [];
    if (fl.f.disc >= 0 && ds.length === 1 && Math.abs(rateOf(c) - ds[0]) > 1e-9) { c.rate = ds[0]; notes.push(`这家店的结算折扣按账单改成了 ${Math.round(ds[0] * 100)}%`); }
    if (fl.f.retail >= 0) { let n = 0; for (const r of fl.lines) { const p = billMatch([r[fl.f.name] || '', r[fl.f.code] || ''], S.products.filter(x => x.active !== false)), v = toNum(r[fl.f.retail]); if (p && p.price == null && v > 0) { p.price = v; n++; } } if (n) notes.push(`${n} 个产品原来没有零售价，按账单补上了`); }
    ui.simp.notes = notes; if (notes.length) save();
  }
  render();
}
function applyImport() {
  const imp = ui.simp; if (!imp || imp.o || imp.ch !== ui.sch || !$('#view table.settle')) return;
  const trs = [...document.querySelectorAll('#view tr[data-pid]')], ps = trs.map(tr => P(tr.dataset.pid)), tr = p => trs[ps.indexOf(p)];
  const miss = []; let n = 0, msg = '';
  if (imp.f) {
    const f = imp.f.f, left = ui.smode === 'left';
    for (const r of imp.f.lines) {
      const sold = toNum(r[f.sold]), lf = f.left >= 0 ? toNum(r[f.left]) : null, nm = r[f.name] || r[f.code];
      const p = billMatch([r[f.name] || '', r[f.code] || ''], ps);
      if (!p) { if (sold || lf) miss.push(nz(nm).slice(0, 14)); continue; }
      const t = tr(p), v = left ? lf : sold;
      if (v != null) { t.querySelector('.sold').value = v; n++; }
      const b = t.querySelector('.bill'); if (b) b.dataset.v = lf == null ? '' : lf;
      const sp = f.sprice >= 0 ? toNum(r[f.sprice]) : null;
      if (sp != null) { t.querySelector('.sp').value = sp; if (priceFor(p, C(ui.sch)) !== sp) setPrice(ui.sch, p.id, sp); }
      const am = f.samt >= 0 ? toNum(r[f.samt]) : null; if (am != null && !left) t.dataset.bamt = am;
    }
    msg = `填入 ${n} 款（取「${left ? '期末库存' : '销量'}」）` + (imp.notes && imp.notes.length ? '；' + imp.notes.join('；') : '');
    if (imp.f.month && $('#smonth') && !imp.monthSet) { $('#smonth').value = imp.f.month; imp.monthSet = true; }
    else if (imp.f.month && $('#smonth')) $('#smonth').value = imp.f.month;
  } else if (imp.m) {
    const mo = imp.m.months[imp.mi], left = ui.smode === 'left';
    for (const r of imp.m.lines) {
      const p = billMatch([r[0]], ps); if (!p) { miss.push(r[0]); continue; }
      const t = tr(p), v = left ? (mo.jleft >= 0 ? r[mo.jleft] : '') : r[mo.j];
      if (isNum(v)) { t.querySelector('.sold').value = Number(v); n++; }
      const b = t.querySelector('.bill'); if (b) b.dataset.v = mo.jleft >= 0 && isNum(r[mo.jleft]) ? Number(r[mo.jleft]) : '';
    }
    msg = `填入 ${n} 款（取「${left ? '存' : '销'}」这一列）`;
  } else {
    const hits = [];
    for (const cells of imp.rows) { const p = billMatch(cells, ps); if (p) hits.push({ p, cells }); else if (/\d/.test(cells.join(''))) miss.push(cells.join(' ').slice(0, 24)); }
    const score = {};
    for (const h of hits) { const have = Number(tr(h.p).dataset.have); h.cells.forEach((x, i) => { if (/^\d{1,4}$/.test(x) && Number(x) <= have && x !== h.p.barcode) score[i] = (score[i] || 0) + 1; }); }
    const col = Object.keys(score).sort((a, b) => score[b] - score[a] || a - b)[0];
    if (col != null) for (const h of hits) { const x = h.cells[col]; if (/^\d{1,4}$/.test(x || '')) { tr(h.p).querySelector('.sold').value = x; n++; } }
    msg = `填入 ${n} 行` + (col != null ? `（数量取第 ${Number(col) + 1} 列）` : '，没找到数量列');
  }
  settleSum();
  const bad = document.querySelectorAll('#view input.sold.bad').length;
  if ($('#spres')) $('#spres').textContent = msg + (bad ? `；${bad} 行超过了系统里的在店数（标红）` : '') + (miss.length ? `；账单里有、这家店系统里没有的：${miss.slice(0, 6).join(' / ')}${miss.length > 6 ? ' …' : ''}` : '') + '。保存前请对一遍。';
}

/* ---------- 代发订单明细：把店铺的商品标题对到我们的产品 ---------- */
const ORDER_RULES = [
  { fam: /灯笼/, series: '灯笼灯', plus: '灯架', vars: [[/粉紫|紫/, '紫'], [/橙/, '橙'], [/蓝/, '蓝'], [/鹅黄/, '鹅黄'], [/薄荷/, '薄荷'], [/柔粉|粉/, '柔粉'], [/黄/, '黄']] },
  { fam: /织影灯|走马灯/, series: '走马灯', plus: '灯架', vars: [[/曜金|铜钱/, '铜钱'], [/灼灼|桃花/, '桃花'], [/月松/, '月松'], [/雪竹/, '雪竹'], [/冷梅/, '冷梅'], [/灵龙/, '灵龙']] },
  { fam: /挂历|月历|日历/, series: '挂历', vars: [[/2027.*摇钱树|摇钱树.*2027/, '2027 摇钱树'], [/摇钱树/, '2026 摇钱树'], [/2026.*月华图|月华图/, '2026 月华图'], [/2025|月相挂历|月亮挂历/, '2025 月华图']] },
  { fam: /八角/, series: '八角', vars: [[/红/, '红'], [/蓝/, '蓝'], [/紫/, '紫'], [/黄|金/, '金']] },
  { fam: /聚宝|针织碗/, series: '针织碗', vars: [[/斗金|黄/, '黄'], [/烟紫|紫/, '紫'], [/橘橙|橙/, '橙'], [/青玉|玉/, '玉'], [/木兰/, '木兰'], [/桃花/, '桃花']] },
  { fam: /抱枕/, series: '抱枕', vars: [[/铜钱|黄/, '黄'], [/如意|蓝/, '蓝'], [/盘长|紫/, '紫'], [/柿蒂|橙/, '橙']] },
  { fam: /盖毯|针织毯/, series: '龙年', vars: [[/./, '毯']] },
  { fam: /条纹.*(托特|单肩)/, series: '条纹', vars: [[/紫/, '紫'], [/红/, '红'], [/蓝/, '蓝'], [/黄/, '黄'], [/绿/, '绿']] },
  { fam: /香插|线香|吉象|财鹿|锦鱼|喜鹊/, series: '香插', vars: [[/雪华|雪人/, '雪人'], [/春晓/, '春晓'], [/沧浪/, '沧浪'], [/离火/, '离火'], [/山峦/, '山峦'], [/菩提/, '菩提'], [/锦鱼/, '锦鱼'], [/财鹿/, '财鹿'], [/吉象/, '吉象'], [/喜鹊/, '喜鹊']] },
];
// 标题里「颜色分类 / 规格 / 款式」后面那一段才是变体；前面是店铺写的营销标题
function orderSpec(title) {
  const t = String(title).replace(/\s+/g, ' ').trim();
  const m = /(?:颜色分类|商品规格|规格|款式|颜色)\s*[:：]\s*(.+)$/.exec(t);
  return { t, spec: m ? m[1] : t };
}
function orderMatch(title, products, alias) {
  const { t, spec } = orderSpec(title), key = orderKey(title);
  if (alias && alias[key]) { const ps = alias[key].map(id => products.find(p => p.id === id)).filter(Boolean); if (ps.length) return ps; }
  for (const r of ORDER_RULES) {
    if (!r.fam.test(t)) continue;
    const pool = products.filter(p => p.series.includes(r.series));
    for (const [re, nm] of r.vars) {
      if (!re.test(spec)) continue;
      const p = pool.find(x => x.name.includes(nm)); if (!p) return null;
      const plus = r.plus ? pool.find(x => x.name.includes(r.plus)) : null;
      return plus ? [p, plus] : [p];
    }
    return null;
  }
  return null;
}
// 同一个产品的各种标题写法归成一个键，用来记住手动指定的对应
function orderKey(title) {
  const { t, spec } = orderSpec(title);
  const fam = (ORDER_RULES.find(r => r.fam.test(t)) || {}).series || t.replace(/【[^】]*】|卷宗商店|wallpaperstore|福图|FORPHOR|[|丨\s]/gi, '').slice(0, 12);
  return fam + '｜' + spec.replace(/[\[（(【].*$/, '').replace(/[\s·・]/g, '');
}
function orderMonth(x, prev) {
  const s = String(x || '').trim(); let m;
  if ((m = /^(20\d\d)[\/\-.](\d{1,2})[\/\-.]\d{1,2}/.exec(s))) return m[1] + '-' + m[2].padStart(2, '0');
  if ((m = /^(\d{1,2})\/\d{1,2}\/(\d\d)\b/.exec(s))) return '20' + m[2] + '-' + m[1].padStart(2, '0');
  return prev || '';
}
function detectOrders(rows) {   // 订单明细：一行一单，有「SKU名称 / 件数」
  const hd = x => String(x).replace(/\s/g, '');
  const h = rows.slice(0, 6).findIndex(r => r.some(x => /SKU名称|商品名称|宝贝标题/.test(hd(x))) && r.some(x => /件数|数量/.test(hd(x))) && r.some(x => /快递单号|运单号|物流单号|支付时间|下单时间|付款时间|收件/.test(hd(x))));
  if (h < 0) return null;
  const head = rows[h].map(hd), col = re => head.findIndex(x => re.test(x));
  const f = { title: col(/SKU名称|商品名称|宝贝标题/), qty: col(/件数|数量/), time: col(/支付时间|下单时间|付款时间/), track: col(/快递单号|运单号|物流单号/) };
  const lines = []; let prev = '';
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i], title = String(r[f.title] || '').trim(); if (!title) continue;
    const month = orderMonth(f.time >= 0 ? r[f.time] : '', prev); prev = month;
    const track = f.track >= 0 ? String(r[f.track] || '') : '';
    const notes = r.filter((x, j) => j !== f.title && j !== f.time && j > f.qty).join(' ');   // 件数右边的备注、单号等
    const shipped = /[A-Za-z]{0,4}\d{9,}/.test(track);
    const back = /退回|收到退货|退货单号|退货物流/.test(notes);
    const cancel = !back && /取消|拦截|无需发货|仅退款|退款/.test(notes) && (!shipped || /拦截/.test(notes));
    const q = parseInt(r[f.qty], 10);
    lines.push({ title, qty: isNaN(q) ? 1 : q, noQty: isNaN(q), month, status: back ? 'back' : cancel ? 'cancel' : 'ok' });
  }
  return lines.length ? { lines } : null;
}
function dropCalc(imp) {
  const agg = {}, un = {}; let cancelN = 0, last = '', first = '9', noQty = 0;
  for (const l of imp.o.lines) {
    if (l.month && l.month > last) last = l.month; if (l.month && l.month < first) first = l.month; if (l.noQty) noQty++;
    const ps = orderMatch(l.title, S.products, S.alias);
    if (!ps) { const k = orderKey(l.title), u = un[k] = un[k] || { n: 0, ex: l.title, a: '9', b: '' }; u.n += l.qty; if (l.month < u.a) u.a = l.month; if (l.month > u.b) u.b = l.month; continue; }
    if (l.status === 'cancel') { cancelN += l.qty; continue; }
    for (const p of ps) { const a = agg[p.id] = agg[p.id] || { out: 0, back: 0 }; a.out += l.qty; if (l.status === 'back') a.back += l.qty; }
  }
  return { agg, un, cancelN, last, first, noQty };
}
function vDrop(m, shopBar) {
  const ch = C(ui.sch), imp = ui.simp && ui.simp.ch === ui.sch && ui.simp.o ? ui.simp : null;
  let body = '';
  if (imp) {
    const d = dropCalc(imp); let A = 0, B = 0, SA = 0, SB = 0, nd = 0;
    const rows = S.products.map(p => {
      const a = d.agg[p.id] || { out: 0, back: 0 }, so = m[p.id].cum[ch.id] || 0, sb = m[p.id].retc[ch.id] || 0;
      if (!a.out && !a.back && !so && !sb) return '';
      A += a.out; B += a.back; SA += so; SB += sb; const dif = a.out !== so || a.back !== sb; if (dif) nd++;
      const dd = (x, y) => x === y ? '' : `<span class="neg">${x - y > 0 ? '+' : ''}${x - y}</span>`;
      return `<tr><td class="nm" style="${swatch(p)}">${esc(pname(p))}</td><td class="n">${a.out}</td><td class="n">${a.back || ''}</td><td class="n mute">${so}</td><td class="n mute">${sb || ''}</td><td class="n">${dd(a.out, so)}</td><td class="n">${dd(a.back, sb)}</td></tr>`;
    }).join('');
    const un = Object.entries(d.un).sort((a, b) => b[1].n - a[1].n);
    body = `<div class="tools imp"><b>${esc(imp.src)}</b><span class="hint">${imp.o.lines.length} 行订单，${esc(d.first)} 到 ${esc(d.last)}。另有 ${d.cancelN} 件已取消、没有发出，不计入。${d.noQty ? `有 ${d.noQty} 行没写件数，按 1 件算。` : ''}只读取商品名、件数、时间和备注，不保存收件人信息。</span><button class="sm" data-act="sclear">取消导入</button></div>
    ${un.length ? `<h3 class="sub">有 ${un.length} 种商品名没认出来（共 ${un.reduce((a, x) => a + x[1].n, 0)} 件），告诉我它是哪个产品，以后就记住了</h3><div class="wrap narrow2"><table><tbody>${un.map(([k, u]) => `<tr><td>${esc(k.replace('｜', ' · '))}<div class="hint">${esc(u.ex.slice(0, 46))}　${esc(u.a)} ~ ${esc(u.b)}</div></td><td class="n">${u.n} 件</td><td class="ed"><input list="plist2" data-alias="${esc(k)}" placeholder="选产品"></td></tr>`).join('')}</tbody></table></div><datalist id="plist2">${S.products.map(x => `<option value="${esc(plabel(x))}">`).join('')}</datalist>` : ''}
    <div class="wrap"><table class="settle"><thead><tr><th>产品</th><th class="n">明细里发出</th><th class="n">明细里退回</th><th class="n">系统里发出</th><th class="n">系统里退回</th><th class="n">发出差</th><th class="n">退回差</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td>合计</td><td class="n">${A}</td><td class="n">${B}</td><td class="n">${SA}</td><td class="n">${SB}</td><td class="n">${A - SA || ''}</td><td class="n">${B - SB || ''}</td></tr></tfoot></table></div>
    <div class="tools"><label>登记日期 <input type="date" id="sdate" value="${today()}"></label><button class="primary" data-act="dropsync" ${nd ? '' : 'disabled'}>按明细更新系统（${nd} 款有差异）</button><span class="hint">发出和退回都改成和明细一致，本仓跟着变。可以撤销。</span><p class="msg" id="smsg"></p></div>`;
  } else {
    body = `<div class="tools"><button data-act="sfile">导入订单明细 Excel</button><input type="file" id="sfile" accept=".xlsx,.xls,.csv" hidden><span class="hint">${esc(ch.name)} 是代发：导入他们的发货明细（从头到现在的完整表），系统逐款对比发出和退回的数量。</span><p class="msg" id="smsg"></p></div>`;
  }
  const list = (S.settles || []).filter(x => x.ch === ui.sch).slice().reverse();
  list.sort((a, b) => (b.kind === 'bill' ? b.month : '9').localeCompare(a.kind === 'bill' ? a.month : '9'));
  const hrows = list.map(x => {
    if (x.kind === 'bill') {
      const n = x.lines.reduce((a, l) => a + l.qty, 0);
      let r = `<tr class="hrow" data-act="sopen" data-id="${x.id}"><td>${ui.sopen[x.id] ? '－' : '＋'} ${esc(x.period || x.month)} 对账单${x.memo ? `<span class="hint">　${esc(x.memo)}</span>` : ''}</td><td class="n">卖出 ${n} 件　零售额 ${money(x.total)}${x.settle != null ? '　结算 ' + money(x.settle) : ''}</td><td>${esc(x.date)} 登记 · ${esc(x.by)}</td><td><button class="sm" data-act="unsettle" data-id="${x.id}">撤销</button></td></tr>`;
      if (ui.sopen[x.id]) r += `<tr class="det"><td colspan="4"><table class="lines"><thead><tr><th>账单上的品名</th><th>对应产品</th><th class="n">卖出</th><th class="n">零售价</th><th class="n">零售额</th></tr></thead><tbody>${x.lines.map(l => `<tr><td>${esc(l.name)}</td><td>${l.pid && P(l.pid) ? esc(pname(P(l.pid))) : '<span class="hint">账单没写颜色 / 还没对上</span>'}</td><td class="n">${l.qty}</td><td class="n">${money(l.retail)}</td><td class="n">${money(l.amt)}</td></tr>`).join('')}</tbody></table><div>来源：${esc(x.src)}。对账单只留记录，不改库存（发出数量以你们登记的为准）。</div></td></tr>`;
      return r;
    }
    let r = `<tr class="hrow" data-act="sopen" data-id="${x.id}"><td>${ui.sopen[x.id] ? '－' : '＋'} 按订单明细对齐（明细到 ${esc(x.month)}）</td><td class="n">发出 ${x.lines.reduce((a, l) => a + l.out, 0)}　退回 ${x.lines.reduce((a, l) => a + l.back, 0)}</td><td>${esc(x.date)} 登记 · ${esc(x.by)}</td><td><button class="sm" data-act="unsettle" data-id="${x.id}">撤销</button></td></tr>`;
    if (ui.sopen[x.id]) r += `<tr class="det"><td colspan="4"><table class="lines"><thead><tr><th>产品</th><th class="n">发出</th><th class="n">退回</th><th class="n">这次调整</th></tr></thead><tbody>${x.lines.map(l => `<tr><td>${esc(pname(P(l.pid)))}</td><td class="n">${l.out}</td><td class="n">${l.back || ''}</td><td class="n">${[l.dOut ? '发出 ' + (l.dOut > 0 ? '+' : '') + l.dOut : '', l.dBack ? '退回 ' + (l.dBack > 0 ? '+' : '') + l.dBack : ''].filter(Boolean).join('，') || '—'}</td></tr>`).join('')}</tbody></table><div>来源：${esc(x.src)}${x.keepWh ? '。这次只改了发出和退回的数，本仓保持原来的结存不变。' : ''}</div></td></tr>`;
    return r;
  }).join('');
  return `<p class="note">寄售店：每月导入结算单。代发店：导入发货明细，和系统逐款核对。</p>${shopBar}${body}
  ${hrows ? `<h3 class="sub">${esc(ch.name)} 的对账记录（点开看明细）</h3><div class="wrap hist"><table><tbody>${hrows}</tbody></table></div>` : ''}`;
}

/* ---------- 出货单：选店 → 填数量 → 出库并打印（A4） ----------
   出库后每一行记一条流水（寄售 = 寄出，订货 / 直营 / 代发 = 销售，赠送 = 赠送），流水上带 ship = 出货单 id，可整单撤销。
   出货单本身存在 S.ships：打印用的品名、款号、条码、零售价、收发货信息都在出库时存一份，以后重印内容不变。 */
const SHIP_TX = { consign: 'c_out', whole: 'sale', sale: 'sale', drop: 'sale', gift: 'gift' };
const SHIP_ORDER = ['consign', 'whole', 'sale', 'drop', 'gift'];
const SHIP_HINT = { consign: '寄售：记为「寄出」，货在店里、卖出前仍属于福图。', whole: '订货：对方直接买货，记为「销售」。', sale: '直营：记为「销售」。', drop: '代发：记为「销售」。', gift: '赠送：记为「赠送」。' };
const SHIP_FROM0 = { brand: '福图FORPHOR', company: '上海今天每天艺术设计有限公司', addr: '上海市徐汇区岳阳路 197 号华仁大厦 10B', mail: 'hello@forphor.com', by: 'Burke', bankName: '', bank: '', account: '', payNote: '' };
const r2 = v => Math.round(v * 100) / 100;
const discLabel = r => r >= 1 ? '按零售价' : `结算 ${String(r2(r * 10))} 折`;
const lineAmt = l => l.sp == null ? 0 : r2(l.sp * Math.max(0, l.qty - (l.sample || 0)));   // 样品不计价
const shipTotal = s => r2(s.lines.reduce((a, l) => a + lineAmt(l), 0));
function draftDisc(c) { return ui.sh.disc != null ? ui.sh.disc : c ? rateOf(c) : 1; }
function lineSP(p, c) {   // 这一单的结算单价：这一行手改的 > 这家店这款的特价 / 特别折扣 > 这一单的折扣 × 零售价
  const L = ui.sh.lines[p.id] || {}; if (L.p != null) return L.p; if (!c) return null; if (c.type === 'gift') return 0;
  const o = S.cprice && S.cprice[c.id] && S.cprice[c.id][p.id]; if (o != null) return o;
  const r = S.crate && S.crate[c.id] && S.crate[c.id][p.id]; return p.price == null ? null : r2(p.price * (r != null ? r : draftDisc(c)));
}
const SLOGAN = ['针织福意向往', 'knitted objects for living and wishing'];
const shipFrom = () => Object.assign({}, SHIP_FROM0, S.shipFrom || {});
const ships = () => (S.ships = S.ships || []);
const SDKEY = 'forphor-erp-ship-draft';
const SHIP_VIA = ['闪送', '邮寄', '自送', '自提'];   // 寄送方式只有这四种；快递单号只在「邮寄」时填
const normVia = v => { v = String(v || '').trim(); if (SHIP_VIA.includes(v)) return v; if (/闪送/.test(v)) return '闪送'; if (/自提/.test(v)) return '自提'; if (/自送|送货|上门/.test(v)) return '自送'; if (/顺丰|京东|EMS|邮政|中通|圆通|韵达|申通|极兔|德邦|快递|邮寄/i.test(v)) return '邮寄'; return ''; };
const newDraft = () => ({ ch: '', date: today(), via: '邮寄', track: '', by: shipFrom().by, lines: {}, find: '', no: '' });
ui.sh = (() => {
  try { const d = JSON.parse(localStorage.getItem(SDKEY)); if (d && d.lines) { const has = Object.values(d.lines).some(l => l.q > 0); return Object.assign(newDraft(), d, has ? {} : { date: today(), no: '' }); } } catch (e) {}
  return newDraft();
})();
ui.sh.via = normVia(ui.sh.via) || '邮寄';
const saveDraft = () => { try { localStorage.setItem(SDKEY, JSON.stringify(ui.sh)); } catch (e) {} };
const printName = p => String(p.series || '').replace(/（[^）]*）|\([^)]*\)/g, '').trim() + ' · ' + p.name;
const fmt0 = v => v == null || v === '' ? '' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });

function shipNo(date) {
  const k = 'FP' + String(date || today()).slice(2).replace(/-/g, '');
  const n = ships().map(s => s.no).filter(x => x && x.startsWith(k + '-')).map(x => parseInt(x.slice(k.length + 1), 10) || 0);
  return k + '-' + String((n.length ? Math.max(...n) : 0) + 1).padStart(2, '0');
}
function shipFromDraft() {
  const d = ui.sh, c = C(d.ch), to = (c && c.ship) || {};
  const lines = S.products.filter(p => d.lines[p.id] && d.lines[p.id].q > 0).map(p => ({ pid: p.id, name: printName(p), sku: p.sku || '', barcode: p.barcode || '', price: p.price ?? null, qty: d.lines[p.id].q, sample: d.lines[p.id].s || 0, color: colorOf(p) || '', sp: lineSP(p, c) }));
  return { no: d.no || shipNo(d.date), date: d.date || today(), ch: d.ch, chName: c ? c.name : '', type: c ? c.type : '', via: d.via, track: d.via === '邮寄' ? d.track : '', by: d.by,
    to: { org: to.org || (c ? c.name : ''), person: to.person || '', phone: to.phone || '', addr: to.addr || '' }, from: shipFrom(), lines,
    disc: draftDisc(c), pay: d.pay != null ? !!d.pay : !!(c && c.type !== 'gift') };
}

/* A4 版式：每页固定高度，行高固定，按行数分页。第一页带表头信息；最后一页带合计和签收栏 */
const SH_ROWS = { one: 17, first: 22, mid: 28, last: 23, keep: 3 };   // 每页最多几行；最后一页至少留 3 行和合计、签收栏在一起
function shipSplit(n, less = 0) {   // less：印结算和收款信息时，最后一页少放几行
  const R = { one: SH_ROWS.one - less, first: SH_ROWS.first, mid: SH_ROWS.mid, last: SH_ROWS.last - less, keep: SH_ROWS.keep };
  if (n <= R.one) return [n];
  const out = []; let left = n, first = true;
  while (left > 0) {
    const capLast = first ? R.one : R.last, cap = first ? R.first : R.mid;
    if (left <= capLast) { out.push(left); break; }
    const take = Math.min(cap, left - R.keep); out.push(take); left -= take; first = false;
  }
  return out;
}
function shipHTML(s) {
  const f = s.from || shipFrom(), t = s.to || {}, n = s.lines.length, pay = !!s.pay, split = shipSplit(n, pay ? 3 : 0), N = split.length;
  const pcs = s.lines.reduce((a, l) => a + l.qty, 0), tot = s.lines.reduce((a, l) => a + (l.price != null ? l.price * l.qty : 0), 0);
  const cs = s.type === 'consign', st = pay ? shipTotal(s) : 0, odd = pay && s.lines.some(l => l.sp != null && l.price != null && Math.abs(l.sp - l.price * s.disc) > 0.011);
  const note = cs ? '寄售货品在售出前归福图所有，按月结算。收货请当面核对数量。' : pay ? `收货请当面核对数量，如有差异请尽快联系我们。付款时请备注单号 ${s.no}。` : '收货请当面核对数量，如有差异请尽快联系我们。';
  const person = [t.person, t.phone].filter(Boolean).map(esc).join('　');
  const head = `<div class="pp-hd"><div class="pp-logo"><img src="assets/logo-en.svg" alt="FORPHOR"><small>${SLOGAN[0]}<em>${SLOGAN[1]}</em></small></div><div class="pp-t"><b>出货单</b><span>Packing List</span></div></div><div class="pp-rule"></div>
    <div class="pp-meta"><div class="no"><span class="lab">单号</span><b>${esc(s.no)}</b></div><div><span class="lab">发货日期</span><b>${esc(s.date)}</b></div><div><span class="lab">出货类型</span><b>${esc(CH_TYPES[s.type] || '—')}</b></div><div><span class="lab">寄送方式 / 单号</span><b>${esc([s.via, s.track].filter(Boolean).join(' ') || '—')}</b></div></div>
    <div class="pp-party"><div><div class="v"><span>发</span><span>货</span></div><div class="c"><b>${esc(f.brand)}</b><span class="ln">${esc(f.company)}</span><i class="ad">${esc(f.addr)}</i><i class="ln">${esc(f.mail)}</i></div></div><div><div class="v"><span>收</span><span>货</span></div><div class="c"><b>${esc(t.org || '—')}</b>${person ? `<span class="ln">${person}</span>` : ''}${t.addr ? `<i class="ad">${esc(t.addr)}</i>` : ''}</div></div></div>`;
  const cont = `<div class="pp-hd sm"><div class="pp-logo"><img src="assets/logo-en.svg" alt="FORPHOR"></div><div class="pp-t"><b>出货单</b><span>${esc(s.no)}　续</span></div></div><div class="pp-rule"></div>`;
  const nt = l => l.sample ? (pay ? `样品 ${l.sample} 不计价` : `含样品 ${l.sample}`) : '';
  const row = (l, i) => pay
    ? `<tr><td class="i">${i}</td><td class="nm"><span class="sw" style="${l.color ? 'background:' + l.color : ''}"></span>${esc(l.name)}</td><td class="code">${esc(l.sku || '—')}</td><td class="bc">${esc(l.barcode)}</td><td class="r">${fmt0(l.price)}</td><td class="r sp">${fmt0(l.sp)}</td><td class="q">${l.qty}</td><td class="r amt">${l.sp != null ? fmt0(lineAmt(l)) : ''}</td><td class="nt">${nt(l)}</td></tr>`
    : `<tr><td class="i">${i}</td><td class="nm"><span class="sw" style="${l.color ? 'background:' + l.color : ''}"></span>${esc(l.name)}</td><td class="code">${esc(l.sku || '—')}</td><td class="bc">${esc(l.barcode)}</td><td class="r">${fmt0(l.price)}</td><td class="q">${l.qty}</td><td class="nt">${nt(l)}</td></tr>`;
  const cols = pay ? '<colgroup><col style="width:7mm"><col><col style="width:23mm"><col style="width:25mm"><col style="width:13mm"><col style="width:14mm"><col style="width:10mm"><col style="width:17mm"><col style="width:22mm"></colgroup>'
    : '<colgroup><col style="width:8mm"><col><col style="width:30mm"><col style="width:35mm"><col style="width:18mm"><col style="width:13mm"><col style="width:22mm"></colgroup>';
  const th = pay ? '<thead><tr><th class="i">序</th><th>品名</th><th>款号</th><th>条码</th><th class="r">零售价</th><th class="r">结算价</th><th class="r">数量</th><th class="r">金额</th><th>备注</th></tr></thead>'
    : '<thead><tr><th class="i">序</th><th>品名</th><th>款号</th><th>条码</th><th class="r">零售价</th><th class="r">数量</th><th>备注</th></tr></thead>';
  const disc = s.disc != null ? `${discLabel(s.disc)}${odd ? '（个别款另议）' : ''}` : '';
  const tf = pay
    ? `<tfoot><tr><td></td><td>合计</td><td colspan="2">${n}<span class="s">款</span>${pcs}<span class="s">件</span></td><td class="r" colspan="3"><span class="s">零售总额</span>¥ ${fmt0(tot)}</td><td colspan="2" class="nt">${esc(disc)}</td></tr>
       <tr class="pay"><td></td><td colspan="3">${cs ? '结算参考　<span class="s">按每月实际售出结算</span>' : '结算金额'}</td><td class="r" colspan="4">¥ ${fmt0(st)}</td><td class="nt">${cs ? '参考' : '应付'}</td></tr></tfoot>`
    : `<tfoot><tr><td></td><td>合计</td><td colspan="2">${n}<span class="s">款</span>${pcs}<span class="s">件</span></td><td class="r" colspan="2">¥ ${fmt0(tot)}</td><td class="nt">零售总额</td></tr></tfoot>`;
  const bank = pay && (f.bankName || f.bank || f.account) ? `<div class="pp-meta pp-pay"><div><span class="lab">收款户名</span><b>${esc(f.bankName || f.company)}</b></div><div><span class="lab">开户银行</span><b>${esc(f.bank || '—')}</b></div><div><span class="lab">银行账号</span><b>${esc(f.account || '—')}</b></div></div>${f.payNote ? `<p class="pp-paynote">${esc(f.payNote)}</p>` : ''}` : '';
  const foot = `<div class="pp-foot">${bank}<p class="pp-note">${note}</p><div class="pp-sign"><div><span class="lab">发货人</span><b>${esc(s.by)}</b></div><div><span class="lab">收货人签字</span></div><div><span class="lab">签收日期</span></div></div></div>`;
  let i0 = 0, html = '';
  split.forEach((k, pi) => {
    const last = pi === N - 1;
    const rows = s.lines.slice(i0, i0 + k).map((l, j) => row(l, i0 + j + 1)).join('') || `<tr class="none"><td></td><td colspan="${pay ? 8 : 6}">还没有填出货数量</td></tr>`;
    i0 += k;
    html += `<div class="pp ${pay ? 'paid' : ''}">${pi ? cont : head}<table class="pp-tb">${cols}${th}<tbody>${rows}</tbody>${last ? tf : ''}</table>${last ? foot : ''}<div class="pp-colo"><span>${esc(f.brand)}　forphor.com</span><span>${esc(s.no)}　第 ${pi + 1} / ${N} 页</span></div></div>`;
  });
  return html;
}
let shipPrinting = false;
function printShip(s) {
  let el = $('#print'); if (!el) { el = document.createElement('div'); el.id = 'print'; document.body.appendChild(el); }
  el.innerHTML = shipHTML(s); document.body.classList.add('pship');
  const t0 = document.title, name = `${s.date}-出货单-${s.chName || ''}-${s.no}`;
  const imgs = [...el.querySelectorAll('img')];
  Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))).then(() => { shipPrinting = true; document.title = name; window.print(); document.title = t0; shipPrinting = false; });
}
/* 在出货页直接按 ⌘P：印当前这张草稿（不出库）；其他页面照常打印 */
window.addEventListener('beforeprint', () => {
  if (shipPrinting) return;
  if (view !== 'ship') { document.body.classList.remove('pship'); return; }
  let el = $('#print'); if (!el) { el = document.createElement('div'); el.id = 'print'; document.body.appendChild(el); }
  el.innerHTML = shipHTML(shipFromDraft()); document.body.classList.add('pship');
});
window.addEventListener('afterprint', () => document.body.classList.remove('pship'));
/* ---------- 出货单下载：PDF / Excel（库放在 assets 里，第一次用到时才加载） ---------- */
const LIBS = {};
function loadLib(src, ready) {
  if (ready()) return Promise.resolve();
  return LIBS[src] || (LIBS[src] = new Promise((ok, no) => { const el = document.createElement('script'); el.src = src + '?v=' + APP_VERSION; el.onload = ok; el.onerror = () => { delete LIBS[src]; el.remove(); no(new Error('没加载到 ' + src.split('/').pop() + '，请确认 assets 文件夹已上传')); }; document.head.appendChild(el); }));
}
const shipName = s => `${s.date}-出货单-${s.chName || ''}-${s.no}`;
function saveBlob(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000); }
const waitImgs = el => Promise.all([...el.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
/* PDF：把和预览、打印同一份 A4 版式逐页画下来，直接存成 PDF，不弹打印窗口 */
async function shipPDF(s) {
  await Promise.all([loadLib('assets/html2canvas.min.js', () => window.html2canvas), loadLib('assets/jspdf.umd.min.js', () => window.jspdf)]);
  const box = document.createElement('div'); box.className = 'pdfwork'; box.innerHTML = shipHTML(s); document.body.appendChild(box);
  try {
    const lg = await logoPNG(); if (lg) box.querySelectorAll('.pp-logo img').forEach(i => { i.src = lg.data; });   // SVG logo 直接画会变黑块，先转 PNG
    await waitImgs(box); if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    const pages = [...box.querySelectorAll('.pp')];
    for (let i = 0; i < pages.length; i++) {
      const cv = await window.html2canvas(pages[i], { scale: 2.5, backgroundColor: '#ffffff', logging: false, useCORS: true });
      if (i) pdf.addPage('a4', 'portrait');
      pdf.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    }
    pdf.setProperties({ title: shipName(s), author: (s.from || shipFrom()).brand, creator: 'FORPHOR ERP' });
    saveBlob(shipName(s) + '.pdf', pdf.output('blob'));
  } finally { box.remove(); }
}
/* logo 转成 PNG 放进 Excel */
function logoPNG() {
  return new Promise(ok => { const img = new Image(); img.onload = () => { const W = 700, H = Math.round(W * 36.91 / 233.44), cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.getContext('2d').drawImage(img, 0, 0, W, H); try { ok({ data: cv.toDataURL('image/png'), w: W, h: H }); } catch (e) { ok(null); } }; img.onerror = () => ok(null); img.src = 'assets/logo-en.svg'; });
}
/* Excel：和 PDF 同一套版式（抬头、单号、发 / 收货、明细、合计、签收栏），A4 打印；也能再导回出货页 */
async function shipXLSX(s) {
  await loadLib('assets/exceljs.min.js', () => window.ExcelJS);
  const f = s.from || shipFrom(), t = s.to || {}, n = s.lines.length, pcs = s.lines.reduce((a, l) => a + l.qty, 0), tot = s.lines.reduce((a, l) => a + (l.price != null ? l.price * l.qty : 0), 0);
  const pay = !!s.pay, cs = s.type === 'consign';
  const INK = 'FF161616', MUTE = 'FF6F6A60', DARK = 'FF3A3833', GROUND = 'FFE8E4DA', FONT = 'PingFang SC';
  const wb = new window.ExcelJS.Workbook(); wb.creator = f.brand; wb.created = new Date();
  const ws = wb.addWorksheet('出货单', { views: [{ showGridLines: false }], pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, margins: { left: 0.55, right: 0.55, top: 0.55, bottom: 0.75, header: 0.3, footer: 0.35 } } });
  ws.headerFooter.oddFooter = `&L&8${f.brand}　forphor.com&R&8${s.no}　第 &P / &N 页`;
  // 列：序 品名 款号(C:D) 条码 零售价 [结算价] 数量 [金额] 备注；D 窄列 = 「收货」竖条
  const W = pay ? [5, 30, 12, 4, 15, 9, 9, 7, 11, 12] : [5, 34, 13, 4, 17, 10, 8, 13];
  ws.columns = W.map(width => ({ width }));
  const cols = 'ABCDEFGHIJ'.slice(0, W.length).split(''), L = cols[cols.length - 1], K = pay ? { pr: 'F', sp: 'G', q: 'H', amt: 'I', nt: 'J' } : { pr: 'F', q: 'G', nt: 'H' };
  const side = st => ({ style: st, color: { argb: INK } });
  const cell = (ref, v, o = {}) => { const c = ws.getCell(ref); if (v !== undefined) c.value = v; c.font = Object.assign({ name: FONT, size: 9, color: { argb: INK } }, o.font || {}); c.alignment = Object.assign({ vertical: 'middle' }, o.al || {}); if (o.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } }; if (o.fmt) c.numFmt = o.fmt; return c; };
  const span = (range, v, o) => { if (range.includes(':') && range.split(':')[0] !== range.split(':')[1]) ws.mergeCells(range); return cell(range.split(':')[0], v, o); };
  const line = (r, from, to, where, st = 'thin') => { for (let i = cols.indexOf(from); i <= cols.indexOf(to); i++) { const c = ws.getCell(cols[i] + r); c.border = Object.assign({}, c.border, { [where]: side(st) }); } };
  const vline = (col, r1, r2, where = 'left', st = 'thin') => { for (let r = r1; r <= r2; r++) { const c = ws.getCell(col + r); c.border = Object.assign({}, c.border, { [where]: side(st) }); } };
  const H = (r, h) => { ws.getRow(r).height = h; };
  const lab = { font: { size: 6.5, color: { argb: MUTE } }, al: { vertical: 'bottom' } }, val = { font: { size: 10 } };
  const right3 = cols[cols.length - 3] + '%:' + L + '%';
  // 抬头
  H(1, 30); H(2, 12); H(3, 14); H(4, 5);
  const logo = await logoPNG();
  if (logo) ws.addImage(wb.addImage({ base64: logo.data, extension: 'png' }), { tl: { col: 0.05, row: 0.35 }, ext: { width: 166, height: Math.round(166 * logo.h / logo.w) } });
  else span('A1:C1', f.brand, { font: { size: 16, bold: true } });
  span(right3.replace(/%/g, 1), '出货单', { font: { size: 20, bold: true }, al: { horizontal: 'right', vertical: 'bottom' } });
  span(right3.replace(/%/g, 2), 'Packing List', { font: { size: 7, color: { argb: MUTE } }, al: { horizontal: 'right', vertical: 'top' } });
  span('A3:E3', `${SLOGAN[0]}　${SLOGAN[1]}`, { font: { size: 7, color: { argb: MUTE } } });
  line(4, 'A', L, 'bottom', 'medium');
  // 单号 / 日期 / 类型 / 寄送
  H(5, 14); H(6, 22);
  span('A5:B5', '单号', lab); span('C5:D5', '发货日期', lab); cell('E5', '出货类型', lab); span(`F5:${L}5`, '寄送方式 / 单号', lab);
  span('A6:B6', s.no, { font: { size: 12, bold: true } }); span('C6:D6', s.date, val); cell('E6', CH_TYPES[s.type] || '—', val); span(`F6:${L}6`, [s.via, s.track].filter(Boolean).join(' ') || '—', val);
  for (const c of ['C', 'E', 'F']) vline(c, 5, 6); line(6, 'A', L, 'bottom');
  // 发货 / 收货
  for (let r = 7; r <= 10; r++) H(r, r === 7 ? 20 : 16);
  const v = { font: { size: 9, bold: true }, al: { horizontal: 'center', vertical: 'middle', wrapText: true }, fill: GROUND };
  span('A7:A10', '发\n货', v); span('D7:D10', '收\n货', v);
  span('B7:C7', f.brand, { font: { size: 10.5, bold: true }, al: { indent: 1 } }); span('B8:C8', f.company, { font: { size: 8.5 }, al: { indent: 1 } });
  span('B9:C9', f.addr, { font: { size: 8.5, color: { argb: MUTE } }, al: { indent: 1, shrinkToFit: true } }); span('B10:C10', f.mail, { font: { size: 8.5, color: { argb: MUTE } }, al: { indent: 1 } });
  span(`E7:${L}7`, t.org || '—', { font: { size: 10.5, bold: true }, al: { indent: 1 } }); span(`E8:${L}8`, [t.person, t.phone].filter(Boolean).join('　'), { font: { size: 8.5 }, al: { indent: 1 } });
  span(`E9:${L}10`, t.addr || '', { font: { size: 8.5, color: { argb: MUTE } }, al: { indent: 1, vertical: 'top', wrapText: true } });
  vline('B', 7, 10); vline('D', 7, 10); vline('E', 7, 10); line(10, 'A', L, 'bottom');
  // 明细
  H(11, 16); const r0 = 12; H(r0, 22);
  const th = (ref, txt, al = { indent: 1 }) => cell(ref, txt, { font: { size: 8, bold: true }, fill: GROUND, al });
  th('A' + r0, '序', { horizontal: 'center' }); th('B' + r0, '品名'); span(`C${r0}:D${r0}`, '款号', { font: { size: 8, bold: true }, fill: GROUND, al: { indent: 1 } }); th('E' + r0, '条码');
  th(K.pr + r0, '零售价', { horizontal: 'right', indent: 1 }); if (pay) th(K.sp + r0, '结算价', { horizontal: 'right', indent: 1 }); th(K.q + r0, '数量', { horizontal: 'right', indent: 1 }); if (pay) th(K.amt + r0, '金额', { horizontal: 'right', indent: 1 }); th(K.nt + r0, '备注');
  let r = r0;
  s.lines.forEach((l, i) => {
    r++; H(r, 23);
    cell('A' + r, i + 1, { font: { size: 8.6 }, al: { horizontal: 'center' } });
    const hex = /^#[0-9a-f]{6}$/i.test(l.color || '') ? 'FF' + l.color.slice(1).toUpperCase() : null;
    cell('B' + r, hex ? { richText: [{ text: '■ ', font: { name: FONT, size: 9, color: { argb: hex } } }, { text: l.name, font: { name: FONT, size: 8.6, color: { argb: INK } } }] } : l.name, { font: { size: 8.6 }, al: { indent: 1 } });
    span(`C${r}:D${r}`, l.sku || '—', { font: { size: 8 }, al: { indent: 1 } });
    cell('E' + r, l.barcode || '', { font: { size: 7.6, color: { argb: DARK } }, al: { indent: 1 } });
    cell(K.pr + r, l.price != null ? l.price : '', { font: { size: 8.6 }, al: { horizontal: 'right', indent: 1 }, fmt: '#,##0.##' });
    if (pay) cell(K.sp + r, l.sp != null ? l.sp : '', { font: { size: 8.6 }, al: { horizontal: 'right', indent: 1 }, fmt: '#,##0.00' });
    cell(K.q + r, l.qty, { font: { size: 11, bold: true }, al: { horizontal: 'right', indent: 1 } });
    if (pay) cell(K.amt + r, l.sp != null ? lineAmt(l) : '', { font: { size: 8.6 }, al: { horizontal: 'right', indent: 1 }, fmt: '#,##0.00' });
    cell(K.nt + r, l.sample ? `含样品 ${l.sample}${pay ? ' · 不计价' : ''}` : '', { font: { size: 7.6, color: { argb: MUTE } }, al: { indent: 1 } });
  });
  const tf = { font: { size: 9, bold: true }, fill: GROUND };
  r++; H(r, 26);
  cell('A' + r, '', tf); cell('B' + r, '合计', Object.assign({}, tf, { al: { indent: 1 } }));
  span(`C${r}:E${r}`, `${n} 款　${pcs} 件`, Object.assign({}, tf, { al: { indent: 1 } }));
  if (pay) {
    span(`F${r}:H${r}`, `零售总额　¥ ${fmt0(tot)}`, Object.assign({}, tf, { al: { horizontal: 'right', indent: 1 } }));
    const odd = s.lines.some(l => l.sp != null && l.price != null && Math.abs(l.sp - l.price * s.disc) > 0.011);
    span(`I${r}:J${r}`, s.disc != null ? discLabel(s.disc) + (odd ? '（个别款另议）' : '') : '', Object.assign({}, tf, { font: { size: 8, bold: true, color: { argb: MUTE } }, al: { indent: 1 } }));
    r++; H(r, 28);
    cell('A' + r, '', tf); span(`B${r}:E${r}`, cs ? '结算参考（按每月实际售出结算）' : '结算金额', Object.assign({}, tf, { font: { size: 10, bold: true }, al: { indent: 1 } }));
    span(`F${r}:I${r}`, shipTotal(s), Object.assign({}, tf, { font: { size: 12, bold: true }, al: { horizontal: 'right', indent: 1 }, fmt: '"¥ "#,##0.00' }));
    cell('J' + r, cs ? '参考' : '应付', Object.assign({}, tf, { font: { size: 8, bold: true, color: { argb: MUTE } }, al: { indent: 1 } }));
  } else {
    span(`F${r}:G${r}`, `¥ ${fmt0(tot)}`, Object.assign({}, tf, { al: { horizontal: 'right', indent: 1 } }));
    cell('H' + r, '零售总额', Object.assign({}, tf, { font: { size: 8, bold: true, color: { argb: MUTE } }, al: { indent: 1 } }));
  }
  const rt = r, inner = pay ? ['A', 'B', 'C', 'E', 'F', 'G', 'H', 'I', 'J'] : ['A', 'B', 'C', 'E', 'F', 'G', 'H'];
  for (let y = r0; y <= rt; y++) { line(y, 'A', L, 'top'); line(y, 'A', L, 'bottom'); for (const c of inner) vline(c, y, y); vline(L, y, y, 'right'); }
  // 收款账户
  if (pay && (f.bankName || f.bank || f.account)) {
    r += 2; H(r - 1, 14); H(r, 14); H(r + 1, 22);
    span(`A${r}:C${r}`, '收款户名', lab); span(`D${r}:F${r}`, '开户银行', lab); span(`G${r}:${L}${r}`, '银行账号', lab);
    span(`A${r + 1}:C${r + 1}`, f.bankName || f.company, val); span(`D${r + 1}:F${r + 1}`, f.bank || '—', val); span(`G${r + 1}:${L}${r + 1}`, f.account || '—', { font: { size: 10, bold: true } });
    line(r, 'A', L, 'top'); line(r + 1, 'A', L, 'bottom'); vline('D', r, r + 1); vline('G', r, r + 1);
    r++;
    if (f.payNote) { r++; H(r, 16); span(`A${r}:${L}${r}`, f.payNote, { font: { size: 7.6, color: { argb: MUTE } } }); }
  }
  // 备注、签收
  r += 2; H(r - 1, 18); H(r, 30);
  span(`A${r}:${L}${r}`, cs ? '寄售货品在售出前归福图所有，按月结算。收货请当面核对数量。' : pay ? `收货请当面核对数量，如有差异请尽快联系我们。付款时请备注单号 ${s.no}。` : '收货请当面核对数量，如有差异请尽快联系我们。', { font: { size: 7.6, color: { argb: DARK } }, al: { indent: 1, wrapText: true } });
  vline('A', r, r, 'left', 'medium');
  r += 2; H(r - 1, 10); H(r, 14); H(r + 1, 34);
  span(`A${r}:B${r}`, '发货人', lab); span(`C${r}:E${r}`, '收货人签字', lab); span(`F${r}:${L}${r}`, '签收日期', lab);
  span(`A${r + 1}:B${r + 1}`, s.by || '', { font: { size: 10.5 }, al: { vertical: 'top' } }); span(`C${r + 1}:E${r + 1}`, ''); span(`F${r + 1}:${L}${r + 1}`, '');
  line(r, 'A', L, 'top'); line(r + 1, 'A', L, 'bottom'); vline('C', r, r + 1); vline('F', r, r + 1);
  ws.pageSetup.printArea = `A1:${L}${r + 1}`; ws.pageSetup.printTitlesRow = `${r0}:${r0}`;
  const buf = await wb.xlsx.writeBuffer();
  saveBlob(shipName(s) + '.xlsx', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}
function shipDownload(btn, s, kind) {
  const t0 = btn.textContent; btn.disabled = true; btn.textContent = '生成中…';
  (kind === 'pdf' ? shipPDF(s) : shipXLSX(s)).then(() => toast(`已下载 ${shipName(s)}.${kind === 'pdf' ? 'pdf' : 'xlsx'}`)).catch(e => toast('下载没成功：' + (e && e.message || e))).finally(() => { btn.disabled = false; btn.textContent = t0; });
}
/* 读「和 PDF 同款」的 Excel 上方的单号、日期、收货方等：标签在上、值在下一格；收货方在「收货」右边 */
function shipMeta(rows) {
  const clean = x => String(x ?? '').replace(/\s/g, ''), find = lab => { for (let r = 0; r < rows.length; r++) { const c = rows[r].findIndex(x => clean(x) === lab); if (c >= 0) return [r, c]; } return null; };
  const below = lab => { const p = find(lab); return p ? String((rows[p[0] + 1] || [])[p[1]] ?? '').trim() : ''; };
  const right = lab => { const p = find(lab); if (!p) return ''; const x = rows[p[0]].slice(p[1] + 1).find(y => String(y).trim()); return String(x ?? '').trim(); };
  const m = { no: below('单号'), date: below('发货日期'), org: right('收货'), by: below('发货人') };
  const vt = below('寄送方式/单号'); if (vt && vt !== '—') { const [via, ...tr] = vt.split(/\s+/); m.via = via; m.track = tr.join(' '); }
  return m;
}
function shipDoneHTML(s) {
  const pcs = s.lines.reduce((a, l) => a + l.qty, 0), what = s.type === 'consign' ? `${s.chName} 在店 +${pcs}` : s.type === 'gift' ? `赠送 +${pcs}` : `${s.chName} 卖出 +${pcs}`;
  const sync = !CLOUD ? '' : (!Cloud.ready() || Cloud.err) ? `<span class="neg">但还没传到 GitHub（${esc(Cloud.err || '没连接')}），另一台电脑暂时看不到</span>` : '<span>已存进 GitHub 数据，另一台电脑刷新就能看到</span>';
  const ed = ui.shDoneEdit && ui.shDoneEdit.id === s.id ? ui.shDoneEdit : null;
  const head = ed ? `<b>✓ ${esc(s.no)} 已修改</b>　库存已按新的数量重算${ed.d ? `（比原单${ed.d > 0 ? '多' : '少'} ${Math.abs(ed.d)} 件，本仓${ed.d > 0 ? '−' : '+'}${Math.abs(ed.d)}）` : ''}；下载的出货单也是新的。`
    : `<b>✓ ${esc(s.no)} 已出库</b>　库存页已自动同步：本仓 −${pcs}，${esc(what)}，不用再录一遍。`;
  return `<div class="shdone"><div>${head}　${sync}</div>
    <div class="btns"><button class="primary" data-act="shpdf" data-id="${s.id}">下载 PDF</button><button data-act="shxls" data-id="${s.id}">下载 Excel</button><button data-act="shprint" data-id="${s.id}">打印</button><button data-act="shedit" data-id="${s.id}">修改</button><button class="link" data-act="gostock">看库存 →</button><button class="x mv" data-act="shdone" title="关掉">×</button></div></div>`;
}

const SH_CSV = ['出货单号', '日期', '店铺', '类型', '产品编号', '款号', '品名', '条码', '零售价', '数量', '其中样品', '寄送方式', '快递单号', '发货人'];
function shipCSV(s) {
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  return '﻿' + [SH_CSV.join(',')].concat(s.lines.map(l => [s.no, s.date, s.chName, CH_TYPES[s.type] || '', l.pid, l.sku, l.name, l.barcode, l.price ?? '', l.qty, l.sample || '', s.via, s.track, s.by].map(q).join(','))).join('\r\n') + '\r\n';
}

/* 出货页 */
function shipSum() {
  const s = shipFromDraft(), pcs = s.lines.reduce((a, l) => a + l.qty, 0);
  return s.lines.length ? `已选 <b>${s.lines.length}</b> 款 <b>${pcs}</b> 件${s.pay ? `　·　结算 <b>${money(shipTotal(s))}</b>` : ''}　·　单号 ${esc(s.no)}` : '还没有填出货数量';
}
function shipPaySec(c) {   // 出货页的「结算」一栏
  const d = ui.sh, disc = draftDisc(c), pay = d.pay != null ? !!d.pay : !!(c && c.type !== 'gift'), f = shipFrom(), cs = c && c.type === 'consign';
  return `<div class="shsec"><h3>结算<span class="hint">${c ? `默认按「渠道」页这家店的比例（福图拿 ${Math.round(rateOf(c) * 100)}%）；个别款的特价在下面产品行的「结算价」里改` : '选了店铺才有'}</span></h3>
    <div class="shf"><label>结算折扣<span class="pctin"><input id="shdisc" type="number" min="0" max="100" step="0.5" value="${r2(disc * 100)}" ${c ? '' : 'disabled'}> %<em>${c ? discLabel(disc) : ''}</em></span></label>
    <label class="chk"><input type="checkbox" id="shpay" ${pay ? 'checked' : ''} ${c ? '' : 'disabled'}> 出货单上印结算金额${f.account ? '和收款账户' : ''}</label>
    ${d.disc != null && c && Math.abs(d.disc - rateOf(c)) > 1e-9 ? '<button class="link" data-act="shdisc0">恢复默认</button>' : ''}</div>
    ${cs ? '<p class="hint">寄售：出货单上印的是「结算参考」，实际按每月售出结算。</p>' : ''}${!f.account ? '<p class="hint">收款账户还没填：到「设置 → 出货单」填一次，以后每张单子底部都会印上。</p>' : ''}</div>`;
}
function shipRefresh() {
  const el = $('#shprev'); if (el) el.innerHTML = shipHTML(shipFromDraft());
  const s = $('#shsum'); if (s) s.innerHTML = shipSum();
  saveDraft();
}
function vShip() {
  const d = ui.sh, c = C(d.ch), m = compute(), to = (c && c.ship) || {};
  let E = d.edit && ships().find(x => x.id === d.edit), lost = '';
  if (d.edit && !E && (!CLOUD || Cloud.ready())) { lost = d.no; d.edit = null; d.no = ''; saveDraft(); }   // 要改的单在另一台电脑被撤销了
  const back = pid => E ? shipTxOf(E.id).filter(t => t.pid === pid).reduce((a, t) => a + t.qty, 0) : 0;   // 修改时：这张单原来的数量算回本仓
  const chs = SHIP_ORDER.flatMap(t => S.channels.filter(x => x.type === t && (x.active !== false || x.id === d.ch)));
  const chips = chs.map(x => `<button class="chip ${x.id === d.ch ? 'on' : ''}" data-act="shch" data-id="${x.id}">${esc(x.name)}<small>${CH_TYPES[x.type]}</small></button>`).join('');
  const toF = (k, l, cls = '') => `<label class="${cls}">${l}<input data-shto="${k}" value="${esc(to[k] || '')}" ${k === 'org' && c ? `placeholder="${esc(c.name)}"` : ''} ${c ? '' : 'disabled'}></label>`;
  const vs = viewState(), hs = new Set(vs.hideSeries), hc = new Set(vs.hideCat), q = String(d.find || '').trim();
  const picked = p => d.lines[p.id] && d.lines[p.id].q > 0;
  const list = S.products.filter(p => picked(p) || (p.active !== false && (q ? match(p, q) : !hs.has(p.series) && !hc.has(p.cat || ''))));
  const cats = [...viewState().catOrder.filter(x => list.some(p => (p.cat || '') === x)), ...new Set(list.map(p => p.cat || '').filter(x => !viewState().catOrder.includes(x)))];
  let rows = '';
  for (const cat of cats) {
    rows += `<tr class="cat"><td colspan="6">${esc(cat || '未分类')}</td></tr>`;
    for (const [series, ps] of groups(list.filter(p => (p.cat || '') === cat))) {
      rows += `<tr class="grp"><td colspan="6">${esc(series || '未分类')}</td></tr>`;
      for (const p of ps) {
        const L = d.lines[p.id] || {}, wh = m[p.id].wh + back(p.id);
        rows += `<tr class="${picked(p) ? 'on' : ''}" data-row="${p.id}"><td class="nm" style="${swatch(p)}">${thumb(p, 'm')}${esc(p.name)}</td><td class="sku">${esc(p.sku)}</td><td class="n ${wh <= 0 ? 'zero' : ''}">${wh}</td>
          <td class="ed"><span class="stp2"><button data-act="shstep" data-spid="${p.id}" data-d="-1" tabindex="-1">－</button><input class="shq" data-spid="${p.id}" type="number" min="0" inputmode="numeric" value="${L.q || ''}"><button data-act="shstep" data-spid="${p.id}" data-d="1" tabindex="-1">＋</button></span></td>
          <td class="ed"><input class="shs" data-spid="${p.id}" type="number" min="0" inputmode="numeric" value="${L.s || ''}" placeholder=""></td>
          <td class="ed n"><input class="shp" data-spid="${p.id}" type="number" min="0" step="0.01" inputmode="decimal" value="${L.p != null ? L.p : ''}" placeholder="${picked(p) ? fmt0(lineSP(Object.assign({}, p), c) ?? '') : ''}" title="这一单这款的结算单价；空着 = 按折扣自动算"></td></tr>`;
      }
    }
  }
  const recs = ships().slice().reverse().map(s => { const pcs = s.lines.reduce((a, l) => a + l.qty, 0); return `<tr class="${E && E.id === s.id ? 'editing' : ''}"><td><b>${esc(s.no)}</b>${s.edited ? `<small class="edtag" title="${esc(s.edited.by + ' ' + s.edited.at + ' 修改过')}">改</small>` : ''}</td><td>${esc(s.date)}</td><td>${esc(s.chName)}</td><td>${esc(CH_TYPES[s.type] || '')}</td><td class="n">${s.lines.length}</td><td class="n">${pcs}</td><td class="n">${s.pay ? money(shipTotal(s)) : '—'}</td><td>${esc(s.by)}</td><td>${esc([s.via, s.track].filter(Boolean).join(' '))}</td>
    <td class="shbtns"><button class="sm" data-act="shpdf" data-id="${s.id}">PDF</button> <button class="sm" data-act="shxls" data-id="${s.id}">Excel</button> <button class="sm" data-act="shprint" data-id="${s.id}">打印</button> <button class="sm" data-act="shedit" data-id="${s.id}">修改</button> <button class="sm" data-act="shundo" data-id="${s.id}">撤销</button></td></tr>`; }).join('');
  const done = ui.shDone && ships().find(x => x.id === ui.shDone);
  const editBar = E ? `<div class="shediting"><div><b>正在修改 ${esc(E.no)}</b>　${esc(E.date)} · ${esc(E.chName)}　改好点下面的「保存修改」：库存按新数量重算，单号不变。「本仓」一栏已把这张单原来的数量算回去。</div><button data-act="shcancel">取消修改</button></div>`
    : lost ? `<div class="shediting lost"><div>要修改的 ${esc(lost)} 已经不在出货记录里（可能在另一台电脑撤销了）。下面的内容还在，点「出库」会按新单出库。</div></div>` : '';
  return `${done ? shipDoneHTML(done) : ''}${editBar}<p class="note">① 选店铺　② 填出货数量　③ 点「出库」：库存页自动扣减，不用再录一遍；然后下载 PDF 或 Excel 出货单。出货记录存在 GitHub 数据里，两台电脑都能看到、都能下载。发错了在最下面点「修改」改数量，或「撤销」整单。</p>
  <div class="ship"><div class="shl">
    <div class="shsec"><h3>店铺</h3><div class="chipset">${chips}</div><p class="hint">${c ? SHIP_HINT[c.type] || '' : '选一家店，收货信息会自动带出来。'}</p></div>
    <div class="shsec"><h3>收货信息<span class="hint">第一次填好，下次选这家店会自动带出</span></h3><div class="shf">${toF('org', '收货方', 'w2')}${toF('person', '收件人')}${toF('phone', '电话')}${toF('addr', '地址', 'w4')}</div></div>
    <div class="shsec"><h3>寄送</h3><div class="shf"><label>发货日期<input type="date" id="shdate" value="${esc(d.date)}"></label><label>寄送方式<select id="shvia">${SHIP_VIA.map(x => `<option ${x === d.via ? 'selected' : ''}>${x}</option>`).join('')}</select></label><label id="shtrackl" ${d.via === '邮寄' ? '' : 'hidden'}>快递单号<input id="shtrack" value="${esc(d.track)}" placeholder="发出后再填也可以"></label><label>发货人<select id="shby">${[...new Set([...USERS, d.by].filter(Boolean))].map(u => `<option ${u === d.by ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label></div></div>
    ${shipPaySec(c)}
    <div class="shsec"><h3>产品<input type="search" id="shfind" placeholder="搜索名称 / 款号 / 条码" value="${esc(d.find)}"></h3>
      <div class="wrap shlist"><table><thead><tr><th>产品</th><th>款号</th><th class="n">本仓</th><th>出货数量</th><th>其中样品</th><th class="n">结算价</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="empty">没有符合的产品</td></tr>'}</tbody></table></div></div>
    <div class="shbar"><span class="shsum" id="shsum">${shipSum()}</span>${E ? '<button data-act="shcancel">取消修改</button><button class="primary" data-act="shgo">保存修改</button>' : '<button data-act="shclear">清空</button><button class="primary" data-act="shgo">出库</button>'}<p class="msg" id="shmsg2"></p></div>
    <div class="tools"><button data-act="shfile">导入出货单 Excel / CSV</button><input type="file" id="shfile" accept=".csv,.xlsx,.xls,text/csv" hidden><span class="hint">下载的 Excel 出货单、或自己在 Excel 里做的单子都能导进来，核对后再点「出库」。</span></div><p class="msg" id="shmsg"></p>
  </div>
  <div class="shr"><p class="hint">打印预览（A4）</p><div class="shprev" id="shprev">${shipHTML(shipFromDraft())}</div></div></div>
  <h3 class="sub">出货记录</h3>
  <div class="wrap"><table><thead><tr><th>单号</th><th>日期</th><th>店铺</th><th>类型</th><th class="n">款</th><th class="n">件</th><th class="n">结算</th><th>发货人</th><th>寄送</th><th></th></tr></thead><tbody>${recs || '<tr><td colspan="10" class="empty">还没有出货记录</td></tr>'}</tbody></table></div>`;
}
function shipSet(pid, k, v) {
  const L = ui.sh.lines[pid] || (ui.sh.lines[pid] = { q: 0, s: 0 });
  L[k] = Math.max(0, parseInt(v, 10) || 0);
  if (!L.q && !L.s) delete ui.sh.lines[pid];
  const tr = $(`#view tr[data-row="${pid}"]`); if (tr) { tr.classList.toggle('on', !!(L.q > 0)); const pi = tr.querySelector('input.shp'); if (pi) pi.placeholder = L.q > 0 ? fmt0(lineSP(P(pid), C(ui.sh.ch)) ?? '') : ''; }
  shipRefresh();
}
/* 修改已出库的单子：读回出货页 → 改 → 「保存修改」时整单替换：旧流水删掉、按新数量重记，单号不变 */
const shipTxOf = id => S.tx.filter(t => t.ship === id);
function shipEdit(id, btn) {
  const s = ships().find(x => x.id === id); if (!s) return;
  const miss = s.lines.filter(l => !P(l.pid)); if (miss.length) { toast(miss.map(l => l.name).join('、') + ' 已经从产品里删掉了，这张单不能修改，只能撤销后重开'); return; }
  const dirty = ui.sh.edit !== id && Object.values(ui.sh.lines).some(l => l.q > 0);
  if (dirty && !twoStep(btn, 'shedit' + id, '草稿会被替换，再点一次')) return;
  const lines = {}; for (const l of s.lines) lines[l.pid] = { q: l.qty, s: l.sample || 0 };
  ui.sh = Object.assign(newDraft(), { ch: s.ch, date: s.date, via: normVia(s.via) || '邮寄', track: s.track || '', by: s.by || shipFrom().by, lines, no: s.no,
    disc: s.disc != null ? s.disc : null, pay: s.pay === undefined ? false : !!s.pay, edit: id });   // 以前没印结算的老单子，默认还是不印
  const c = C(s.ch);   // 原单的结算价：和自动算的不一样的才写进「结算价」格，保持原价
  for (const l of s.lines) { if (l.sp == null) continue; const a = lineSP(P(l.pid), c); if (a == null || Math.abs(a - l.sp) > 0.005) lines[l.pid].p = l.sp; }
  saveDraft(); ui.shDone = null; render(); scrollTo(0, 0);
}
function shipGo(btn) {
  const d = ui.sh, c = C(d.ch), msg = $('#shmsg2'); msg.classList.remove('ok');
  if (!c) { msg.textContent = '请先选店铺。'; return; }
  const s = shipFromDraft();
  const E = d.edit && ships().find(x => x.id === d.edit);
  if (!s.lines.length) { msg.textContent = E ? '一件都没有了：要作废这张单，请在下面出货记录里点「撤销」。' : '还没有填出货数量。'; return; }
  if (!d.date) { msg.textContent = '请填发货日期。'; return; }
  const over = s.lines.filter(l => l.sample > l.qty); if (over.length) { msg.textContent = over.map(l => l.name).join('、') + '：样品数不能比出货数量多。'; return; }
  if (ships().some(x => x.no === s.no && x.id !== d.edit)) { msg.textContent = `单号 ${s.no} 已经出库过了，不会重复扣库存。`; return; }
  const old = E ? shipTxOf(E.id) : [], oq = (pid, ch) => old.filter(t => t.pid === pid && (ch == null || t.ch === ch)).reduce((a, t) => a + t.qty, 0);
  const m = compute(), short = s.lines.filter(l => l.qty > m[l.pid].wh + oq(l.pid));   // 修改时：这张单原来的数量先算回本仓
  if (short.length && !twoStep(btn, 'shshort', E ? '本仓不够，仍然保存' : '本仓不够，仍然出库')) { msg.textContent = short.map(l => `${l.name} 本仓只有 ${m[l.pid].wh + oq(l.pid)} 件`).join('；') + '。确认无误请再点一次。'; return; }
  if (E) {   // 寄售店已经结算卖出的，改少了在店会变负数
    const neg = [];
    for (const t of old) { const oc = C(t.ch); if (!oc || oc.type !== 'consign' || neg.some(x => x.pid === t.pid && x.ch === t.ch)) continue;
      const nq = c.id === t.ch ? s.lines.filter(l => l.pid === t.pid).reduce((a, l) => a + l.qty, 0) : 0, left = (m[t.pid].ch[t.ch] || 0) - oq(t.pid, t.ch) + nq;
      if (left < 0) neg.push({ pid: t.pid, ch: t.ch, txt: `${printName(P(t.pid))} 在 ${oc.name} 会变成 ${left}（店里已结算卖出）` }); }
    if (neg.length && !twoStep(btn, 'shneg', '在店会变负数，仍然保存')) { msg.textContent = neg.map(x => x.txt).join('；') + '。确认无误请再点一次。'; return; }
  }
  const id = E ? E.id : uid(), type = SHIP_TX[c.type] || 'sale';
  Object.assign(s, { id, by: s.by || shipFrom().by, created: E ? E.created : user }); if (s.via !== '邮寄') s.track = '';
  if (E) s.edited = { by: user, at: today() };
  c.ship = Object.assign({}, c.ship, { via: s.via });
  if (E) S.tx = S.tx.filter(t => t.ship !== id);
  for (const l of s.lines) S.tx.push({ id: uid(), date: s.date, pid: l.pid, type, ch: c.id, qty: l.qty, by: user, note: '出货 ' + s.no + (E ? '（已修改）' : '') + (l.sample ? '（含样品 ' + l.sample + '）' : ''), ship: id });
  const pcs = s.lines.reduce((a, l) => a + l.qty, 0);
  if (E) { const i = ships().indexOf(E); S.ships[i] = s; ui.shDoneEdit = { id, d: pcs - E.lines.reduce((a, l) => a + l.qty, 0) }; }
  else { ships().push(s); ui.shDoneEdit = null; }
  save();
  ui.sh = newDraft(); saveDraft(); ui.shDone = id; render(); scrollTo(0, 0);
  toast(E ? `${s.no} 已修改：${s.lines.length} 款 ${pcs} 件，库存已按新数量重算` : `${s.no} 已出库：${s.lines.length} 款 ${pcs} 件，库存页已同步`);
}

/* 导入出货单 CSV / Excel：读进来先填到出货页，核对后再出库 */
function parseCSV(text) {
  text = String(text).replace(/^﻿/, ''); const rows = []; let row = [], cell = '', q = false;
  const sep = (text.split(/\r?\n/)[0].match(/\t/g) || []).length > (text.split(/\r?\n/)[0].match(/,/g) || []).length ? '\t' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}
function normDate(v) {
  v = String(v ?? '').trim(); if (!v) return '';
  if (/^\d{5}(\.\d+)?$/.test(v)) { const d = new Date(Math.round((Number(v) - 25569) * 864e5)); return d.toISOString().slice(0, 10); }   // Excel 日期序号
  const m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(v); if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  const m2 = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(v); if (m2) { const y = m2[3].length === 2 ? '20' + m2[3] : m2[3]; return y + '-' + m2[1].padStart(2, '0') + '-' + m2[2].padStart(2, '0'); }
  return '';
}
function shipMatch(pidv, sku, name, bc) {   // 先认产品编号；再认品名（旧箱单的款号写错过，品名更可靠）；再认款号、条码
  if (pidv && P(pidv)) return P(pidv);
  const all = S.products, nn = nz(name);
  const tail = p => nz(String(p.name).split('·').pop());
  const hit = p => { const a = nz(p.name), t = tail(p); return a && nn.includes(a) ? a.length : t && nn.includes(t) ? t.length : 0; };   // 名字越长越具体：「鹅黄」优先于「黄」
  const ser = p => lcs(nn, nz(String(p.series).replace(/（[^）]*）/g, '')));
  const score = p => nn ? (hit(p) ? 10 + hit(p) : 0) + ser(p) : 0;
  const best = (list, min) => { if (!list.length) return null; const sc = list.map(score), top = Math.max(...sc); if (top < min) return null; return sc.filter(x => x === top).length === 1 ? list[sc.indexOf(top)] : null; };
  const byName = nn ? best(all.filter(p => p.active !== false && hit(p) && ser(p) >= 2), 13) : null; if (byName) return byName;   // 品名和系列都要对得上
  let c = sku ? all.filter(p => p.sku && p.sku.toUpperCase() === sku.toUpperCase()) : [];
  if (c.length === 1) return c[0]; if (c.length) { const b = best(c, 11); if (b) return b; }
  c = bc ? all.filter(p => p.barcode && p.barcode === bc) : [];
  if (c.length === 1) return c[0]; if (c.length) { const b = best(c, 11); if (b) return b; }
  return nn ? findProduct(name) : null;
}
function shipImport(rows, src) {
  const say = t => { const el = $('#shmsg'); if (el) { el.classList.remove('ok'); el.textContent = t; } };
  const hi = rows.findIndex(r => r.some(x => /^(数量|件数)/.test(String(x).trim())));
  if (hi < 0) { say('没找到「数量」这一列。第一行要有表头：出货单号、日期、店铺、产品编号、款号、品名、数量……'); return; }
  const H = rows[hi].map(x => String(x).replace(/\s/g, '')), col = (...ns) => H.findIndex(h => ns.some(n => h === n || h.startsWith(n)));
  const ci = { no: col('出货单号', '单号'), date: col('日期', '发货日期'), ch: col('店铺', '渠道', '收货方'), pid: col('产品编号'), sku: col('款号', 'number'), name: col('品名', 'ProductName', '产品'), bc: col('条码', 'barcode'), qty: col('数量', '件数'), smp: col('其中样品', '样品'), rm: col('备注', 'Remark'), via: col('寄送方式'), track: col('快递单号'), by: col('发货人') };
  const v = (r, k) => ci[k] >= 0 ? String(r[ci[k]] ?? '').trim() : '';
  const body = rows.slice(hi + 1).filter(r => (toNum(v(r, 'qty')) || 0) > 0);
  if (!body.length) { say('文件里没有数量大于 0 的行。'); return; }
  const nos = [...new Set(body.map(r => v(r, 'no')).filter(Boolean))];
  if (nos.length > 1) { say(`这个文件里有 ${nos.length} 张出货单（${nos.join('、')}），一次只能导入一张。`); return; }
  const meta = shipMeta(rows), no = nos[0] || meta.no || '';
  const spCol = rows[hi].findIndex(x => /结算价|结算单价/.test(String(x)));
  if (no && ships().some(s => s.no === no)) { say(`${no} 已经出库过了，不会重复导入。`); return; }
  const lines = {}, miss = [];
  for (const r of body) {
    const p = shipMatch(v(r, 'pid'), v(r, 'sku'), v(r, 'name'), v(r, 'bc'));
    if (!p) { miss.push(v(r, 'name') || v(r, 'sku') || v(r, 'bc') || '（空行）'); continue; }
    const L = lines[p.id] || (lines[p.id] = { q: 0, s: 0 }), rs = /含\s*(\d+)\s*件?\s*样品/.exec(v(r, 'rm')); L.q += toNum(v(r, 'qty')) || 0; if (spCol >= 0) { const spv = toNum(r[spCol]); if (spv > 0) L.p = spv; } L.s += toNum(v(r, 'smp')) || (rs ? Number(rs[1]) : 0);
  }
  const first = body[0], chv = v(first, 'ch') || meta.org || '';
  const ch = chv ? (S.channels.find(c => c.name === chv) || S.channels.find(c => c.ship && c.ship.org === chv) || S.channels.find(c => chv.includes(c.name) || c.name.includes(chv))) : null;
  ui.sh = Object.assign(newDraft(), { ch: ch ? ch.id : '', date: normDate(v(first, 'date') || meta.date) || today(), via: normVia(v(first, 'via') || meta.via) || ((ch && ch.ship && ch.ship.via) || '邮寄'), track: v(first, 'track') || meta.track || '', by: v(first, 'by') || meta.by || shipFrom().by, lines, no });
  saveDraft(); render();
  const n = Object.keys(lines).length, pcs = Object.values(lines).reduce((a, l) => a + l.q, 0), el = $('#shmsg');
  if (el) { el.classList.toggle('ok', !miss.length && !!ch); el.textContent = `已读入 ${src}：${n} 款 ${pcs} 件。${ch ? '' : (chv ? `店铺「${chv}」没对上，` : '') + '请先选店铺。'}${miss.length ? `有 ${miss.length} 行没对上产品（${miss.slice(0, 5).join('、')}${miss.length > 5 ? '…' : ''}），请在列表里手动填。` : ''}核对右边的出货单，没问题点「出库」。` }
}
function shipFile(f) {
  const say = t => { const el = $('#shmsg'); if (el) el.textContent = t; };
  if (/\.xlsx?$/i.test(f.name)) {
    if (!window.XLSX) { say('读不了 Excel 文件，请另存为 CSV 再导入。'); return; }
    f.arrayBuffer().then(buf => { const wb = XLSX.read(buf, { type: 'array' }); shipImport(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: false }), f.name); }).catch(() => say('这个文件读不出来。'));
    return;
  }
  f.arrayBuffer().then(buf => {
    let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { text = new TextDecoder('gbk').decode(buf); }   // Excel 存的中文 CSV 可能是 GBK
    shipImport(parseCSV(text), f.name);
  }).catch(() => say('这个文件读不出来。'));
}
function shipSettingsCard() {
  const f = shipFrom(), inp = (k, l, w) => `<p><label>${l}<br><input data-sf="${k}" value="${esc(f[k])}" style="width:100%;max-width:${w}px"></label></p>`;
  return `<div><h3>出货单</h3><p>印在出货单「发货」一栏和签收栏里的信息。</p>${inp('brand', '品牌', 240)}${inp('company', '公司', 360)}${inp('addr', '地址', 420)}${inp('mail', '邮箱', 240)}
    <p class="hint" style="margin-top:14px">收款账户：印在出货单底部，方便对方付款（只存在你们自己的私有数据仓库里）。</p>${inp('bankName', '户名（空着 = 用上面的公司名）', 360)}${inp('bank', '开户银行', 360)}${inp('account', '银行账号', 360)}${inp('payNote', '付款说明（可选，例如：对公转账请备注单号）', 480)}
    <p><label>默认发货人<br><select data-sf="by">${[...new Set([...USERS, f.by])].map(u => `<option ${u === f.by ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label></p></div>`;
}

/* ---------- 产品 ---------- */
function imgBtn(p) {   // 产品页、详情里的图片格：点一下选图，也可以把图片拖进来
  const u = Img.src(p.id);
  return `<button class="pimgb ${u ? 'on' : ''}" data-act="pimg" data-id="${p.id}" title="${u ? '点一下换图片；也可以把图片拖到这里' : '点一下选图片；也可以把图片拖到这里'}">${u ? `<img src="${u}" alt="" draggable="false" data-pv="${p.id}">` : '＋'}</button>${u ? `<button class="x pimgx" data-act="pimgdel" data-id="${p.id}" title="去掉这张图片">×</button>` : ''}`;
}
function imgCtl(p) { return `<span class="pimgset" data-imgdrop="${p.id}"><span>图片</span>${imgBtn(p)}</span>`; }
function newPick() {   // 新增产品时一起选：行的颜色、图片（都可以不选）
  return `<label class="npc" title="这一行的颜色；不选 = 按款号自动"><input type="color" class="npcolor" value="${esc(ui.npColor || '#e8e4da')}"><span>${ui.npColor ? '颜色' : '颜色（自动）'}</span></label><button class="pimgb sm ${ui.npImg ? 'on' : ''}" data-act="npimg" title="选一张图片（可以不选）">${ui.npImg ? `<img src="${ui.npImg}" alt="">` : '图片'}</button>${ui.npImg ? '<button class="x pimgx" data-act="npimgx" title="不要这张">×</button>' : ''}`;
}
function vProducts() {
  const used = new Set(S.tx.map(t => t.pid));
  const list = S.products.filter(p => match(p, ui.pq) && (ui.pf === 'note' ? p.note : ui.pf === 'cost' ? p.cost == null : ui.pf === 'bar' ? !p.barcode : true));
  const f = (p, k, cls = '', type = 'text') => `<td class="ed"><input class="${cls}" type="${type}" ${type === 'number' ? 'step="0.01" min="0" inputmode="decimal"' : ''} data-pid="${p.id}" data-f="${k}" value="${esc(p[k] ?? '')}"></td>`;
  const rows = list.map(p => `<tr class="${ui.npnew === p.id ? 'newrow' : ''}"><td class="pimg" data-imgdrop="${p.id}">${imgBtn(p)}</td>${f(p, 'series').replace('data-f="series"', 'data-f="series" list="serlist2"')}<td class="ed"><select data-pid="${p.id}" data-f="cat">${[...new Set([...CATS4, p.cat || ''])].map(c => `<option value="${esc(c)}" ${c === (p.cat || '') ? 'selected' : ''}>${esc(c || '未分类')}</option>`).join('')}</select></td>${f(p, 'name')}<td class="ed wide"><input data-pid="${p.id}" data-f="en" value="${esc(p.en ?? '')}"></td>${f(p, 'sku')}${f(p, 'barcode')}${f(p, 'cost', 'num', 'number')}${f(p, 'price', 'num', 'number')}<td class="ed wide"><input data-pid="${p.id}" data-f="note" value="${esc(p.note ?? '')}" title="${esc(p.note ?? '')}"></td><td><input type="checkbox" data-pid="${p.id}" data-f="active" ${p.active !== false ? 'checked' : ''}></td><td>${used.has(p.id) ? '' : `<button class="sm" data-act="delp" data-id="${p.id}">删除</button>`}</td></tr>`).join('');
  return `<p class="note">直接在格子里改，改完自动保存。成本和售价单位是人民币。款号、条码、售价来自贴纸汇总（标签总表）；「待确认」一栏写的是对应时拿不准的地方，确认后把那格清空即可。有流水的产品不能删除，只能取消「在售」。</p>
  <div class="tools"><input type="search" id="pq" placeholder="搜索名称 / 款号 / 条码" value="${esc(ui.pq)}">
    <select id="pf"><option value="">全部（${S.products.length}）</option><option value="note" ${ui.pf === 'note' ? 'selected' : ''}>只看待确认</option><option value="cost" ${ui.pf === 'cost' ? 'selected' : ''}>只看缺成本</option><option value="bar" ${ui.pf === 'bar' ? 'selected' : ''}>只看缺条码</option></select>
    <span class="addp"><select id="npser" title="新产品放进哪个品类">${seriesOptions(ui.npser || '')}<option value="__new">＋ 新品类…</option></select><input id="npsern" placeholder="新品类名字" hidden><select id="npcat" hidden title="新品类属于哪个分类">${CATS4.map(c => `<option>${c}</option>`).join('')}</select><input data-add="np" id="npname" placeholder="新产品名字，例如 灯罩 · 绿">${newPick()}<button class="primary" data-act="addgo">新增产品</button></span><span class="hint">${list.length} 个</span></div>
  <div class="wrap"><table><thead><tr><th title="点一下选图片，或者把图片拖到格子里">图</th><th>系列</th><th>分类</th><th>名称 / 变体</th><th>标签品名</th><th>款号</th><th>条码</th><th class="n">成本</th><th class="n">售价</th><th>待确认</th><th>在售</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><datalist id="serlist2">${[...new Set(S.products.map(p => p.series).filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
}

/* ---------- 渠道 ---------- */
function vChannels() {
  const m = compute();
  let rows = '';
  for (const [type, label] of GROUPS) {
    const list = S.channels.filter(c => c.type === type);
    list.forEach((c, i) => {
      const at = S.products.reduce((a, p) => a + (m[p.id].ch[c.id] || 0), 0), cum = S.products.reduce((a, p) => a + (m[p.id].cum[c.id] || 0), 0);
      const used = S.tx.some(t => t.ch === c.id), off = c.active === false;
      rows += `<tr data-drop="${c.id}" data-dir="v" class="${off ? 'off' : ''}"><td class="grip" draggable="true" data-drag="${c.id}" title="按住上下拖动">⠿</td>
      <td class="ed"><input data-cid="${c.id}" data-f="name" value="${esc(c.name)}"></td>
      <td class="ed"><input data-cid="${c.id}" data-f="short" value="${esc(c.short || '')}" placeholder="${esc(autoShort(c.name))}" style="width:90px" title="库存页表头显示的名字，留空 = 自动"></td>
      <td class="ed"><select data-cid="${c.id}" data-f="type">${Object.entries(CH_TYPES).map(([k, v]) => `<option value="${k}" ${c.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td class="ed"><input class="num pct" type="number" min="0" max="100" step="1" data-cid="${c.id}" data-f="rate" value="${Math.round(rateOf(c) * 100)}"> %</td>
      ${num(cum)}<td class="n">${c.type === 'consign' ? at : ''}</td>
      <td><button class="sm eye" data-act="hidec" data-id="${c.id}" title="${off ? '恢复显示' : '隐藏（数量保留）'}">${off ? EYE_OFF : EYE}</button> <span class="hint">${off ? '已隐藏' : ''}</span></td>
      <td><button class="sm" data-act="chup" data-id="${c.id}" ${i === 0 ? 'disabled' : ''}>↑</button> <button class="sm" data-act="chdown" data-id="${c.id}" ${i === list.length - 1 ? 'disabled' : ''}>↓</button></td>
      <td>${used ? '' : `<button class="sm" data-act="delc" data-id="${c.id}">删除</button>`}</td></tr>`;
    });
  }
  return `<p class="note">类型可以随时改：直营 = 卖出即出库；订货 = 对方直接向我们买货（比如财神庙），发出即卖出，「结算比例」填给他们的批发折扣；代发 = 合作店铺有订单我们才发，发出即售出，库存页多一列「退回」；寄售 = 货放在店里、卖出前仍属于我们；赠送 = KOL、朋友。改类型时，这个渠道以前的数量会一起换成新口径，不会丢。<br>不再合作的渠道点小眼睛隐藏：库存页不再显示这一列，但卖过的数量照样有效。拖左边的 ⠿ 或点 ↑ ↓ 调整顺序，库存页的列顺序跟着变。<br>表头简称 = 库存页表头上显示的短名字，留空就自动取（「淘宝 TAO」→ 淘宝，「寄售（未分店）」→ 未分店）；对账、流水、出货单仍用全名。<br>结算比例 = 卖出一件我们拿零售价的百分之几。四六分填 60，五五分填 50，45/55 填 55。个别产品在这家店价格不一样的，点库存页的产品名，在「各渠道单价」里单独填。</p>
  <div class="tools"><span class="addch"><input data-add="channel" placeholder="＋ 新渠道的名字"><select id="newch">${Object.entries(CH_TYPES).reverse().map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><button class="primary" data-act="addgo">添加渠道</button></span></div>
  <div class="wrap"><table><thead><tr><th></th><th>名称</th><th>表头简称</th><th>类型</th><th>结算比例（我们拿）</th><th class="n">累计出货</th><th class="n">现在在店</th><th>显示</th><th>顺序</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/* ---------- 设置 ---------- */
function vSettings() {
  if (CLOUD) return vCloud();
  return `<div class="cards">
  <div><h3>程序版本</h3><p>${APP_VERSION}</p></div>
  <div><h3>数据保存在哪里</h3><p>现在是试用版，数据只存在这台电脑的这个浏览器里，Burke 那边看不到。上传到 GitHub 之后才会两人共用。试用期间建议改完就导出一份备份。</p></div>
  <div><h3>备份</h3><p>导出全部产品、渠道和流水为一个 JSON 文件；换电脑或出问题时可以导入恢复。</p><button data-act="export">导出备份</button> <button data-act="import">导入备份</button><input type="file" id="file" accept=".json,application/json" hidden></div>
  <div><h3>导出库存表</h3><p>当前库存导出成 CSV，可以用 Excel / Numbers 打开。</p><button data-act="csv">导出 CSV</button></div>
  ${imgSettingsCard()}
  ${shipSettingsCard()}
  <div><h3>恢复到初始数据</h3><p>丢弃这个浏览器里的所有修改，回到 2026-11-12 从旧表导入的状态。</p><button class="warn" data-act="reset">恢复初始数据</button><p class="msg" id="rmsg"></p></div></div>`;
}

function imgSettingsCard() {
  const on = S.products.filter(p => p.active !== false), have = on.filter(p => Img.has(p.id)), no = on.filter(p => !Img.has(p.id));
  return `<div><h3>产品图片</h3><p>在售 ${on.length} 款里有 <b>${have.length}</b> 款有图。库存页、出货页、产品页的名字前面会显示小图，鼠标停上去看大一点的。${CLOUD ? '图片存在 GitHub 数据仓库的 img.json 里，两台电脑都能看到。' : '图片存在这台电脑的浏览器里。'}</p>
    <button data-act="imgpack">导入图片包</button><input type="file" id="imgpackf" accept=".json,application/json" hidden> <span class="hint">选 ERP系统 文件夹里的「forphor-erp-产品小图-….json」。已经有图的产品不会被覆盖。</span>
    ${Img.err ? `<p class="neg">${esc(Img.err)}</p>` : ''}${no.length ? `<p class="hint">还没有图的 ${no.length} 款：${no.slice(0, 40).map(p => esc(p.series.replace(/（[^）]*）/g, '') + ' · ' + p.name)).join('、')}${no.length > 40 ? '…' : ''}。到「产品」页点那一行最前面的「＋」选图，或者把图片直接拖进去。</p>` : ''}</div>`;
}
function vCloud() {
  const c = Cloud.cfg, hist = c.owner && c.repo ? `https://github.com/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}/commits/main/${Cloud.path()}` : '';
  const state = !Cloud.ready() ? '还没连接。填好下面三项，点「保存并连接」。'
    : Cloud.err ? `<span class="neg">${esc(Cloud.err)}</span>`
    : Cloud.missing ? '已连接，但仓库里还没有数据文件。请在下面上传初始数据。'
    : Cloud.loaded ? `已连接 <b>${esc(c.owner)}/${esc(c.repo)}</b>　·　${Cloud.dirty ? '有修改还没传上去' : '已同步'}${Cloud.last ? '　·　最后同步 ' + Cloud.last.toTimeString().slice(0, 5) : ''}` : '正在读取…';
  return `<div class="cards">
  <div><h3>GitHub 同步</h3><p>${state}</p><p class="hint">程序版本 ${APP_VERSION}</p>
    ${Cloud.ready() ? `<button data-act="csync">立即同步</button> ${hist ? `<a class="btnlink" href="${hist}" target="_blank" rel="noopener">查看修改历史 ↗</a>` : ''}` : ''}</div>
  ${Cloud.missing ? `<div><h3>上传初始数据（只需要做一次）</h3><p>选择一个数据文件：本机版「设置 → 导出备份」得到的 .json，或者 Claude 给你的「初始数据」文件。上传后你和 Burke 都用这一份。</p><button class="primary" data-act="cseed">选择文件并上传</button><input type="file" id="seedfile" accept=".json,application/json" hidden><p class="msg" id="seedmsg"></p></div>` : ''}
  <div><h3>连接设置</h3>
    <p><label>GitHub 用户名<br><input id="cowner" value="${esc(c.owner || 'Tarry-W')}" autocomplete="off"></label></p>
    <p><label>数据仓库（私有）<br><input id="crepo" value="${esc(c.repo || 'forphor-erp-data')}" autocomplete="off"></label></p>
    <p><label>访问令牌<br><input id="ctoken" type="password" value="${esc(c.token || '')}" placeholder="github_pat_…" autocomplete="off" style="width:100%;max-width:420px"></label></p>
    <button class="primary" data-act="cconnect">保存并连接</button> ${Cloud.ready() ? '<button data-act="cforget">在这台设备上退出</button>' : ''}
    <p class="hint">令牌只存在这台设备的这个浏览器里，不会上传到任何地方。换电脑、换浏览器、手机上打开，都要重新填一次。退出会清掉这台设备上的令牌和缓存，GitHub 上的数据不受影响。</p></div>
  <div><h3>备份</h3><p>导出全部数据为一个 JSON 文件，自己留一份。导入备份会<b>覆盖线上数据</b>（之前的版本在 GitHub 修改历史里还能找回）。</p><button data-act="export">导出备份</button> <button data-act="import">导入备份</button><input type="file" id="file" accept=".json,application/json" hidden></div>
  <div><h3>导出库存表</h3><p>当前库存导出成 CSV，可以用 Excel / Numbers 打开。</p><button data-act="csv">导出 CSV</button></div>
  ${imgSettingsCard()}
  ${shipSettingsCard()}</div>`;
}
function syncStatus() {
  const el = $('#saved'); if (!el) return;
  if (!CLOUD) return;
  el.classList.toggle('neg', !!Cloud.err);
  setTimeout(() => { el.title = el.textContent; });
  let w = $('#syncwarn'); const bad = !Cloud.ready() || !!Cloud.err, had = !!w;
  if (had !== bad && view === 'stock') setTimeout(fitGrid);
  if (bad) { if (!w) { w = document.createElement('div'); w.id = 'syncwarn'; const mn = document.querySelector('main'); if (mn) mn.insertBefore(w, mn.firstChild); } w.innerHTML = `⚠ 这台电脑的改动还没传到 GitHub${Cloud.err ? '：' + esc(Cloud.err) : '（还没连接）'}。现在录的库存和出货单只存在这台电脑上，另一台电脑看不到。<a href="#settings">去「设置」看看 →</a>`; } else if (w) w.remove();
  el.textContent = !Cloud.ready() ? '还没连接 GitHub，请到「设置」'
    : Cloud.err ? Cloud.err + (Cloud.dirty ? '。修改先存在本机，会自动重试' : '')
    : Cloud.missing ? '仓库里还没有数据'
    : Cloud.busy ? '正在保存到 GitHub…'
    : Cloud.dirty ? '有修改，马上保存…'
    : Cloud.loaded ? '已同步 ' + (Cloud.last ? Cloud.last.toTimeString().slice(0, 5) : '') : '正在读取…';
}
function changeNote(b, s) {   // 写进 GitHub 修改历史的一句话
  if (!b) return '上传初始数据';
  const parts = [], txNew = [];
  for (const [k, name] of [['tx', '流水'], ['ships', '出货单'], ['settles', '对账记录'], ['products', '产品'], ['channels', '渠道']]) {
    const B = new Map((b[k] || []).map(x => [x.id, JSON.stringify(x)])), ids = new Set(); let add = 0, mod = 0, del = 0;
    for (const x of s[k] || []) { ids.add(x.id); const o = B.get(x.id); if (o == null) { add++; if (k === 'tx') txNew.push(x); } else if (o !== JSON.stringify(x)) mod++; }
    for (const id of B.keys()) if (!ids.has(id)) del++;
    if (add) parts.push(`新增${add}条${name}`); if (mod) parts.push(`修改${mod}条${name}`); if (del) parts.push(`删除${del}条${name}`);
  }
  const det = txNew.slice(0, 3).map(t => { const p = (s.products || []).find(x => x.id === t.pid), c = (s.channels || []).find(x => x.id === t.ch); return `${(TYPES[t.type] || {}).l || t.type} ${p ? p.series + '·' + p.name : ''} ${t.qty}${c ? '（' + c.name + '）' : ''}`; });
  if ((b.imgRev || '') !== (s.imgRev || '')) parts.push('更新产品图片');
  return (parts.join('，') || '调整显示 / 排序') + (det.length ? '：' + det.join('；') + (txNew.length > 3 ? '…' : '') : '');
}
const editing = () => !!(ui.act || ($('#dlg') && $('#dlg').open) || (document.activeElement && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName) && document.activeElement.id !== 'user'));
let pullAt = 0;
async function cloudPull(force) {
  if (!CLOUD || !Cloud.ready() || Cloud.busy) { syncStatus(); return; }
  if (!force && Date.now() - pullAt < 15000) return;
  pullAt = Date.now();
  try {
    const r = await Cloud.get(); Cloud.err = '';
    if (r.missing) { Cloud.missing = true; Cloud.loaded = false; syncStatus(); if (view === 'settings') render(); else location.hash = '#settings'; return; }
    Cloud.missing = false;
    let changed = false;
    if (r.sha !== Cloud.sha) {
      if (Cloud.loaded && Cloud.dirty && Cloud.base) S = merge3(Cloud.base, S, r.s);
      else S = r.s;
      Cloud.base = clone(r.s); Cloud.sha = r.sha; changed = true; viewState();
    }
    const first = !Cloud.loaded; Cloud.loaded = true; Cloud.last = new Date(); Cloud.cache(); syncStatus();
    if (!Img.busy && (!Img.got || (S.imgRev && S.imgRev !== Img.sha))) Img.pull().then(ch => { if (ch) { if (editing()) Cloud.pending = true; else render(true); } if (Object.keys(Img.pend).length) Img.push(); }).catch(e => { Img.err = e.message; });
    if (changed || first) { if (editing()) Cloud.pending = true; else render(true); if (!first) toast('数据已更新（另一台设备刚改过）'); }
    if (Cloud.dirty) cloudPush();
  } catch (e) { Cloud.err = e.message; syncStatus(); if (view === 'settings') render(); }
}
async function cloudPush() {
  if (!CLOUD || !Cloud.loaded || !Cloud.ready()) return;
  if (Cloud.busy) { Cloud.again = true; return; }
  Cloud.busy = true; syncStatus();
  try {
    for (let i = 0; ; i++) {
      const rev0 = Cloud.rev, text = dump(S), snap = JSON.parse(text);
      const sha = await Cloud.put(text, user + '：' + changeNote(Cloud.base, snap));
      if (sha) { Cloud.sha = sha; Cloud.base = snap; Cloud.dirty = Cloud.rev !== rev0; break; }
      if (i >= 3) throw new Error('保存冲突重试了几次都没成功，请点「立即同步」');
      const r = await Cloud.get();   // 对方刚改过：取回最新的，合并后再存
      if (r.missing || !Cloud.base) { S = r.s || S; Cloud.base = clone(r.s); Cloud.sha = r.sha || null; Cloud.dirty = false; throw new Error('仓库里已经有数据了，已改用仓库里的数据'); }
      S = merge3(Cloud.base, S, r.s); Cloud.base = clone(r.s); Cloud.sha = r.sha; viewState();
      if (editing()) Cloud.pending = true; else render(true);
    }
    Cloud.err = ''; Cloud.last = new Date();
  } catch (e) {
    Cloud.err = e.message; if (e.net) setTimeout(cloudPush, 30000);
  } finally {
    Cloud.busy = false; Cloud.cache(); syncStatus();
    if (view === 'settings' && !editing()) render(true);
    if (Cloud.again) { Cloud.again = false; cloudPush(); }
  }
}
function toast(t) { let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); } el.textContent = t; el.className = 'show'; clearTimeout(toast.t); toast.t = setTimeout(() => el.className = '', 4000); }

/* ---------- 记一笔 ---------- */
const plabel = p => (p.sku ? p.sku + '｜' : '') + p.series + ' ' + p.name;
function findProduct(v) {
  v = String(v || '').trim(); if (!v) return null;
  const lo = v.toLowerCase(), act = S.products.filter(p => p.active !== false);
  return act.find(p => plabel(p) === v) || (act.filter(p => p.sku && p.sku.toLowerCase() === lo).length === 1 ? act.find(p => p.sku.toLowerCase() === lo) : null) || (act.filter(p => p.barcode === v).length === 1 ? act.find(p => p.barcode === v) : null)
    || (act.filter(p => match(p, v)).length === 1 ? act.find(p => match(p, v)) : null);
}
let rec = null;
function openRecord(pid, type) {
  rec = { type: type || 'sale', armed: false };
  const p = pid && P(pid);
  $('#dlg').innerHTML = `<h2>记一笔</h2><form method="dialog" id="rf">
    <div class="chips">${Object.entries(TYPES).map(([k, v]) => `<button type="button" data-t="${k}">${v.l}</button>`).join('')}</div>
    <p class="hint" id="rhint"></p>
    <label>产品（可输入名称、款号，或扫条码）<input id="rp" list="plist" autocomplete="off" value="${p ? esc(plabel(p)) : ''}"><datalist id="plist">${S.products.filter(x => x.active !== false).map(x => `<option value="${esc(plabel(x))}">`).join('')}</datalist></label>
    <label id="rnpw" hidden>新产品放进哪个品类<select id="rnp"></select></label>
    <label id="rcw">渠道<select id="rc"></select><input id="rcn" placeholder="新渠道的名字" hidden></label>
    <div class="row2"><label>数量<input id="rq" type="number" inputmode="numeric" step="1" value="1"></label><label>日期<input id="rd" type="date" value="${today()}"></label></div>
    <label>备注（可不填）<input id="rn"></label>
    <p class="msg" id="rmsg2"></p>
    <div class="acts"><button type="button" data-act="close">取消</button><button type="submit" class="primary" id="rs">保存</button></div></form>`;
  syncRecord();
  $('#dlg').showModal();
  (p ? $('#rq') : $('#rp')).focus(); if (p) $('#rq').select();
}
function syncRecord() {
  const T = TYPES[rec.type];
  document.querySelectorAll('#dlg .chips button').forEach(b => b.classList.toggle('on', b.dataset.t === rec.type));
  $('#rhint').textContent = T.hint;
  const need = T.need, sel = $('#rc'), prev = sel.value;
  let chs = [];
  if (need) chs = S.channels.filter(c => fits(c, need) && c.active !== false);
  else if (rec.type === 'ret') chs = S.channels.filter(c => fits(c, 'sale') && c.active !== false);
  $('#rcw').style.display = chs.length ? '' : 'none';
  sel.innerHTML = (need ? '' : '<option value="">不指定</option>') + chs.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('') + (need ? '<option value="__new">＋ 新渠道…</option>' : '');
  $('#rcw').style.display = (chs.length || need) ? '' : 'none';
  if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
  $('#rcn').hidden = sel.value !== '__new';
  rec.armed = false; $('#rs').textContent = '保存'; $('#rmsg2').textContent = '';
}
function submitRecord() {
  const msg = $('#rmsg2'), q = Number($('#rq').value), T = TYPES[rec.type], date = $('#rd').value, typed = $('#rp').value.trim();
  let p = findProduct(typed), ch = $('#rc').value || null;
  if (!p && typed && !S.products.some(x => x.active !== false && match(x, typed))) {
    if (rec.newp !== typed) { rec.newp = typed; $('#rnp').innerHTML = seriesOptions(guessSeries(typed)); $('#rnpw').hidden = false; $('#rs').textContent = '新建并保存'; msg.textContent = `没有叫「${typed}」的产品。在上面选好它属于哪个品类，再点「新建并保存」。`; return; }
    const [ncat, nser] = splitSeries($('#rnp').value); p = addProduct(typed, nser, ncat); rec.armed = true; $('#rnpw').hidden = true;
  }
  if (ch === '__new') { const c = addChannel($('#rcn').value, T.need); if (!c) { msg.textContent = '请填新渠道的名字。'; return; } ch = c.id; }
  if (!p) { const n = S.products.filter(x => x.active !== false && match(x, $('#rp').value.trim())).length; msg.textContent = n > 1 ? `有 ${n} 个产品符合（同一款号或条码的不同颜色），请从列表里选一个。` : '没有找到这个产品，请从列表里选一个。'; return; }
  if (!Number.isInteger(q) || q === 0 || (q < 0 && rec.type !== 'adj')) { msg.textContent = rec.type === 'adj' ? '数量要填整数，不能是 0。' : '数量要填大于 0 的整数。'; return; }
  if (T.need && !ch) { msg.textContent = '请先在「渠道」里添加一个' + CH_TYPES[T.need] + '渠道。'; return; }
  if (!date) { msg.textContent = '请填日期。'; return; }
  const r = compute()[p.id];
  let have = null;
  if (['sale', 'gift', 'c_out'].includes(rec.type)) have = r.wh; else if (['c_sold', 'c_back'].includes(rec.type)) have = r.ch[ch] || 0;
  if (have != null && q > have && !rec.armed) {
    rec.armed = true; $('#rs').textContent = '仍然保存';
    msg.textContent = `${['sale', 'gift', 'c_out'].includes(rec.type) ? '本仓' : C(ch).name}只有 ${have} 件，保存后会变成负数。确认无误请再点一次。`; return;
  }
  S.tx.push({ id: uid(), date, pid: p.id, type: rec.type, ch, qty: q, by: user, note: $('#rn').value.trim() });
  save(); $('#dlg').close(); render();
}

/* ---------- 渲染与事件 ---------- */
let view = 'stock';
function render(keepFocus) {
  const ci0 = $('#cellin'), typing = ci0 && !ci0.dataset.done ? { k: ci0.dataset.pid + '|' + ci0.dataset.col, v: ci0.value } : null;
  const f = keepFocus && document.activeElement && document.activeElement.id, pos = f && document.activeElement.selectionStart;
  $('#nav').innerHTML = VIEWS.map(([k, l]) => `<a href="#${k}" class="${k === view ? 'on' : ''}">${l}</a>`).join('');
  $('#title').textContent = VIEWS.find(v => v[0] === view)[1];
  const w0 = $('#view .wrap'), sl = w0 ? w0.scrollLeft : 0, st = w0 ? w0.scrollTop : 0, sy = window.scrollY, same = $('#view').dataset.v === view;
  $('#view').dataset.v = view;
  $('#view').innerHTML = { stock: vStock, ship: vShip, ledger: vLedger, settle: vSettle, products: vProducts, channels: vChannels, settings: vSettings }[view]();
  if (view === 'settle' && !ui.scal && C(ui.sch) && C(ui.sch).type === 'consign') { if (ui.simp) applyImport(); else settleSum(); }
  if (view === 'stock') { fitGrid(); hcol = null; const ci = $('#cellin'); if (ci && typing && typing.k === ci.dataset.pid + '|' + ci.dataset.col) { ci.value = typing.v; } if (ci) { cellInfo(ci.dataset.pid, ci.dataset.col); if (document.activeElement !== ci && !($('#dlg') && $('#dlg').open)) { ci.focus(); if (typing && typing.v !== ci.dataset.v) { const n = ci.value.length; ci.setSelectionRange(n, n); previewCell(ci); } else ci.select(); } } }
  const w1 = $('#view .wrap'); if (same && w1) { w1.scrollLeft = sl; w1.scrollTop = st; window.scrollTo(0, sy); }
  if (f && $('#' + f)) { const el = $('#' + f); el.focus(); try { el.setSelectionRange(pos, pos); } catch (e) {} }
}
function route() { const h = location.hash.slice(1); view = VIEWS.some(v => v[0] === h) ? h : 'stock'; render(); window.scrollTo(0, 0); }
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
const armed = {}; let cellTimer = 0;
function twoStep(btn, key, label) { // 危险操作：第一次点变成确认，第二次才执行
  if (armed[key]) { delete armed[key]; return true; }
  for (const k in armed) delete armed[k];
  armed[key] = 1; btn.textContent = label; btn.classList.add('warn'); return false;
}

document.addEventListener('click', e => {
  if (ui.act && !e.target.closest('td.cell') && !e.target.closest('#dlg')) {
    clearTimeout(cellTimer); ui.act = null;
    if (!e.target.closest('[data-act]')) { render(); return; }
  }
  const chip = e.target.closest('#dlg .chips button'); if (chip) { rec.type = chip.dataset.t; syncRecord(); return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, id = b.dataset.id;
  clearTimeout(cellTimer);
  if (a === 'cell') { commitInput(); ui.act = b.dataset.pid + '|' + b.dataset.col; render(); const i = $('#cellin'); if (i) { i.focus(); i.select(); } }
  else if (a === 'step') { const i = $('#cellin'); commitInput(); applyDelta(i.dataset.pid, i.dataset.col, Number(b.dataset.d)); render(); }
  else if (a === 'show') { ui.show = b.dataset.v; render(); }
  else if (a === 'addto') { ui.addto = b.dataset.k && ui.addto !== b.dataset.k ? b.dataset.k : null; if (ui.addto) { const [c] = ui.addto.split('|'); if (c.startsWith('cat:')) ui.cclosed[c.slice(4)] = false; else { ui.cclosed[c] = false; ui.closed[ui.addto] = false; } } render(); const i = $('#view [autofocus]'); if (i) { i.focus(); i.scrollIntoView({ block: 'nearest' }); } }
  else if (a === 'addch') { ui.addch = ui.addch === id ? null : id; render(); const i = $('#view th.addc input'); if (i) { i.focus(); i.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } }
  else if (a === 'pimg') { pickImg(id); }
  else if (a === 'pimgdel') { if (twoStep(b, 'pimgdel' + id, '确认去掉')) { Img.set(id, null); render(); toast('已去掉图片'); } }
  else if (a === 'npimg') { pickImg('__new'); }
  else if (a === 'npimgx') { ui.npImg = ''; render(); }
  else if (a === 'imgpack') { $('#imgpackf').click(); }
  else if (a === 'addgo') { const i = b.parentElement.querySelector('[data-add]'); if (i) doAdd(i); }
  else if (a === 'edit') { ui.edit = !ui.edit; ui.act = null; ui.addto = null; ui.addch = null; ui.rn = null; render(); }
  else if (a === 'rnch') { ui.rn = id; render(); const i = $('#view input.rn'); if (i) { i.focus(); i.select(); } }
  else if (a === 'golog') { ui.lp = b.dataset.pid || ''; ui.lc = b.dataset.ch || ''; ui.lt = b.dataset.t || ''; ui.lh = true; ui.lq = ''; location.hash = '#ledger'; }
  else if (a === 'gosettle') { ui.sch = b.dataset.ch; ui.scal = false; location.hash = '#settle'; }
  else if (a === 'lpclear') { ui.lp = ''; render(); }
  else if (a === 'cat') { ui.cat = b.dataset.v; render(); }
  else if (a === 'gen') { ui.gen = ui.gen === id ? null : id; ui.open[id] = true; render(); genPreview(); }
  else if (a === 'genok') { const code = genCode(); if (!code) { $('#ghint').textContent = '系列、品类、颜色、序号都要选。'; return; } const p = P(id), cat = (SKU_CAT.find(x => x[0] === $('#gcat').value) || [])[2]; p.sku = code; delete p.color; if (!p.cat && cat) p.cat = cat; ui.gen = null; save(); render(); }
  else if (a === 'hides') { const v = viewState(), k = b.dataset.k; v.hideSeries = v.hideSeries.includes(k) ? v.hideSeries.filter(x => x !== k) : v.hideSeries.concat(k); save(); render(); }
  else if (a === 'smove') { const k = b.dataset.k, c = b.dataset.c || '', d = Number(b.dataset.d), hs = new Set(viewState().hideSeries), order = [...new Set(S.products.filter(p => p.active !== false && !hs.has(p.series) && (p.cat || '') === c).map(p => p.series))], i = order.indexOf(k), t = order[i + d]; if (t != null) { moveSeries(k, t, d > 0); render(); } }
  else if (a === 'cfold') { ui.cclosed[b.dataset.k] = !ui.cclosed[b.dataset.k]; render(); }
  else if (a === 'hidecat') { const v = viewState(), k = b.dataset.k; v.hideCat = v.hideCat.includes(k) ? v.hideCat.filter(x => x !== k) : v.hideCat.concat(k); save(); render(); }
  else if (a === 'cmove') { const v = viewState(), k = b.dataset.k, d = Number(b.dataset.d), hc = new Set(v.hideCat), hs = new Set(v.hideSeries); for (const c of new Set(S.products.map(p => p.cat || ''))) if (!v.catOrder.includes(c)) v.catOrder.push(c);
    const vis = v.catOrder.filter(c => !hc.has(c) && S.products.some(p => (p.cat || '') === c && p.active !== false && !hs.has(p.series))), i = vis.indexOf(k), t = vis[i + d]; if (t == null) return;
    v.catOrder = v.catOrder.filter(c => c !== k); v.catOrder.splice(v.catOrder.indexOf(t) + (d > 0 ? 1 : 0), 0, k); save(); render(); }
  else if (a === 'vis') openVis();
  else if (a === 'gmove') { const vis = gridCols().filter(g => ui.edit || g.chs.length).map(g => g.t), i = vis.indexOf(id), t = vis[i + Number(b.dataset.d)]; if (t) { moveGroup(id, t, Number(b.dataset.d) > 0); render(); } }
  else if (a === 'hidep') { const p = P(id); p.active = p.active === false; save(); render(); }
  else if (a === 'hidec') { const c = C(id); c.active = c.active === false; save(); render(); }
  else if (a === 'chup' || a === 'chdown') {
    const c = C(id), same = S.channels.filter(x => x.type === c.type), i = same.indexOf(c), t = same[i + (a === 'chup' ? -1 : 1)];
    if (t) { moveChannel(id, t.id, a === 'chdown'); render(); }
  }
  else if (a === 'record') openRecord(id, b.dataset.type);
  else if (a === 'close') $('#dlg').close();
  else if (a === 'fold') { ui.closed[b.dataset.k] = !ui.closed[b.dataset.k]; render(); }
  else if (a === 'open') { ui.open[id] = !ui.open[id]; render(); }
  else if (a === 'more') { ui.lmax += 300; render(); }
  else if (a === 'del') { if (twoStep(b, 'del' + id, '确认删除')) { S.tx = S.tx.filter(t => t.id !== id); save(); render(); } }
  else if (a === 'delp') { if (twoStep(b, 'delp' + id, '确认删除')) { S.products = S.products.filter(p => p.id !== id); save(); render(); } }
  else if (a === 'delc') { if (twoStep(b, 'delc' + id, '确认删除')) { S.channels = S.channels.filter(c => c.id !== id); save(); render(); } }
  else if (a === 'addp_old') { ui.pq = ''; ui.pf = ''; S.products.unshift({ id: 'p' + uid(), series: '', cat: '', name: '', en: '', sku: '', barcode: '', cost: null, price: null, note: '', active: true }); save(); render(); $('#view td input').focus(); }
  else if (a === 'sch') { ui.sch = id; ui.simp = null; ui.scal = false; ui.scalAdd = []; render(); }
  else if (a === 'smode') { ui.smode = b.dataset.v; render(); }
  else if (a === 'sfile') $('#sfile').click();
  else if (a === 'sclear') { ui.simp = null; render(); }
  else if (a === 'scal') { ui.scal = !ui.scal; ui.scalAdd = []; ui.simp = null; render(); }
  else if (a === 'calsave') {
    const ch = ui.sch, sid = uid(), date = $('#sdate').value || today(), lines = [], msg = $('#smsg'); let bad = false;
    document.querySelectorAll('#view tr[data-pid]').forEach(tr => {
      const from = Number(tr.dataset.have), raw = tr.querySelector('.calin').value, to = Number(raw);
      if (raw === '' || !Number.isInteger(to) || to < 0) { bad = true; tr.querySelector('.calin').classList.add('bad'); return; }
      if (to !== from) lines.push({ pid: tr.dataset.pid, from, to });
    });
    if (bad) { msg.textContent = '标红的格子请填 0 或正整数。'; return; }
    if (!lines.length) { msg.textContent = '数量都没变，不需要保存。'; return; }
    let miss = false;
    for (const l of lines) { const tr = document.querySelector(`#view tr[data-pid="${l.pid}"]`), sel = tr.querySelector('.calsel'); l.how = sel ? sel.value : ''; if (!l.how || (CAL_HOW[l.how].dir < 0) !== (l.to < l.from)) { miss = true; if (sel) sel.classList.add('bad'); } }
    if (miss) { msg.textContent = '标红的差异请选一个去向。'; return; }
    for (const l of lines) { const d = Math.abs(l.to - l.from), h = CAL_HOW[l.how]; S.tx.push({ id: uid(), date, pid: l.pid, type: h.type, ch, qty: h.type === 'adj' ? l.to - l.from : d, by: user, note: '校准：' + h.l, sid }); }
    S.settles = S.settles || []; S.settles.push({ id: sid, ch, kind: 'calib', manual: true, month: date.slice(0, 7), date, by: user, src: $('#calwhy').value.trim() || '手动校准', lines });
    ui.scal = false; ui.scalAdd = []; ui.sopen[sid] = true; save(); render();
    if ($('#smsg')) $('#smsg').classList.add('ok'), $('#smsg').textContent = `已校准 ${lines.length} 款，记录在下面。`;
  }
  else if (a === 'tohist') { const h = $('#hist'); if (h) h.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  else if (a === 'dropsync') {
    const ch = ui.sch, d = dropCalc(ui.simp), m = compute(), sid = uid(), date = $('#sdate').value || today(), lines = [];
    for (const p of S.products) {
      const a = d.agg[p.id] || { out: 0, back: 0 }, so = m[p.id].cum[ch] || 0, sb = m[p.id].retc[ch] || 0;
      if (!a.out && !a.back && !so && !sb) continue;
      const dOut = a.out - so, dBack = a.back - sb;
      if (dOut) S.tx.push({ id: uid(), date, pid: p.id, type: 'sale', ch, qty: dOut, by: user, note: '按订单明细对齐', sid });
      if (dBack) S.tx.push({ id: uid(), date, pid: p.id, type: 'ret', ch, qty: dBack, by: user, note: '按订单明细对齐', sid });
      lines.push({ pid: p.id, out: a.out, back: a.back, dOut, dBack });
    }
    S.settles = S.settles || []; S.settles.push({ id: sid, ch, kind: 'orders', month: d.last, date, by: user, lines, src: ui.simp.src });
    ui.simp = null; ui.sopen[sid] = true; save(); render();
    if ($('#smsg')) $('#smsg').classList.add('ok'), $('#smsg').textContent = '已按明细更新，记录在下面。';
  }
  else if (a === 'sopen') { ui.sopen[id] = !ui.sopen[id]; render(); }
  else if (a === 'sparse') { const t = $('#spaste').value; setImport(t.split(/\r?\n/).map(l => l.split(/\t|,|，| {2,}/)), '粘贴的账单'); }
  else if (a === 'gfold') { const v = viewState(); v.fold[id] = !v.fold[id]; ui.act = null; save(); render(); }
  else if (a === 'fillsold') { document.querySelectorAll('#view tr[data-pid]').forEach(tr => { tr.querySelector('.sold').value = ui.smode === 'left' ? 0 : tr.dataset.have; }); settleSum(); }
  else if (a === 'unsettle') { if (twoStep(b, 'us' + id, '确认撤销')) { S.tx = S.tx.filter(t => t.sid !== id); S.settles = (S.settles || []).filter(x => x.id !== id); save(); render(); } }
  else if (a === 'settle') {
    const month = $('#smonth').value, ch = ui.sch, sid = uid(), add = [], lines = [], msg = $('#smsg'), date = $('#sdate').value || today(), calib = ui.smode === 'left'; let bad = false;
    document.querySelectorAll('#view tr[data-pid]').forEach(tr => {
      const n = soldOf(tr); if (Number.isNaN(n)) { bad = true; return; }
      const pv = tr.querySelector('.sp').value, price = pv === '' ? null : Number(pv);
      if (n) { add.push({ id: uid(), date, pid: tr.dataset.pid, type: 'c_sold', ch, qty: n, by: user, note: (month || date) + ' 对账', sid }); lines.push({ pid: tr.dataset.pid, qty: n, price }); }
    });
    if (bad) { msg.textContent = '标红的行数量超过了系统里的在店数量。先在库存页把这家店的数量改对，或者改这里的数。'; return; }
    if (!month) { msg.textContent = '请选结算月份。'; return; }
    if (!add.length) { msg.textContent = '还没有填任何数量，或者填的结果是没有卖出。'; return; }
    if ((S.settles || []).some(x => x.ch === ch && x.month === month) && !twoStep(b, 'dup' + ch + month, `${month} 已经对过一次，仍然保存`)) return;
    S.tx.push(...add); S.settles = S.settles || []; S.settles.push({ id: sid, ch, month, date, by: user, lines, calib, src: ui.simp && ui.simp.ch === ch ? ui.simp.src : '' });
    ui.simp = null; ui.sopen[sid] = true; save(); render();
    if ($('#smsg')) $('#smsg').classList.add('ok'), $('#smsg').textContent = `已保存 ${month} 账单：${lines.reduce((x, l) => x + l.qty, 0)} 件记为卖出。明细在下面。`;
  }
  else if (a === 'shch') { ui.sh.ch = id; ui.sh.disc = null; ui.sh.pay = null; const cv = C(id) && C(id).ship && C(id).ship.via; if (cv) ui.sh.via = cv; saveDraft(); render(); }
  else if (a === 'shdisc0') { ui.sh.disc = null; saveDraft(); render(); }
  else if (a === 'shstep') { const pid = b.dataset.spid; shipSet(pid, 'q', ((ui.sh.lines[pid] || {}).q || 0) + Number(b.dataset.d)); const i = $(`#view input.shq[data-spid="${pid}"]`); if (i) i.value = (ui.sh.lines[pid] || {}).q || ''; }
  else if (a === 'shgo') shipGo(b);
  else if (a === 'shclear') { if (!Object.keys(ui.sh.lines).length || twoStep(b, 'shclear', '确认清空')) { const ch = ui.sh.ch; ui.sh = newDraft(); ui.sh.ch = ch; saveDraft(); render(); } }
  else if (a === 'shfile') $('#shfile').click();
  else if (a === 'shprint') { const s = ships().find(x => x.id === id); if (s) printShip(s); }
  else if (a === 'shpdf' || a === 'shxls') { const s = ships().find(x => x.id === id); if (s) shipDownload(b, s, a === 'shpdf' ? 'pdf' : 'xlsx'); }
  else if (a === 'shdone') { ui.shDone = null; render(); }
  else if (a === 'gostock') { location.hash = '#stock'; }
  else if (a === 'shundo') { if (twoStep(b, 'shundo' + id, '确认撤销，货退回本仓')) { S.tx = S.tx.filter(t => t.ship !== id); S.ships = ships().filter(x => x.id !== id); if (ui.shDone === id) ui.shDone = null; if (ui.sh.edit === id) { ui.sh = newDraft(); saveDraft(); } save(); render(); toast('已撤销这张出货单'); } }
  else if (a === 'shedit') shipEdit(id, b);
  else if (a === 'shcancel') { ui.sh = newDraft(); saveDraft(); render(); toast('已取消修改，原单没有变'); }
  else if (a === 'export') download(today() + '-forphor-erp-备份.json', JSON.stringify(S), 'application/json');
  else if (a === 'import') { if (!CLOUD || twoStep(b, 'import', '确认：用备份覆盖线上数据')) $('#file').click(); }
  else if (a === 'cconnect') {
    const cfg = { owner: $('#cowner').value.trim(), repo: $('#crepo').value.trim(), token: $('#ctoken').value.trim() };
    if (!cfg.owner || !cfg.repo || !cfg.token) { Cloud.err = '三项都要填'; render(); return; }
    const changedRepo = cfg.owner !== Cloud.cfg.owner || cfg.repo !== Cloud.cfg.repo;
    Cloud.cfg = cfg; try { localStorage.setItem(CKEY, JSON.stringify(cfg)); } catch (x) {}
    if (changedRepo) { Cloud.sha = null; Cloud.base = null; Cloud.loaded = false; Cloud.dirty = false; S = EMPTY(); }
    Cloud.err = ''; syncStatus(); render(); cloudPull(true);
  }
  else if (a === 'csync') { cloudPull(true); }
  else if (a === 'cforget') { if (twoStep(b, 'cforget', '确认退出（GitHub 上的数据不受影响）')) { try { localStorage.removeItem(CKEY); localStorage.removeItem(CACHE); } catch (x) {} Cloud.cfg = {}; Cloud.sha = null; Cloud.base = null; Cloud.loaded = false; Cloud.dirty = false; S = EMPTY(); syncStatus(); render(); } }
  else if (a === 'cseed') $('#seedfile').click();
  else if (a === 'csv') {
    const m = compute(), q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const lines = [['系列', '名称', '款号', '条码', '成本', '售价', '本仓', '寄售在外', '合计', '累计进货', '累计售出'].join(',')];
    for (const p of S.products) { const r = m[p.id]; lines.push([q(p.series), q(p.name), q(p.sku), q(p.barcode), p.cost ?? '', p.price ?? '', r.wh, r.out, r.wh + r.out, r.in, r.sold].join(',')); }
    download(today() + '-forphor-库存.csv', '﻿' + lines.join('\n'), 'text/csv');
  }
  else if (a === 'reset') { if (twoStep(b, 'reset', '确认恢复，丢弃所有修改')) { S = JSON.parse(JSON.stringify(window.FORPHOR_SEED)); save(); render(); } }
});
document.addEventListener('submit', e => { if (e.target.id === 'rf') { e.preventDefault(); submitRecord(); } });
document.addEventListener('input', e => {
  if (e.target.id === 'cellin') { previewCell(e.target); return; }
  const t = e.target;
  if (t.classList.contains('shq')) shipSet(t.dataset.spid, 'q', t.value);
  else if (t.classList.contains('shs')) shipSet(t.dataset.spid, 's', t.value);
  else if (t.classList.contains('shp')) { const L = ui.sh.lines[t.dataset.spid] || (ui.sh.lines[t.dataset.spid] = { q: 0, s: 0 }); L.p = t.value === '' ? null : Math.max(0, Number(t.value)); if (L.p == null) delete L.p; shipRefresh(); }
  else if (t.id === 'shdisc') { const v = Number(t.value); ui.sh.disc = t.value === '' || isNaN(v) ? null : Math.min(100, Math.max(0, v)) / 100; const em = t.parentElement.querySelector('em'); if (em) em.textContent = discLabel(draftDisc(C(ui.sh.ch))); shipRefresh(); document.querySelectorAll('#view input.shp').forEach(i => { const p = P(i.dataset.spid); if (p && ui.sh.lines[p.id] && ui.sh.lines[p.id].q > 0) i.placeholder = fmt0(lineSP(p, C(ui.sh.ch)) ?? ''); }); }
  else if (t.id === 'shpay') { ui.sh.pay = t.checked; shipRefresh(); }
  else if (t.id === 'shfind') { ui.sh.find = t.value; saveDraft(); render(true); }
  else if (t.dataset.shto) { const c = C(ui.sh.ch); if (c) { c.ship = Object.assign({}, c.ship, { [t.dataset.shto]: t.value.trim() }); shipRefresh(); } }
  else if (['shdate', 'shvia', 'shtrack'].includes(t.id)) { ui.sh[t.id.slice(2)] = t.value; if (t.id === 'shvia') { const l = $('#shtrackl'); if (l) l.hidden = t.value !== '邮寄'; } shipRefresh(); }
  else if (t.id === 'q') { ui.q = t.value; render(true); }
  else if (t.id === 'lq') { ui.lq = t.value; render(true); }
  else if (t.id === 'pq') { ui.pq = t.value; render(true); }
  else if (t.classList.contains('calin')) { const tr = t.closest('tr'), d = Number(t.value) - Number(tr.dataset.have); tr.querySelector('.caldiff').textContent = t.value === '' || !d ? '' : (d > 0 ? '+' : '') + d; t.classList.remove('bad');
    const old = tr.querySelector('.calsel'), keep = old && old.value && CAL_HOW[old.value] && Math.sign(d) === CAL_HOW[old.value].dir ? old.value : '';
    tr.querySelector('.calhow').innerHTML = calSelect(t.value === '' ? 0 : d); if (keep) tr.querySelector('.calsel').value = keep; }
  else if (t.classList.contains('calsel')) t.classList.remove('bad');
  else if (t.classList.contains('leftin')) {   // 直接改「对账后还在店」，卖出数跟着算
    const tr = t.closest('tr'), have = Number(tr.dataset.have), v = parseInt(t.value, 10), ok = !isNaN(v) && v >= 0 && v <= have;
    t.classList.toggle('bad', !ok && t.value !== ''); if (ok) tr.querySelector('.sold').value = have - v || ''; settleSum();
  }
  else if (t.classList.contains('sold') || t.classList.contains('sp')) settleSum();
  else if (t.dataset.vis) {
    const [k, v] = [t.dataset.vis.slice(0, 1), t.dataset.vis.slice(2)], vs = viewState(), on = t.checked;
    if (k === 'c') vs.hideCat = on ? vs.hideCat.filter(x => x !== v) : [...new Set(vs.hideCat.concat(v))];
    else if (k === 's') vs.hideSeries = on ? vs.hideSeries.filter(x => x !== v) : [...new Set(vs.hideSeries.concat(v))];
    else { const p = P(v); if (p) p.active = on; }
    save(); render();
  }
  else if (t.closest('#dlg') && rec && rec.armed) { rec.armed = false; $('#rs').textContent = '保存'; $('#rmsg2').textContent = ''; }
});
function pickImg(pid) {
  let f = $('#imgpick'); if (!f) { f = document.createElement('input'); f.type = 'file'; f.id = 'imgpick'; f.accept = 'image/*'; f.hidden = true; document.body.appendChild(f); }
  f.dataset.pid = pid; f.value = ''; f.click();
}
async function useImg(pid, file) {
  try {
    const d = await makeThumb(file);
    if (pid === '__new') { ui.npImg = d; keepNewName(); render(); restoreNewName(); return; }
    const p = P(pid); if (!p) return; Img.set(pid, d); render(); toast(`${p.name} 的图片已换好`);
  } catch (er) { toast(er.message); }
}
let newNameKeep = null;   // 选图片时会重画页面，先记下正在写的新产品名字
function keepNewName() { const i = $('#view [data-add="np"], #view [data-add="product"]'); newNameKeep = i ? { sel: i.id ? '#' + i.id : `[data-add="product"][data-series="${CSS.escape(i.dataset.series)}"]`, v: i.value } : null; }
function restoreNewName() { if (!newNameKeep) return; const i = $('#view ' + newNameKeep.sel); if (i) { i.value = newNameKeep.v; i.focus(); } newNameKeep = null; }
document.addEventListener('change', e => {
  if (e.target.id === 'cellin') return;
  if (e.target.id === 'imgpick') { const f = e.target.files[0]; if (f) useImg(e.target.dataset.pid, f); return; }
  if (e.target.id === 'imgpackf') { const f = e.target.files[0]; e.target.value = ''; if (!f) return; f.text().then(t => { let j; try { j = JSON.parse(t); } catch (er) { toast('这个文件不是图片包'); return; } if (!j || j.kind !== 'forphor-erp-img') { toast('这个文件不是 ERP 的图片包'); return; } const r = importPack(j); render(); toast(`已导入 ${r.n} 款的图片` + (r.skip ? `，${r.skip} 款原来就有图没覆盖` : '') + (r.miss ? `，${r.miss} 张没对上产品（ERP 里可能没有这一款）` : '')); }); return; }
  if (e.target.classList.contains('npcolor')) { ui.npColor = e.target.value; const sp = e.target.parentElement.querySelector('span'); if (sp) sp.textContent = '颜色'; return; }   // 库存格的输入框：回车 / 离开时由 commitInput 处理，不当成产品资料改
  if (e.target.id === 'npser') { const nw = e.target.value === '__new'; $('#npsern').hidden = !nw; $('#npcat').hidden = !nw; if (nw) $('#npsern').focus(); else { ui.npser = e.target.value; $('#npname').focus(); } return; }
  const t = e.target;
  if (t.id === 'shfile') { const f = t.files[0]; if (f) shipFile(f); t.value = ''; return; }
  if (t.id === 'shby') { ui.sh.by = t.value; shipRefresh(); return; }
  if (t.dataset.shto) { save(); return; }
  if (t.dataset.sf) { S.shipFrom = Object.assign(shipFrom(), { [t.dataset.sf]: t.value.trim() }); if (t.dataset.sf === 'by') { ui.sh.by = t.value; saveDraft(); } save(); return; }
  if (t.dataset.spid || ['shdate', 'shvia', 'shtrack', 'shfind', 'shdisc'].includes(t.id)) return;
  if (t.id === 'shpay') { ui.sh.pay = t.checked; shipRefresh(); return; }
  if (['gser', 'gcat', 'gcol', 'gnum'].includes(t.id)) { if (t.id !== 'gnum') $('#gnum').value = t.id === 'gcol' && $('#gnum').value ? $('#gnum').value : ''; genPreview(); return; }
  if (t.id === 'caladd') { const p = findProduct(t.value); if (p) { const keep = {}; document.querySelectorAll('#view tr[data-pid]').forEach(tr => { keep[tr.dataset.pid] = [tr.querySelector('.calin').value, (tr.querySelector('.calsel') || {}).value]; }); ui.scalAdd.push(p.id); render(); for (const [k, [v, h]] of Object.entries(keep)) { const i = $(`#view tr[data-pid="${k}"] .calin`); if (i) { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); const se = $(`#view tr[data-pid="${k}"] .calsel`); if (se && h && [...se.options].some(o => o.value === h)) se.value = h; } } } }
  else if (t.id === 'smi') { ui.simp.mi = Number(t.value); render(); }
  else if (t.id === 'sfile') {
    const f = t.files[0]; if (!f) return;
    f.arrayBuffer().then(buf => { const wb = XLSX.read(buf, { type: 'array' }); setImport(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: false }), f.name); })
      .catch(() => { if ($('#smsg')) $('#smsg').textContent = '这个文件读不出来，请换成 .xlsx，或者用复制粘贴。'; });
  }
  else if (t.classList.contains('sp')) { const tr = t.closest('tr'); setPrice(ui.sch, tr.dataset.pid, t.value === '' ? null : Number(t.value)); }
  else if (t.dataset.alias) { const p = findProduct(t.value); if (p) { S.alias = S.alias || {}; S.alias[t.dataset.alias] = [p.id]; save(); render(); } }
  else if (t.dataset.cp) { setPrice(t.dataset.cp, t.dataset.pid, t.value); render(); }
  else if (t.id === 'rc') { $('#rcn').hidden = t.value !== '__new'; if (!$('#rcn').hidden) $('#rcn').focus(); }
  else if (t.id === 'user') { user = t.value; try { localStorage.setItem(UKEY, user); } catch (x) {} }
  else if (t.id === 'lt') { ui.lt = t.value; render(); }
  else if (t.id === 'lc') { ui.lc = t.value; render(); }
  else if (t.id === 'lh') { ui.lh = t.checked; render(); }
  else if (t.id === 'pf') { ui.pf = t.value; render(); }
  else if (t.id === 'seedfile') {
    const f = t.files[0]; if (!f) return;
    f.text().then(x => { const d = JSON.parse(x); if (!d.products || !d.channels || !d.tx) throw 0; return d; })
      .then(d => { S = d; viewState(); Cloud.sha = null; Cloud.base = null; Cloud.missing = false; Cloud.loaded = true; Cloud.dirty = true; Cloud.rev++; render(); return cloudPush(); })
      .then(() => { if (!Cloud.err) { toast('初始数据已上传'); location.hash = '#stock'; } })
      .catch(() => { $('#seedmsg').textContent = '这个文件不是 ERP 的数据文件'; });
  }
  else if (t.id === 'file') {
    const f = t.files[0]; if (!f) return;
    f.text().then(x => { const d = JSON.parse(x); if (!d.products || !d.channels || !d.tx) throw 0; S = d; save(); render(); }).catch(() => { $('#saved').textContent = '导入失败：不是备份文件'; });
  }
  else if (t.dataset.pid) {
    const p = P(t.dataset.pid), k = t.dataset.f;
    if (k === 'active') p.active = t.checked;
    else if (k === 'stockOnly') { p.stockOnly = t.checked; save(); render(); return; }
    else if (k === 'cost' || k === 'price') { const v = t.value === '' ? null : Number(t.value); p[k] = v != null && (isNaN(v) || v < 0) ? null : v; if (p[k] == null) t.value = ''; }
    else p[k] = t.value.trim();
    if (k === 'series') { const sib = S.products.find(x => x.id !== p.id && x.series === p.series); if (sib) { p.cat = sib.cat || ''; const rest = S.products.filter(x => x !== p); let at = -1; rest.forEach((x, i) => { if (x.series === p.series) at = i; }); rest.splice(at + 1, 0, p); S.products = rest; } }   // 换到已有品类：分类跟着走，排到这个品类最后
    if (view === 'stock' && ['name', 'series', 'color', 'cat', 'sku'].includes(k)) { save(); render(); return; }
    save();
  }
  else if (t.dataset.cid) {
    const c = C(t.dataset.cid), k = t.dataset.f;
    if (k === 'rate') { const v = Number(t.value); c.rate = isNaN(v) || t.value === '' ? null : Math.min(100, Math.max(0, v)) / 100; save(); }
    else if (k === 'name') { c.name = t.value.trim() || c.name; t.value = c.name; save(); render(); } else if (k === 'short') { const v = t.value.trim(); if (!v || v === autoShort(c.name)) delete c.short; else c.short = v; save(); render(); } else if (k === 'type') { retypeChannel(c, t.value); render(); }
  }
});
function newPicked(p) { if (ui.npColor) p.color = ui.npColor; if (ui.npImg) Img.set(p.id, ui.npImg); ui.npColor = ''; ui.npImg = ''; save(); }
function doAdd(inp) {   // 加渠道 / 品类 / 产品：回车和「添加」按钮都走这里
  const add = inp.dataset.add, v = inp.value.trim();
  if (!v) { inp.focus(); toast('先写名字'); return; }
  if (add === 'channel') { const c = addChannel(v, inp.dataset.type || ($('#newch') || {}).value); ui.addch = null; render(); if (c) toast(`已加渠道「${c.name}」`); if (view !== 'stock' || !c) return; const w = $('#view .wrap.grid'), th = $(`#view th[data-col="ch:${c.id}"]`); if (th && w) w.scrollLeft = Math.max(0, th.offsetLeft - 320); return; }
  if (add === 'np') {   // 产品页新增：放进选的品类（或新品类）
    const sv = $('#npser').value; let cat, ser;
    if (sv === '__new') { ser = $('#npsern').value.trim(); cat = $('#npcat').value; if (!ser) { $('#npsern').focus(); toast('先写新品类的名字'); return; } } else [cat, ser] = splitSeries(sv);
    const np = addProduct(v, ser, cat); newPicked(np); ui.npser = sv === '__new' ? (cat + '|' + ser) : sv; ui.npnew = np.id; ui.pq = ''; ui.pf = ''; render();
    const row = $('#view tr.newrow'); if (row) { row.scrollIntoView({ block: 'center' }); const k = row.querySelector('input[data-f="sku"]'); if (k) k.focus(); }
    toast(`已加到 ${cat ? cat + ' / ' : ''}${ser}：${np.name}，接着填款号、条码、成本`); return;
  }
  const cat = inp.dataset.cat, p = add === 'series' ? addProduct('新产品', v, cat) : addProduct(v, inp.dataset.series, cat);
  if (add === 'product') newPicked(p);
  ui.open[p.id] = add === 'series'; render(); toast(add === 'series' ? `已加品类「${v}」，下面改第一个颜色的名字` : `已加到 ${p.series}：${p.name}`);
  if (add === 'series') { const i = $(`#view input[data-pid="${p.id}"][data-f="name"]`); if (i) { i.focus(); i.select(); } }
  else { const i = $(`#view input[data-add="product"][data-series="${CSS.escape(p.series)}"]`); if (i) i.focus(); }
}
document.addEventListener('keydown', e => {
  const add = e.target.dataset && e.target.dataset.add;
  if (add && e.key === 'Escape' && (ui.addto || ui.addch)) { ui.addto = null; ui.addch = null; render(); return; }
  if (e.target.dataset && e.target.dataset.short) { if (e.key === 'Enter') { e.preventDefault(); commitShort(e.target); } else if (e.key === 'Escape') { ui.rn = null; render(); } return; }
  if (add && e.key === 'Enter') {
    e.preventDefault(); doAdd(e.target);
    return;
  }
  if (!ui.act) return;
  if (e.target.id === 'cellin' && (e.key === 'Enter' || e.key === 'Tab' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault(); clearTimeout(cellTimer);
    const dir = e.key === 'Tab' ? (e.shiftKey ? 'l' : 'r') : e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? 'u' : 'd';
    const next = neighborCell(e.target, dir); commitInput();
    ui.act = next ? next.dataset.pid + '|' + next.dataset.col : null; render();
    const i = $('#cellin'); if (i) { i.focus(); i.select(); i.closest('td').scrollIntoView({ block: 'nearest', inline: 'nearest' }); cellInfo(i.dataset.pid, i.dataset.col); }
  }
  else if (e.key === 'Escape') { const ci = $('#cellin'); if (ci) ci.dataset.done = '1'; ui.act = null; render(); }
});
function neighborCell(inp, dir) {   // 找相邻的可编辑格子
  const td = inp.closest('td'), tr = td.closest('tr'), col = inp.dataset.col;
  if (dir === 'l' || dir === 'r') { const cs = [...tr.querySelectorAll('td.cell')], i = cs.indexOf(td); return cs[i + (dir === 'r' ? 1 : -1)] || null; }
  const rows = [...document.querySelectorAll('#view .wrap.grid tbody tr')].filter(r => r.querySelector('td.cell')), i = rows.indexOf(tr);
  for (let k = i + (dir === 'd' ? 1 : -1); k >= 0 && k < rows.length; k += dir === 'd' ? 1 : -1) { const c = rows[k].querySelector(`td.cell[data-col="${col}"]`); if (c) return c; }
  return null;
}
function whFormula(pid, r) {   // 本仓 = 进货 + 退回 − 直营/代发/订货卖出 − 赠送 − 寄出 + 调回 ± 调整
  const f = { in: 0, ret: 0, sale: 0, gift: 0, out: 0, back: 0, adj: 0 };
  for (const t of S.tx) { if (t.pid !== pid) continue; const q = t.qty; if (t.type === 'in') f.in += q; else if (t.type === 'ret') f.ret += q; else if (t.type === 'sale') f.sale += q; else if (t.type === 'gift') f.gift += q; else if (t.type === 'c_out') f.out += q; else if (t.type === 'c_back') f.back += q; else if (t.type === 'adj' && !t.ch) f.adj += q; }
  const part = (l, v, sg) => v ? `　${sg} ${l} ${v}` : '';
  return `本仓 <b>${r.wh}</b> = 进货 ${f.in}${part('退回', f.ret, '+')}${part('卖出', f.sale, '−')}${part('赠送', f.gift, '−')}${part('寄出到店', f.out, '−')}${part('从店调回', f.back, '+')}${f.adj ? `　${f.adj > 0 ? '+' : '−'} 调整 ${Math.abs(f.adj)}` : ''}<span class="hint">　（寄售店结算卖出的，在寄出时已经扣过本仓，不再重复扣）</span>`;
}
function cellInfo(pid, col) {   // 最下面一行：这一格的明细和最近几笔记录
  const bar = $('#sbar'), p = P(pid); if (!bar || !p || !col) return;
  const r = compute()[pid], chId = col.startsWith('ch:') || col.startsWith('rt:') ? col.slice(3) : null, c = chId ? C(chId) : null;
  let what = '', nums = '', filt = t => t.pid === pid, tlog = '';
  if (col === 'wh') { what = '本仓'; nums = whFormula(pid, r); filt = t => t.pid === pid && !t.ch; }
  else if (col === 'in') { what = '进货'; nums = `累计进货 <b>${r.in}</b>`; filt = t => t.pid === pid && t.type === 'in'; tlog = 'in'; }
  else if (col === 'sold') { what = '累计卖出'; nums = p.stockOnly ? `灯架自己出库 <b>${r.soSold || 0}</b>　不计入卖出合计（卖灯按灯罩算）` : `各渠道累计卖出 <b>${r.sold}</b>`; }
  else if (col === 'ret') { what = '直营退货'; nums = `累计退货 <b>${r.ret}</b>`; filt = t => t.pid === pid && t.type === 'ret' && !t.ch; tlog = 'ret'; }
  else if (c && col.startsWith('rt:')) { what = c.name + ' 退回'; nums = `累计退回 <b>${r.retc[chId] || 0}</b>　累计发出 ${r.cum[chId] || 0}`; filt = t => t.pid === pid && t.ch === chId; }
  else if (c && c.type === 'consign') { what = c.name + '（寄售）'; nums = `在店 <b>${r.ch[chId] || 0}</b>　累计寄出 ${r.cum[chId] || 0}　已卖 ${r.csold[chId] || 0}`; filt = t => t.pid === pid && t.ch === chId; }
  else if (c) { what = c.name + '（' + CH_TYPES[c.type] + '）'; nums = `累计 <b>${r.cum[chId] || 0}</b>${r.retc[chId] ? '　退回 ' + r.retc[chId] : ''}`; filt = t => t.pid === pid && t.ch === chId; }
  if (p.stockOnly && c) nums += '　灯架：照常扣库存，不计入卖出合计';
  const recent = S.tx.filter(t => filt(t) && !t.hist).slice(-3).reverse().map(t => `${esc(String(t.date).slice(5))} ${esc(TYPES[t.type]?.l || t.type)} ${t.qty > 0 && t.type === 'adj' ? '+' : ''}${t.qty}${t.by ? ' · ' + esc(t.by) : ''}`).join('；');
  bar.innerHTML = `<b class="sp">${esc(pname(p))}</b><span class="sx">×</span><b>${esc(what)}</b><span class="sn">${nums}</span><span class="sr">${recent ? '最近：' + recent : '还没有新记录（只有旧表导入的数）'}</span>`
    + (col !== 'sold' ? `<button class="link" data-act="golog" data-pid="${pid}" data-ch="${chId || ''}" data-t="${tlog}">看流水 →</button>` : '')
    + (c && c.type === 'consign' ? `<button class="link" data-act="gosettle" data-ch="${chId}">看对账 →</button>` : '');
}
let hcol = null;
document.addEventListener('mouseover', e => {   // 十字定位：行变色，表头那一格也跟着亮
  const td = e.target.closest && e.target.closest('#view .wrap.grid td');
  if (!td) return;
  const tr = td.closest('tr'), pc = tr.querySelector('[data-act=cell][data-pid]'), col = td.dataset.col || (td.classList.contains('cumsold') ? 'sold' : null);
  const th = col ? document.querySelector(`#view .wrap.grid th[data-col="${col}"]`) : null;
  if (hcol !== th) { if (hcol) hcol.classList.remove('hc'); if (th) th.classList.add('hc'); hcol = th; }
  if (!ui.act && pc && col) cellInfo(pc.dataset.pid, col);
});
document.addEventListener('mouseover', e => {
  const im = e.target.closest && e.target.closest('img[data-pv]'); let pv = $('#imgpv');
  if (!im) { if (pv) pv.hidden = true; return; }
  if (!pv) { pv = document.createElement('div'); pv.id = 'imgpv'; document.body.appendChild(pv); }
  const p = P(im.dataset.pv), r = im.getBoundingClientRect();
  pv.innerHTML = `<img src="${im.src}" alt=""><span>${p ? esc(p.series.replace(/（[^）]*）/g, '') + ' · ' + p.name) : ''}</span>`; pv.hidden = false;
  const x = r.right + 10 + 172 > innerWidth ? r.left - 182 : r.right + 10, y = Math.min(innerHeight - 200, Math.max(8, r.top - 70));
  pv.style.left = x + 'px'; pv.style.top = y + 'px';
});
document.addEventListener('dragover', e => { const z = e.target.closest && e.target.closest('[data-imgdrop]'); if (z && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); z.classList.add('imgover'); } });
document.addEventListener('dragleave', e => { const z = e.target.closest && e.target.closest('[data-imgdrop]'); if (z) z.classList.remove('imgover'); });
document.addEventListener('drop', e => { const z = e.target.closest && e.target.closest('[data-imgdrop]'); if (!z || !e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault(); z.classList.remove('imgover'); useImg(z.dataset.imgdrop, e.dataTransfer.files[0]); });
function fitGrid() {   // 让所有渠道尽量一屏放下：按屏幕宽度算每一列多宽，放不下再收一点
  const w = $('#view .wrap.grid'); if (!w) return;
  const t = w.querySelector('table'), ths = [...w.querySelectorAll('thead tr:nth-child(2) th:not(.addc)')], nsub = ths.filter(x => x.classList.contains('sub')).length, units = Math.max(1, ths.length - nsub + nsub * 0.72);
  const avail = w.clientWidth - ((w.querySelector('thead th.c1') || {}).offsetWidth || 128) - 48 - 44 - 44 - 2 - [...w.querySelectorAll('thead th.addc')].reduce((a, x) => a + x.offsetWidth, 0);
  const ed = w.classList.contains('editing'); t.style.zoom = ''; w.classList.remove('tight');
  let cw = Math.max(ed ? 58 : 40, Math.min(78, Math.floor(avail / units)));   // 整理时名字要看全，宁可横向滚动
  const set = () => { w.style.setProperty('--cw', cw + 'px'); w.style.setProperty('--cs', Math.round(cw * 0.72) + 'px'); };
  const shrink = min => { for (let i = 0; i < 5; i++) { const over = t.scrollWidth - w.clientWidth; if (over <= 0 || cw <= min) break; cw = Math.max(min, cw - Math.ceil(over / units)); set(); } };
  set(); if (!ed) shrink(40);
  if (!ed && t.scrollWidth > w.clientWidth) {   // 渠道多、寄售格里还有「卖 N」：字距收紧，列再窄一点
    w.classList.add('tight'); cw = Math.min(cw, 40); set(); shrink(32);
    if (t.scrollWidth > w.clientWidth) t.style.zoom = String(Math.max(0.72, Math.floor((w.clientWidth - 2) / t.scrollWidth * 1000) / 1000));   // 还放不下：整张表等比缩小
  }
  for (const sp of w.querySelectorAll('thead th.r2>span.cn')) { sp.parentElement.classList.remove('tight'); if (sp.scrollWidth > sp.clientWidth) sp.parentElement.classList.add('tight'); }
  const top = w.getBoundingClientRect().top, sb = $('#sbar');
  w.style.maxHeight = Math.max(240, innerHeight - top - (sb ? sb.offsetHeight : 0) - 10) + 'px';
}
window.addEventListener('resize', () => { if (view === 'stock') fitGrid(); });
document.addEventListener('mousedown', e => {   // 拖「产品」表头的右边线调整宽度
  const h = e.target.closest && e.target.closest('.c1rz'); if (!h) return;
  e.preventDefault(); e.stopPropagation();
  const w = h.closest('.wrap.grid'), x0 = e.clientX, w0 = C1W;
  document.body.classList.add('rz');
  const mv = ev => { C1W = Math.min(360, Math.max(90, Math.round(w0 + ev.clientX - x0))); w.style.setProperty('--c1w', C1W + 'px'); };
  const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); document.body.classList.remove('rz'); try { localStorage.setItem('forphor-erp-c1w', C1W); } catch (er) {} fitGrid(); };
  document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
});
document.addEventListener('dblclick', e => { if (!e.target.closest || !e.target.closest('.c1rz')) return; C1W = 128; try { localStorage.setItem('forphor-erp-c1w', C1W); } catch (er) {} render(); });
document.addEventListener('focusout', e => { if (e.target.id === 'cellin' && !e.target.dataset.done && document.contains(e.target) && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.stp'))) { if (commitInput()) setTimeout(() => render(), 200); } });
document.addEventListener('focusout', e => { if (e.target.dataset && e.target.dataset.short && ui.rn) commitShort(e.target); });
function genCode() { const a = $('#gser'), n = $('#gnum'); if (!a) return ''; const num = parseInt(n.value, 10); return a.value && $('#gcat').value && $('#gcol').value && num >= 1 && num <= 99 ? 'FF' + a.value + $('#gcat').value + $('#gcol').value + String(num).padStart(2, '0') : ''; }
function genPreview() {
  if (!$('#gser')) return;
  const ser = $('#gser').value, cat = $('#gcat').value, col = $('#gcol').value, n = $('#gnum');
  if (ser && cat && col && !n.value) {   // 序号：同系列同品类里，同名设计沿用已有序号，否则取下一个没用过的
    const used = S.products.map(p => skuParts(p.sku)).filter(k => k && k.ser === ser && k.cat === cat).map(k => Number(k.num));
    n.value = used.length ? Math.max(...used) + 1 : 1;
  }
  const code = genCode(), hex = (SKU_COL.find(x => x[0] === col) || [])[2] || '';
  $('#gout').textContent = code || 'FF' + (ser || '··') + (cat || '··') + (col || '··') + '··';
  $('#gsw').style.cssText = hex ? `background:${hex}` : 'display:none';
  const dup = code && S.products.filter(p => p.sku === code && p.id !== $('.gen').dataset.pid).map(p => pname(p));
  $('#ghint').textContent = dup && dup.length ? '已经有产品用了这个款号：' + dup.slice(0, 3).join('、') : '这一行的底色会跟着颜色码变';
}
/* 拖动排序（渠道） */
let drag = null;
const clearDrop = () => document.querySelectorAll('.dropa,.dropb,.dropin').forEach(x => x.classList.remove('dropa', 'dropb', 'dropin'));
const isG = x => String(x).startsWith('g:');
const dkind = x => /^[gspk]:/.test(String(x)) ? String(x)[0] : 'c';
function moveSeries(a, b, after) {   // 把整个品类挪到另一个品类的前面 / 后面；拖到别的分类时，分类跟着目标走
  const mine = S.products.filter(p => p.series === a), rest = S.products.filter(p => p.series !== a), tb = rest.find(p => p.series === b);
  if (!mine.length || !tb) return;
  if ((mine[0].cat || '') !== (tb.cat || '')) { for (const p of mine) p.cat = tb.cat || ''; toast(`「${a}」已移到 ${tb.cat || '未分类'}`); }
  const i = after ? rest.map(p => p.series).lastIndexOf(b) + 1 : rest.findIndex(p => p.series === b);
  rest.splice(i, 0, ...mine); S.products = rest; save();
}
function moveProduct(a, b, after) {   // 拖到别的品类时，品类和分类跟着目标走
  const x = P(a), y = P(b), rest = S.products.filter(p => p.id !== a), i = rest.findIndex(p => p.id === b);
  if (!x || !y || i < 0) return; const moved = x.series !== y.series || (x.cat || '') !== (y.cat || '');
  x.series = y.series; x.cat = y.cat || ''; rest.splice(i + (after ? 1 : 0), 0, x); S.products = rest; save();
  if (moved) toast(`「${x.name}」已移到 ${y.cat ? y.cat + ' / ' : ''}${y.series}`);
}
function moveCat(a, b, after) {   // 调整分类顺序
  const v = viewState(); for (const c of new Set(S.products.map(p => p.cat || ''))) if (!v.catOrder.includes(c)) v.catOrder.push(c);
  const o = v.catOrder.filter(c => c !== a), i = o.indexOf(b); if (i < 0) return; o.splice(i + (after ? 1 : 0), 0, a); v.catOrder = o; save();
}
function moveSeriesToCat(a, cat) {   // 品类拖到某个分类那一行：放到这个分类最后
  const mine = S.products.filter(p => p.series === a); if (!mine.length) return;
  const last = S.products.filter(p => (p.cat || '') === cat && p.series !== a).pop();
  for (const p of mine) p.cat = cat;
  if (last) { const rest = S.products.filter(p => p.series !== a); rest.splice(rest.indexOf(last) + 1, 0, ...mine); S.products = rest; }
  save(); toast(`「${a}」已移到 ${cat || '未分类'}`);
}
function moveProductToSeries(a, series) { const sib = S.products.filter(p => p.series === series && p.id !== a); if (sib.length) moveProduct(a, sib[sib.length - 1].id, true); }
const dropInfo = e => {
  const t = e.target.closest && e.target.closest('[data-drop]');
  if (!t || !drag || t.dataset.drop === drag) return null;
  const dk = dkind(drag), tk = dkind(t.dataset.drop);
  if (dk === 'p' && tk === 's') return (P(drag.slice(2)) || {}).series === t.dataset.drop.slice(2) ? null : { t, after: true, into: true };
  if (dk === 's' && tk === 'k') { const p0 = S.products.find(p => p.series === drag.slice(2)); return p0 && (p0.cat || '') === t.dataset.drop.slice(2) ? null : { t, after: true, into: true }; }
  if (dk !== tk) return null;
  if (dkind(drag) === 'c' && (!C(drag) || C(t.dataset.drop).type !== C(drag).type)) return null;
  const r = t.getBoundingClientRect(), after = t.dataset.dir === 'v' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
  return { t, after };
};
document.addEventListener('dragstart', e => { const t = e.target.closest && e.target.closest('[data-drag]'); if (!t) return; drag = t.dataset.drag; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag); });
document.addEventListener('dragover', e => { const d = dropInfo(e); clearDrop(); if (!d) return; e.preventDefault(); d.t.classList.add(d.into ? 'dropin' : d.after ? 'dropb' : 'dropa'); });
document.addEventListener('drop', e => { const d = dropInfo(e); if (!d) return; e.preventDefault(); const k = dkind(drag), to = d.t.dataset.drop; if (k === 'p' && d.into) moveProductToSeries(drag.slice(2), to.slice(2)); else if (k === 's' && d.into) moveSeriesToCat(drag.slice(2), to.slice(2)); else if (k === 'k') moveCat(drag.slice(2), to.slice(2), d.after); else if (k === 's') moveSeries(drag.slice(2), to.slice(2), d.after); else if (k === 'p') moveProduct(drag.slice(2), to.slice(2), d.after); else if (isG(drag)) moveGroup(drag.slice(2), d.t.dataset.drop.slice(2), d.after); else moveChannel(drag, d.t.dataset.drop, d.after); drag = null; render(); });
document.addEventListener('dragend', () => { drag = null; clearDrop(); });
window.addEventListener('hashchange', route);
$('#user').innerHTML = USERS.map(u => `<option ${u === user ? 'selected' : ''}>${u}</option>`).join('');
if (CLOUD) {
  try { const c = JSON.parse(localStorage.getItem(CACHE)); if (c && c.repo === Cloud.cfg.owner + '/' + Cloud.cfg.repo && c.sha) { Cloud.sha = c.sha; Cloud.base = c.base; Cloud.dirty = !!c.dirty; Cloud.loaded = true; } else if (c) S = EMPTY(); } catch (e) {}
  document.title = 'FORPHOR 库存';
  syncStatus();
  if (!Cloud.ready() && !location.hash) location.hash = '#settings';
  setInterval(() => { if (document.visibilityState === 'visible') cloudPull(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') cloudPull(); });
  window.addEventListener('focus', () => cloudPull());
  document.addEventListener('focusout', () => setTimeout(() => { if (Cloud.pending && !editing()) { Cloud.pending = false; render(true); } }, 300));
  window.addEventListener('beforeunload', e => { if (Cloud.dirty || Cloud.busy) { e.preventDefault(); e.returnValue = ''; } });
} else $('#saved').textContent = '数据存在本机浏览器';
if ((S.version || 0) < 6) { for (const id of ['wallpaper', 'editor']) { const w = C(id); if (w && w.type === 'consign') retypeChannel(w, 'drop'); } S.version = 6; save(); }
viewState();
/* 补录的记录：data/patch-*.js 里的内容，每份只应用一次 */
(function applyPatches() {
  S.patches = S.patches || []; S.settles = S.settles || [];
  for (const pt of (window.FORPHOR_PATCHES || [])) {
    if (S.patches.includes(pt.id)) continue;
    const BY = 'Claude 补录';
    for (const [id, ty] of Object.entries(pt.retype || {})) if (C(id)) retypeChannel(C(id), ty);
    for (const [id, r] of Object.entries(pt.rates || {})) if (C(id)) C(id).rate = r;
    for (const [pid, v] of Object.entries(pt.retail || {})) if (P(pid) && P(pid).price == null) P(pid).price = v;
    for (const [ch, o] of Object.entries(pt.cprice || {})) { S.cprice = S.cprice || {}; S.cprice[ch] = Object.assign({}, o, S.cprice[ch] || {}); }
    S.alias = Object.assign({}, pt.alias || {}, S.alias || {});
    for (const [ch, o] of Object.entries(pt.crate || {})) { S.crate = S.crate || {}; S.crate[ch] = Object.assign({}, o, S.crate[ch] || {}); }
    if (pt.viewOrder) viewState().order = pt.viewOrder.slice();
    for (const mm of pt.memos || []) for (const x of S.settles) if (x.ch === mm.ch && x.month === mm.month && !x.kind) x.memo = mm.memo;
    for (const d of pt.txdel || []) { const i = S.tx.findIndex(t => t.pid === d.pid && t.type === d.type && (t.ch || null) === (d.ch || null) && t.qty === d.qty); if (i >= 0) S.tx.splice(i, 1); }
    for (const a of pt.txadd || []) if (P(a.pid)) S.tx.push(Object.assign({ id: uid(), by: BY }, a));
    for (const f of pt.linepid || []) for (const x of S.settles) if (x.ch === f.ch) for (const l of x.lines) if (!l.pid && l.name === f.name && P(f.pid)) l.pid = f.pid;
    for (const np of pt.addProducts || []) if (!P(np.id)) S.products.push(Object.assign({ en: '', cost: null, note: '', active: true }, np));
    const stSum = x => { const q = {}; for (const l of x.lines) { const k = l.pid || l.name; q[k] = (q[k] || 0) + (l.qty || 0); } return [Object.keys(q).filter(k => q[k]).sort().map(k => k + ':' + q[k]).join(','), 0]; };   // 只比每款的数量
    const official = pt.enforce ? (window.FORPHOR_PATCHES || []).flatMap(q => q.settles || []) : [];
    for (const st of official) {   // 以账单为准：同一家店同一个月，如果已有的登记和账单对不上，换成账单的
      const ex = S.settles.find(x => x.ch === st.ch && x.month === st.month && !x.kind); if (!ex) continue;
      const a = stSum(ex), b = stSum({ lines: st.lines.filter(l => P(l.pid) || l.name) });
      if (a[0] === b[0] && a[1] === b[1]) continue;
      S.tx = S.tx.filter(t => t.sid !== ex.id); S.settles = S.settles.filter(x => x !== ex);
    }
    const run = (q, only, extra) => {
    for (const st of (q.settles || []).concat(extra || [])) {
      if (only && !only.has(st.ch)) continue;
      if (!C(st.ch) || S.settles.some(x => x.ch === st.ch && x.month === st.month && !x.kind)) continue;
      const sid = uid(), lines = st.lines.filter(l => P(l.pid) || l.name), backs = (st.backs || []).filter(l => P(l.pid));
      const rec = { id: sid, ch: st.ch, month: st.month, date: st.date, by: st.by, src: st.src, lines };
      if (st.memo) rec.memo = st.memo; if (backs.length) rec.backs = backs;
      S.settles.push(rec);
      for (const l of lines) if (l.pid && l.qty) S.tx.push({ id: uid(), date: st.txdate, pid: l.pid, type: 'c_sold', ch: st.ch, qty: l.qty, by: st.by, note: st.month + ' 结算（补录）', sid });
      for (const l of backs) S.tx.push({ id: uid(), date: st.txdate, pid: l.pid, type: 'adj', ch: st.ch, qty: -l.qty, by: st.by, note: st.month + ' ' + (l.note || '品牌召回'), sid });
    }
    for (const b of q.back || []) { if (only && !only.has(b.ch)) continue; const r = compute()[b.pid], cur = r ? (r.ch[b.ch] || 0) : 0; if (cur > 0) S.tx.push({ id: uid(), date: b.date, pid: b.pid, type: 'c_back', ch: b.ch, qty: cur, by: BY, note: b.note }); }
    for (const [ch, t] of Object.entries(q.targets || {})) {
      if (!C(ch) || (only && !only.has(ch))) continue;
      const m = compute(), sid = uid(), lines = [];
      for (const [pid, to] of Object.entries(t.stock)) { if (!m[pid]) continue; const from = m[pid].ch[ch] || 0; if (from !== to) { S.tx.push({ id: uid(), date: today(), pid, type: 'adj', ch, qty: to - from, by: BY, note: '按账单校准在店数量', sid }); lines.push({ pid, from, to }); } }
      if (lines.length) S.settles.push({ id: sid, ch, kind: 'calib', month: t.asof, date: today(), by: BY, src: t.src, lines });
    }
    };
    if (pt.rebuild) {   // 以「在线表 + 账单」为准，把这几家寄售店从头重算一遍：清掉浏览器里所有旧的登记 / 校准，再按顺序重放
      const RB = new Set(pt.rebuild.filter(C)), seed = (window.FORPHOR_SEED || {}).tx || [];
      S.tx = S.tx.filter(t => !RB.has(t.ch)); S.settles = S.settles.filter(x => !RB.has(x.ch));
      for (const t of seed) if (RB.has(t.ch) && P(t.pid)) S.tx.push(Object.assign({}, t, { id: uid() }));
      for (const q of window.FORPHOR_PATCHES) {
        if (q === pt) break;
        for (const d of q.txdel || []) if (RB.has(d.ch)) { const i = S.tx.findIndex(t => t.pid === d.pid && t.type === d.type && t.ch === d.ch && t.qty === d.qty); if (i >= 0) S.tx.splice(i, 1); }
        for (const a of q.txadd || []) if (RB.has(a.ch) && P(a.pid)) S.tx.push(Object.assign({ id: uid(), by: BY }, a));
        run(q, RB);
        for (const ch of q.fillPrices || []) for (const x of S.settles) if (x.ch === ch && !x.kind && C(ch)) for (const l of x.lines) { const p = P(l.pid); if (l.price == null && p && p.price != null) { l.price = Math.round(p.price * rateOf(C(ch)) * 100) / 100; } }
    for (const mm of q.memos || []) for (const x of S.settles) if (x.ch === mm.ch && x.month === mm.month && !x.kind) { x.memo = mm.memo; if (mm.src) x.src = mm.src; }
        for (const ch of q.zeroNeg || []) { if (!RB.has(ch)) continue; const m = compute(); for (const p of S.products) { const v = m[p.id].ch[ch] || 0; if (v < 0) S.tx.push({ id: uid(), date: today(), pid: p.id, type: 'adj', ch, qty: -v, by: BY, note: '以账单卖出为准，补齐没登记的发货' }); } }
      }
    }
    run(pt, null, official);
    for (const bl of pt.bills || []) {   // 代发店的对账单：只留记录（卖出数量、金额），不改库存
      if (!C(bl.ch) || S.settles.some(x => x.ch === bl.ch && x.kind === 'bill' && x.month === bl.month)) continue;
      S.settles.push({ id: uid(), ch: bl.ch, kind: 'bill', month: bl.month, period: bl.period, date: bl.date, by: bl.by || BY, src: bl.src, lines: bl.lines, total: bl.total, settle: bl.settle, memo: bl.memo });
    }
    for (const od of pt.orders || []) {   // 代发店：发出 / 退回按订单明细对齐；本仓是你们原来记的结存，保持不变
      if (!C(od.ch) || S.settles.some(x => x.ch === od.ch && x.kind === 'orders')) continue;
      const m = compute(), sid = uid(), lines = [], date = today();
      for (const l of od.lines) {
        if (!m[l.pid]) continue;
        const dOut = l.out - (m[l.pid].cum[od.ch] || 0), dBack = l.back - (m[l.pid].retc[od.ch] || 0);
        if (dOut) S.tx.push({ id: uid(), date, pid: l.pid, type: 'sale', ch: od.ch, qty: dOut, by: BY, note: '按订单明细对齐', sid });
        if (dBack) S.tx.push({ id: uid(), date, pid: l.pid, type: 'ret', ch: od.ch, qty: dBack, by: BY, note: '按订单明细对齐', sid });
        if (od.keepWh && dOut - dBack) S.tx.push({ id: uid(), date, pid: l.pid, type: 'adj', ch: null, qty: dOut - dBack, by: BY, note: '按订单明细对齐时保持本仓原数', sid });
        lines.push({ pid: l.pid, out: l.out, back: l.back, dOut, dBack });
      }
      S.settles.push({ id: sid, ch: od.ch, kind: 'orders', month: od.month, date, by: BY, lines, src: od.src, keepWh: !!od.keepWh });
    }
    for (const ch of pt.fillPrices || []) for (const x of S.settles) if (x.ch === ch && !x.kind && C(ch)) for (const l of x.lines) { const p = P(l.pid); if (l.price == null && p && p.price != null) { l.price = Math.round(p.price * rateOf(C(ch)) * 100) / 100; x.priceNote = '单价按零售价 × 结算比例推算'; } }
    for (const mm of pt.memos || []) for (const x of S.settles) if (x.ch === mm.ch && x.month === mm.month && !x.kind) { x.memo = mm.memo; if (mm.src) x.src = mm.src; }
    if (pt.cats) for (const p of S.products) if (pt.cats[p.cat]) p.cat = pt.cats[p.cat];
    for (const [kw, c] of Object.entries(pt.catByName || {})) for (const p of S.products) if (p.name.includes(kw)) p.cat = c;
    if (pt.freezeColors) for (const p of S.products) { const g = guessColor(p.name), c = codeColor(p.sku); if (!p.color && g && c && g !== c) p.color = g; }   // 已有产品保持原来的底色
    { const q = pt, only = null; for (const ch of q.zeroNeg || []) { if (only && !only.has(ch)) continue; const m = compute(); for (const p of S.products) { const v = m[p.id].ch[ch] || 0; if (v < 0) S.tx.push({ id: uid(), date: today(), pid: p.id, type: 'adj', ch, qty: -v, by: BY, note: '以账单卖出为准，补齐没登记的发货' }); } } }
    if (pt.undoAutoAdj) {   // 寄售店的在店数量只按「发出 − 结算卖出 − 退回」算；Claude 自动加的校准、补齐、召回扣减全部撤掉
      const cons = new Set(S.channels.filter(c => c.type === 'consign').map(c => c.id));
      S.tx = S.tx.filter(t => !(t.type === 'adj' && cons.has(t.ch) && t.by === BY));
      S.settles = S.settles.filter(x => !(x.kind === 'calib' && cons.has(x.ch) && x.by === BY));
    }
    S.patches.push(pt.id); save();
  }
})();
route();
if (CLOUD) cloudPull(true);
window.__erp = { compute, state: () => S, save, render, merge3, cloud: () => Cloud, cloudPull, cloudPush, shipHTML };
})();
