/* Kodet .kod runtime shim for Space (browser/WebView).
 * Implements a practical subset of @kodet/core and @kodet/content:
 * module loader, app/page/block builders, content detail, reader, video player,
 * dialog/loading/UI handles, storage/http/files/toast/env/capabilities. */
(function () {
'use strict';

/* ======================= icons & tiny helpers ======================= */
var ICON_BACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6.5L9 12l5.5 5.5"/></svg>';
var ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M7 7l10 10M17 7L7 17"/></svg>';
var ICON_CHEV = '<svg class="b-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 6l6 6-6 6"/></svg>';
var ICON_PLAY = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>';

function $(sel, root) { return (root || document).querySelector(sel); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function uid() { uidSeq++; return 'k' + uidSeq; }
var uidSeq = 0;
function cloneJSON(v, depth) {
  depth = depth || 0;
  if (depth > 30) return null;
  if (v === null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'function' || typeof v === 'undefined' || typeof v === 'symbol') return undefined;
  if (Array.isArray(v)) {
    var a = [];
    for (var i = 0; i < v.length; i++) { var x = cloneJSON(v[i], depth + 1); if (x !== undefined) a.push(x); }
    return a;
  }
  if (typeof v === 'object') {
    var o = {};
    var keys = Object.keys(v);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      if (key.indexOf('__') === 0) continue;
      var val = cloneJSON(v[key], depth + 1);
      if (val !== undefined) o[key] = val;
    }
    return o;
  }
  return undefined;
}
function deepFreeze(o) {
  if (!o || typeof o !== 'object') return o;
  try { Object.freeze(o); } catch (e) { return o; }
  Object.keys(o).forEach(function (k) { deepFreeze(o[k]); });
  return o;
}
function arr(v) { return Array.isArray(v) ? v : []; }
function fmtBytes(n) {
  if (n == null) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}
function mimeOf(path) {
  var ext = String(path || '').split('.').pop().toLowerCase();
  var map = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp',
    ico: 'image/x-icon', mp4: 'video/mp4', webm: 'video/webm', m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', json: 'application/json', txt: 'text/plain', md: 'text/markdown',
    js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', htm: 'text/html', woff2: 'font/woff2', ttf: 'font/ttf'
  };
  return map[ext] || 'application/octet-stream';
}
function openUrl(url) {
  if (!url) return;
  try {
    if (window.SpaceNative && typeof window.SpaceNative.openExternal === 'function') { window.SpaceNative.openExternal(String(url)); return; }
  } catch (e) {}
  try { window.open(String(url), '_blank'); } catch (e) { try { location.href = String(url); } catch (e2) {} }
}

/* ======================= runtime state ======================= */
var RT = {
  appId: null, record: null, manifest: null, files: {}, filePathMap: {},
  fileUrlCache: {}, stack: [], dialog: null, waiters: {}, pendingBack: null,
  loadingCount: 0, booted: false, appName: 'Space', toastTimer: null, hlsPromise: null
};
var appState = null; // content SDK state

function currentItem() { return RT.stack.length ? RT.stack[RT.stack.length - 1] : null; }
function showToast(msg, long) {
  var t = $('#rtToast');
  if (!t) return;
  t.textContent = String(msg == null ? '' : msg);
  t.classList.add('show');
  if (RT.toastTimer) clearTimeout(RT.toastTimer);
  RT.toastTimer = setTimeout(function () { t.classList.remove('show'); }, long ? 3400 : 2000);
}
function reportError(err, phase) {
  try { console.error('[KodetRuntime]', phase || '', (err && (err.stack || err.message)) || err); } catch (e) {}
  try {
    var h = appState && appState.hooks && appState.hooks.error;
    if (typeof h === 'function') {
      var p = h({ error: describeError(err), taskId: 'rt', phase: phase || 'runtime', late: false });
      if (p && p.catch) p.catch(function () {});
    }
  } catch (e) {}
}
function kodetError(code, message) {
  var e = new Error(message || code);
  e.name = 'KodetError'; e.code = code;
  return e;
}
function describeError(err) {
  if (err && err.__report) return err.__report;
  var rep = {
    code: (err && err.code) || 'INTERNAL', category: (err && err.category) || 'internal',
    name: (err && err.name) || 'Error', message: (err && err.message) ? String(err.message) : String(err)
  };
  if (err && err.stack) rep.stack = String(err.stack).slice(0, 4000);
  try { Object.freeze(rep); } catch (e) {}
  return rep;
}
function errText(err) {
  if (!err) return '未知错误';
  var m = err.message ? String(err.message) : String(err);
  if (err.code && m.indexOf(err.code) === -1) m = '[' + err.code + '] ' + m;
  return m;
}

/* ======================= package files ======================= */
function normPath(ref) {
  if (ref == null) return '';
  ref = String(ref);
  if (ref.indexOf('@') === 0) return ref.slice(1);
  return ref;
}
function fileBytes(path) { return RT.files[normPath(path)]; }
function fileText(path) {
  var b = fileBytes(path);
  if (!b) return null;
  try { return new TextDecoder('utf-8').decode(b); } catch (e) { return null; }
}
function assetUrl(ref) {
  if (!ref) return null;
  ref = String(ref);
  if (/^(https?:|data:|blob:)/i.test(ref)) return ref;
  var p = normPath(ref);
  var b = RT.files[p];
  if (!b) return null;
  if (!RT.fileUrlCache[p]) {
    try { RT.fileUrlCache[p] = URL.createObjectURL(new Blob([b], { type: mimeOf(p) })); } catch (e) { return null; }
  }
  return RT.fileUrlCache[p];
}

/* ======================= localStorage helpers ======================= */
function storagePrefix(ns) { return 'kodet:' + (RT.appId || 'app') + ':s:' + (ns || '') + ':'; }
function cachePrefix(ns) { return 'kodet:' + (RT.appId || 'app') + ':c:' + (ns || '') + ':'; }
function lsGet(prefix, key) {
  try {
    var raw = localStorage.getItem(prefix + key);
    if (raw == null) return undefined;
    var o = JSON.parse(raw);
    if (o && typeof o === 'object' && o.__e && Date.now() > o.__e) { localStorage.removeItem(prefix + key); return undefined; }
    return o ? o.__v : undefined;
  } catch (e) { return undefined; }
}
function lsSet(prefix, key, value, ttlMs) {
  var o = { __v: value === undefined ? null : value };
  if (ttlMs) o.__e = Date.now() + ttlMs;
  try { localStorage.setItem(prefix + key, JSON.stringify(o)); } catch (e) { throw kodetError('RESOURCE_LIMIT', '本地存储空间不足'); }
}
function lsRemove(prefix, key) { try { localStorage.removeItem(prefix + key); } catch (e) {} }
function lsKeys(prefix) {
  var out = [];
  try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(prefix) === 0) out.push(k.slice(prefix.length)); } } catch (e) {}
  return out;
}

/* ======================= markdown ======================= */
function inlineMd(s) {
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (m, alt, url) {
    return '<img class="md-img" src="' + url + '" alt="' + alt + '" loading="lazy">';
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (m, text, url) {
    return '<a class="md-a" href="' + url + '">' + text + '</a>';
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  return s;
}
function renderMarkdown(src) {
  src = String(src == null ? '' : src).replace(/\r\n/g, '\n');
  var out = [], lines = src.split('\n'), i = 0, para = [];
  function flush() {
    if (para.length) { out.push('<p>' + inlineMd(para.join('\n')).replace(/\n/g, '<br>') + '</p>'); para = []; }
  }
  while (i < lines.length) {
    var line = lines[i];
    if (/^\s*```/.test(line)) {
      flush(); i++;
      var code = [];
      while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
      i++;
      out.push('<pre class="md-pre"><code>' + esc(code.join('\n')) + '</code></pre>');
      continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    var hm = line.match(/^(#{1,4})\s+(.*)$/);
    if (hm) { flush(); out.push('<div class="md-h md-h' + hm[1].length + '">' + inlineMd(hm[2]) + '</div>'); i++; continue; }
    if (/^\s*>\s?/.test(line)) {
      flush(); var quote = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { quote.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      out.push('<div class="md-q">' + inlineMd(quote.join('\n')).replace(/\n/g, '<br>') + '</div>');
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      flush(); var lis = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) { lis.push('<li>' + inlineMd(lines[i].replace(/^\s*[-*+]\s+/, '')) + '</li>'); i++; }
      out.push('<ul class="md-list">' + lis.join('') + '</ul>');
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      flush(); var ols = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) { ols.push('<li>' + inlineMd(lines[i].replace(/^\s*\d+[.)]\s+/, '')) + '</li>'); i++; }
      out.push('<ol class="md-list">' + ols.join('') + '</ol>');
      continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { flush(); out.push('<hr class="md-hr">'); i++; continue; }
    para.push(line); i++;
  }
  flush();
  var html = '<div class="md">' + out.join('') + '</div>';
  return html.replace(/(src|href)="(@(?:res|src)\/[^"]+)"/g, function (m, attr, ref) {
    var u = assetUrl(ref);
    return u ? (attr + '="' + u + '"') : m;
  });
}

/* ======================= module loader ======================= */
var modCache = {}, modVisiting = [];

function rewriteSdkImports(src) {
  src = src.replace(/\bimport\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s*['"]@kodet\/(core|content)['"]\s*;?/g, function (m, ns, which) {
    return 'const ' + ns + ' = globalThis.__KODET_SDK__["@kodet/' + which + '"];';
  });
  src = src.replace(/\bimport\s*\{([^}]*)\}\s*from\s*['"]@kodet\/(core|content)['"]\s*;?/g, function (m, names, which) {
    var parts = names.split(',').map(function (s) { return s.trim(); }).filter(Boolean).map(function (s) {
      var mm = s.split(/\s+as\s+/);
      if (mm.length === 2) return mm[0].trim() + ': ' + mm[1].trim();
      return s;
    });
    return 'const { ' + parts.join(', ') + ' } = globalThis.__KODET_SDK__["@kodet/' + which + '"];';
  });
  src = src.replace(/\bimport\s+([A-Za-z_$][\w$]*)\s+from\s*['"]@kodet\/(core|content)['"]\s*;?/g, function (m, name, which) {
    return 'const ' + name + ' = globalThis.__KODET_SDK__["@kodet/' + which + '"]["default"];';
  });
  src = src.replace(/\bimport\s*['"]@kodet\/(core|content)['"]\s*;?/g, '');
  return src;
}
function resolveRel(spec, referrer) {
  var base = String(referrer).split('/');
  base.pop();
  var parts = String(spec).split('/');
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i];
    if (!p || p === '.') continue;
    if (p === '..') { if (base.length) base.pop(); continue; }
    base.push(p);
  }
  return base.join('/');
}
function isRelativeSpec(sp) { return sp.charAt(0) === '.'; }

function loadPackageModule(path) {
  if (modVisiting.indexOf(path) !== -1) return Promise.reject(new Error('暂不支持循环依赖的模块：' + path));
  if (modCache[path]) return modCache[path];
  var p = (async function () {
    var raw = fileText(path);
    if (raw == null) throw new Error('找不到模块文件：' + path);
    var text = rewriteSdkImports(raw);
    // collect static + literal dynamic imports
    var specs = [], m, re = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(['"])([^'"\n]+)\2/g;
    while ((m = re.exec(text))) {
      var sp = m[3];
      if ((isRelativeSpec(sp) || /^https?:\/\//.test(sp)) && specs.indexOf(sp) === -1) specs.push(sp);
    }
    modVisiting.push(path);
    var map = {};
    try {
      for (var i = 0; i < specs.length; i++) {
        var sp2 = specs[i];
        if (/^https?:\/\//.test(sp2)) { map[sp2] = sp2; continue; }
        map[sp2] = await loadPackageModule(resolveRel(sp2, path));
      }
    } finally {
      var idx = modVisiting.indexOf(path);
      if (idx !== -1) modVisiting.splice(idx, 1);
    }
    var out = text.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(['"])([^'"\n]+)\2/g, function (mm, pre, q, sp) {
      return map[sp] ? (pre + JSON.stringify(map[sp])) : mm;
    });
    if (out.indexOf('__KODET_SDK_REF__') === -1) {
      // make sure module scope can access SDK globals (already via globalThis.__KODET_SDK__)
    }
    var url = URL.createObjectURL(new Blob([out + '\n//# sourceURL=kod:///' + path], { type: 'text/javascript' }));
    return url;
  })();
  modCache[path] = p;
  p.catch(function () { delete modCache[path]; });
  return p;
}

/* ======================= builder basics ======================= */
function normalizeBlocks(input) {
  if (!input) return [];
  if (typeof input === 'function') { var b = new Blocks(); input(b); return b.blocks; }
  if (input instanceof Blocks) return input.blocks;
  if (Array.isArray(input)) return input;
  if (typeof input === 'object' && Array.isArray(input.blocks)) return input.blocks;
  return [];
}
function Blocks() { this.blocks = []; }
Blocks.create = function () { return new Blocks(); };

function makeCollection(block) {
  var col = {
    item: function (cfg) {
      var it = Object.assign({}, cfg || {});
      if (!Array.isArray(it.tags)) it.tags = [];
      block.items.push(it);
      var ib = {
        tag: function (name, opts) { it.tags.push(Object.assign({ name: name }, opts || {})); return ib; },
        author: function (opts) { it.author = Object.assign({}, opts || {}); return ib; },
        item: it
      };
      return ib;
    },
    header: function (cfg) { block.header = Object.assign({}, cfg || {}); return col; },
    _block: block
  };
  Object.defineProperty(col, 'items', { get: function () { return block.items; } });
  return col;
}
Blocks.prototype._push = function (b) { this.blocks.push(b); return b; };
Blocks.prototype.text = function (md, second) {
  var b = { type: 'text', text: md == null ? '' : String(md) };
  if (second && typeof second === 'object' && typeof second.run !== 'function') {
    if (second.id) b.id = second.id;
    if (second.onClick) b.onClick = second.onClick;
  } else if (second) b.onClick = second;
  this.blocks.push(b); return this;
};
Blocks.prototype.divider = function (size, opts) {
  var b = { type: 'divider', size: typeof size === 'number' ? size : 0 };
  if (opts && opts.id) b.id = opts.id;
  this.blocks.push(b); return this;
};
Blocks.prototype._collection = function (kind, cfg) {
  cfg = cfg || {};
  var block = {
    type: kind, id: cfg.id, style: cfg.style, ratio: cfg.ratio, orientation: cfg.orientation,
    columns: cfg.columns, adaptiveColumns: cfg.adaptiveColumns, layout: cfg.layout, items: [], header: null
  };
  if (Array.isArray(cfg.items)) block.items = cfg.items.slice();
  this.blocks.push(block);
  return makeCollection(block);
};
Blocks.prototype.list = function (cfg) { return this._collection('list', cfg); };
Blocks.prototype.banner = function (cfg) { return this._collection('banner', cfg); };
Blocks.prototype.tools = function (cfg) { return this._collection('tools', cfg); };
Blocks.prototype.entry = function (cfg) { var b = Object.assign({ type: 'entry' }, cfg || {}); this.blocks.push(b); return this; };
Blocks.prototype['switch'] = function (cfg) { var b = Object.assign({ type: 'switch' }, cfg || {}); this.blocks.push(b); return this; };
Blocks.prototype.select = function (cfg) { var b = Object.assign({ type: 'select' }, cfg || {}); this.blocks.push(b); return this; };
Blocks.prototype.input = function (cfg) { var b = Object.assign({ type: 'input' }, cfg || {}); this.blocks.push(b); return this; };
Blocks.prototype.webView = function (cfg) { var b = Object.assign({ type: 'webView' }, cfg || {}); this.blocks.push(b); return this; };
Blocks.prototype.buttons = function (cfg) {
  cfg = cfg || {};
  var b = Object.assign({ type: 'buttons', items: Array.isArray(cfg.items) ? cfg.items.slice() : [] }, cfg);
  this.blocks.push(b); return this;
};

function makePage(opts) {
  var page = { __type: 'Page', __blocks: [], nextValue: null, hasNext: false };
  page.blocks = function (arg) {
    if (arg == null) return page;
    page.__blocks = page.__blocks.concat(normalizeBlocks(arg));
    return page;
  };
  page.next = function (v) { page.nextValue = v; page.hasNext = (v !== null && v !== undefined); return page; };
  if (opts && typeof opts === 'object') {
    if (opts.blocks) page.blocks(opts.blocks);
    if ('next' in opts) page.next(opts.next);
  }
  return page;
}

function blockSnapshot(node) {
  if (!node) return null;
  return cloneJSON(node) || {};
}
function blockKey(b) {
  if (b.id) return b.id;
  if (!b.__rid) b.__rid = 'auto_' + (++uidSeq);
  return b.__rid;
}

/* ======================= core SDK ======================= */
function makeEnv() {
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var scheme = mq && mq.matches ? 'dark' : 'light';
  var loc = navigator.language || 'zh-CN';
  var env = {
    platform: 'android', colorScheme: scheme, locale: loc, locales: [loc],
    timeZone: (Intl && Intl.DateTimeFormat) ? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC') : 'UTC',
    host: { id: 'space.kodet', name: 'Space', versionName: '1.0.0', versionCode: 1 },
    os: { name: window.SpaceNative ? 'Android' : 'Web' },
    system: { colorScheme: scheme, locales: [loc] },
    onChange: function () { return function () {}; }
  };
  try { Object.freeze(env.host); Object.freeze(env.os); Object.freeze(env.system); Object.freeze(env.locales); } catch (e) {}
  return env;
}

function makeStorageLike(prefix, requireTtl) {
  var store = {
    get: async function (key) { return lsGet(prefix, key); },
    set: async function (key, value, opts) {
      var ttl = opts && opts.ttlMs ? opts.ttlMs : (requireTtl ? (opts && opts.ttlMs ? opts.ttlMs : null) : null);
      if (requireTtl && !ttl) throw kodetError('INVALID_ARGUMENT', 'cache.set 需要 ttlMs');
      lsSet(prefix, key, cloneJSON(value === undefined ? null : value), ttl);
    },
    has: async function (key) { return lsGet(prefix, key) !== undefined; },
    remove: async function (key) { lsRemove(prefix, key); },
    clear: async function () { lsKeys(prefix).forEach(function (k) { lsRemove(prefix, k); }); },
    getMany: async function (keys) { return (keys || []).map(function (k) { return lsGet(prefix, k); }); },
    keys: async function () { return lsKeys(prefix); },
    batch: async function (ops) {
      (ops || []).forEach(function (op) {
        if (!op) return;
        if (op.type === 'set') lsSet(prefix, op.key, cloneJSON(op.value), op.ttlMs || null);
        else if (op.type === 'remove') lsRemove(prefix, op.key);
      });
    },
    entry: async function (key) {
      var v = lsGet(prefix, key);
      if (v === undefined) return undefined;
      return { key: key, value: v, version: 'v' + key };
    },
    compareAndSet: async function (key, version, value) {
      if (value === undefined) { lsRemove(prefix, key); return true; }
      lsSet(prefix, key, cloneJSON(value)); return true;
    },
    estimate: async function () {
      var keys = lsKeys(prefix), bytes = 0;
      keys.forEach(function (k) { try { bytes += (localStorage.getItem(prefix + k) || '').length; } catch (e) {} });
      return { bytes: bytes, entries: keys.length, maxBytes: 50 * 1024 * 1024, maxEntries: 10000 };
    },
    namespace: function (name) { return makeStorageLike(prefix.slice(0, prefix.lastIndexOf(':', prefix.length - 2) + 1) + name + ':', requireTtl); }
  };
  return store;
}

function makeFileHandle(path, kind) {
  return {
    path: path, kind: kind || 'file',
    exists: async function () { return !!RT.files[normPath(path)]; },
    readBytes: async function () {
      var b = RT.files[normPath(path)];
      if (!b) throw kodetError('NOT_FOUND', '找不到资源：' + path);
      return b.slice();
    },
    readText: async function () {
      var b = RT.files[normPath(path)];
      if (!b) throw kodetError('NOT_FOUND', '找不到资源：' + path);
      return new TextDecoder('utf-8').decode(b);
    },
    readable: function () {
      var b = RT.files[normPath(path)] || new Uint8Array(0);
      return new Blob([b]).stream();
    },
    getFile: async function () {
      var b = RT.files[normPath(path)];
      if (!b) throw kodetError('NOT_FOUND', '找不到资源：' + path);
      return new File([b], String(path).split('/').pop(), { type: mimeOf(path) });
    },
    resourceURL: async function () { var u = assetUrl(path); if (!u) throw kodetError('NOT_FOUND', '找不到资源：' + path); return u; },
    copyTo: async function (dest) { var b = RT.files[normPath(path)]; if (!b) throw kodetError('NOT_FOUND', '找不到资源'); if (dest && dest.writeBytes) await dest.writeBytes(b); },
    close: async function () {}
  };
}
function makeDataFile(rel) {
  var key = 'kdf:' + rel;
  return {
    path: rel,
    exists: async function () { try { return localStorage.getItem(key) != null; } catch (e) { return false; } },
    readBytes: async function () {
      var raw = localStorage.getItem(key);
      if (raw == null) throw kodetError('NOT_FOUND', '文件不存在：' + rel);
      var bin = atob(raw), u = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return u;
    },
    readText: async function () { return new TextDecoder('utf-8').decode(await this.readBytes()); },
    writeBytes: async function (bytes) {
      var u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      var s = ''; for (var i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
      try { localStorage.setItem(key, btoa(s)); } catch (e) { throw kodetError('RESOURCE_LIMIT', '写入失败'); }
    },
    writeText: async function (text) { await this.writeBytes(new TextEncoder().encode(String(text))); },
    getFile: async function () { return new File([await this.readBytes()], String(rel).split('/').pop(), { type: mimeOf(rel) }); },
    remove: async function () { localStorage.removeItem(key); },
    close: async function () {}
  };
}

function buildHtmlNode(nodes, baseUrl) {
  var arrNodes = nodes || [];
  function one() { return arrNodes[0] || null; }
  function textOf(n, mode) {
    if (!n) return null;
    if (mode === 'wholeText') return n.textContent;
    if (mode === 'ownText') {
      var c = ''; for (var i = 0; i < n.childNodes.length; i++) if (n.childNodes[i].nodeType === 3) c += n.childNodes[i].nodeValue;
      return c.replace(/\s+/g, ' ').trim();
    }
    return (n.textContent || '').replace(/\s+/g, ' ').trim();
  }
  function resolveUrl(href) {
    if (!href) return null;
    try { return new URL(href, baseUrl || location.href).href; } catch (e) { return null; }
  }
  function all(sel) {
    var out = [];
    arrNodes.forEach(function (n) {
      if (n.matches && n.matches(sel)) out.push(n);
      if (n.querySelectorAll) { var l = n.querySelectorAll(sel); for (var i = 0; i < l.length; i++) out.push(l[i]); }
    });
    return out;
  }
  function extractRows(schema, opts) {
    opts = opts || {};
    var rows = arrNodes.map(function (rowEl) {
      var obj = {};
      Object.keys(schema || {}).forEach(function (field) {
        var spec = schema[field];
        var m = typeof spec === 'string' ? { selector: spec, value: 'text' } : (spec || {});
        var valName = m.value || 'text';
        var els;
        if (!m.selector) els = [rowEl];
        else if (rowEl.matches && rowEl.matches(m.selector)) els = [rowEl].concat(Array.prototype.slice.call(rowEl.querySelectorAll(m.selector)));
        else els = Array.prototype.slice.call(rowEl.querySelectorAll(m.selector));
        function read(el) {
          if (!el) return null;
          if (valName === 'attr') { var a = el.getAttribute(m.attribute || ''); return a == null ? null : a; }
          if (valName === 'html') return el.innerHTML;
          if (valName === 'outerHTML') return el.outerHTML;
          if (valName === 'ownText') return textOf(el, 'ownText');
          if (valName === 'wholeText') return textOf(el, 'wholeText');
          if (valName === 'url') { var at = m.attribute || 'href'; return resolveUrl(el.getAttribute(at)); }
          return textOf(el, 'text');
        }
        if (m.all) obj[field] = els.map(read);
        else obj[field] = els.length ? read(els[0]) : null;
      });
      return obj;
    });
    var start = opts.offset || 0;
    var end = opts.limit ? start + opts.limit : rows.length;
    return rows.slice(start, end);
  }
  var node = {
    get length() { return arrNodes.length; },
    at: function (i) {
      if (i < 0) i = arrNodes.length + i;
      return buildHtmlNode(arrNodes[i] ? [arrNodes[i]] : [], baseUrl);
    },
    select: function (sel) { return buildHtmlNode(all(sel), baseUrl); },
    count: function (sel) { return sel ? all(sel).length : arrNodes.length; },
    exists: function (sel) { return sel ? all(sel).length > 0 : arrNodes.length > 0; },
    text: function () { return textOf(one(), 'text'); },
    ownText: function () { return textOf(one(), 'ownText'); },
    wholeText: function () { return textOf(one(), 'wholeText'); },
    html: function () { return one() ? one().innerHTML : null; },
    outerHTML: function () { return one() ? one().outerHTML : null; },
    attr: function (name) { return one() ? one().getAttribute(name) : null; },
    url: function (attrName) { return one() ? resolveUrl(one().getAttribute(attrName || 'href')) : null; },
    urls: function (attrName) { return arrNodes.map(function (n) { return resolveUrl(n.getAttribute(attrName || 'href')); }).filter(Boolean); },
    extract: async function (schema, opts) { return extractRows(schema, opts); },
    iterate: function (schema, opts) {
      return {
        [Symbol.asyncIterator]: function () {
          var rows = extractRows(schema, opts), i = 0;
          return { next: function () { return Promise.resolve(i < rows.length ? { value: rows[i++], done: false } : { value: undefined, done: true }); },
                   return: function () { return Promise.resolve({ value: undefined, done: true }); } };
        }
      };
    },
    close: async function () {}
  };
  return node;
}

function buildCoreSDK() {
  var fetchImpl = window.fetch ? window.fetch.bind(window) : null;
  var htmlApi = {
    parse: async function (input, opts) {
      var text, base = (opts && opts.baseURL) || null;
      if (typeof input === 'string') text = input;
      else if (input && typeof input.text === 'function') {
        try { base = base || input.url || null; } catch (e) {}
        text = await input.text();
      } else if (input && typeof input.body === 'string') text = input.body;
      else text = String(input == null ? '' : input);
      var doc = new DOMParser().parseFromString(text, 'text/html');
      var node = buildHtmlNode([doc.documentElement], base || location.href);
      node.title = doc.title || '';
      node.url = base || '';
      node.select = function (sel) { return buildHtmlNode(Array.prototype.slice.call(doc.querySelectorAll(sel)), base || location.href); };
      node.count = function (sel) { return doc.querySelectorAll(sel).length; };
      node.exists = function (sel) { return doc.querySelectorAll(sel).length > 0; };
      return node;
    },
    use: async function (input, cb) { var d = await htmlApi.parse(input); try { return await cb(d); } finally { await d.close(); } }
  };
  function wrapSession(name) {
    return {
      name: name,
      getCookie: async function () { try { return document.cookie || ''; } catch (e) { return ''; } },
      setCookie: async function (url, val) { try { document.cookie = val; } catch (e) {} },
      removeCookie: async function () { return true; },
      clearCookies: async function () {},
      getCookieInfo: async function () { return []; },
      close: async function () {}
    };
  }
  var httpApi = {
    createFetch: function (hostOptions) {
      hostOptions = hostOptions || {};
      return async function (input, init) {
        init = Object.assign({}, init || {});
        var timeoutMs = hostOptions.timeoutMs || 0;
        var ctrl = null, timer = null;
        if (timeoutMs && !init.signal) {
          ctrl = new AbortController(); init.signal = ctrl.signal;
          timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs);
        }
        try { return await fetchImpl(input, init); }
        finally { if (timer) clearTimeout(timer); }
      };
    },
    session: function (name) { return wrapSession(name); },
    download: async function (input, destination, opts) {
      var res = await fetchImpl(input);
      if (!res.ok) throw kodetError('NETWORK_ERROR', 'HTTP ' + res.status);
      var buf = new Uint8Array(await res.arrayBuffer());
      if (opts && opts.maxBytes && buf.length > opts.maxBytes) throw kodetError('RESOURCE_LIMIT', '文件超过大小上限');
      if (destination && destination.writeBytes) await destination.writeBytes(buf);
      return { bytes: buf.length };
    }
  };
  var filesApi = {
    resource: function (ref) { return makeFileHandle(normPath(ref), 'resource'); },
    resourceDirectory: function (ref) {
      var dir = normPath(ref).replace(/\/$/, '') + '/';
      return {
        entries: async function () {
          var items = [];
          Object.keys(RT.files).forEach(function (p) { if (p.indexOf(dir) === 0) items.push(makeFileHandle(p, 'resource')); });
          return { entries: items, nextCursor: null };
        },
        file: function (p) { return makeFileHandle(dir + p, 'resource'); }
      };
    },
    data: {
      file: function (rel) { return makeDataFile(rel); },
      directory: function (rel) {
        return {
          path: rel, create: async function () {}, exists: async function () { return true; },
          file: function (p) { return makeDataFile(rel + '/' + p); },
          remove: async function () {}
        };
      }
    },
    pick: async function () { return []; },
    readText: async function (path) { return makeFileHandle(path).readText(); },
    readBytes: async function (path) { return makeFileHandle(path).readBytes(); }
  };
  filesApi.temp = filesApi.data;

  var toastApi = {
    show: async function (message, opts) {
      showToast(String(message == null ? '' : message).slice(0, 4096), opts && opts.duration === 'long');
      return;
    }
  };
  var webApi = {
    open: async function (url) { openUrl(url); return; },
    resourceURL: async function (ref) { var u = assetUrl(ref); if (!u) throw kodetError('NOT_FOUND', '找不到资源：' + ref); return u; },
    session: function (name) { return wrapSession(name); },
    render: async function () { throw kodetError('NOT_SUPPORTED', 'web.render 暂不支持'); }
  };
  var linksApi = {
    open: async function (url, opts) { openUrl(url); return (opts && opts.target === 'system') ? 'dispatched/system' : 'opened/browser'; },
    openApp: async function () { throw kodetError('NOT_SUPPORTED', 'links.openApp 暂不支持'); },
    createAppURL: async function () { return location.href; },
    wrapURL: async function (u) { return String(u); }
  };
  var capabilitiesApi = {
    apiVersion: 1,
    has: function () { return false; },
    get: async function (name) { return { supported: false, requiresInteraction: false, reason: 'not-implemented', features: [], limits: {}, notes: 'Space 运行时未实现 ' + name }; },
    list: function () { return []; }
  };
  var updaterStub = {
    manifest: RT.manifest, config: {},
    setConfig: function (c) { updaterStub.config = c || {}; return updaterStub; },
    configure: function (c) { updaterStub.config = c || {}; return updaterStub; },
    check: async function () { return null; },
    checkUpdate: async function () { return null; },
    run: async function () { return null; },
    getState: function () { return { status: 'idle' }; },
    on: function () { return function () {}; }
  };
  function defineUpdater(fn) {
    try { if (typeof fn === 'function') { var r = fn(updaterStub); if (r && typeof r.then === 'function') r.catch(function () {}); } } catch (e) {}
    return updaterStub;
  }
  var core = {
    env: makeEnv(),
    http: httpApi,
    storage: makeStorageLike(storagePrefix(''), false),
    cache: makeStorageLike(cachePrefix(''), true),
    files: filesApi,
    html: htmlApi,
    archive: {
      open: async function () { throw kodetError('NOT_SUPPORTED', 'archive 暂不支持'); },
      createZip: async function () { throw kodetError('NOT_SUPPORTED', 'archive 暂不支持'); }
    },
    web: webApi,
    toast: toastApi,
    links: linksApi,
    sniffer: { scan: async function () { throw kodetError('NOT_SUPPORTED', 'sniffer.scan 暂不支持'); } },
    capabilities: capabilitiesApi,
    nativeCrypto: undefined,
    defineUpdater: defineUpdater,
    describeError: describeError,
    KodetError: function KodetError(code, message) { var e = new Error(message || code); e.name = 'KodetError'; e.code = code; return e; }
  };
  core['default'] = core;
  return core;
}

/* ======================= content SDK ======================= */
function makePageCtx(item) {
  var stateObj = item.stateObj || (item.stateObj = {});
  return {
    pageId: item.routeId, params: cloneJSON(item.params || {}) || {}, filters: cloneJSON(item.filters || {}) || {},
    nextPage: (item.next !== undefined && item.next !== null) ? cloneJSON(item.next) : null,
    keyword: item.keyword || '',
    state: {
      get: function (k) { return cloneJSON(stateObj[k]); },
      set: function (k, v) { stateObj[k] = cloneJSON(v); },
      delete: function (k) { delete stateObj[k]; },
      clear: function () { item.stateObj = {}; stateObj = item.stateObj; }
    },
    signal: undefined
  };
}
function getContentGroups() { return appState ? appState.searchFilters : []; }

function buildContentSDK() {
  function upsertRoute(type, id, titleOrOpts) {
    if (typeof id !== 'string' || !id) throw new Error('页面 ID 必须是非空字符串');
    var route = appState.routes.get(id);
    if (!route) {
      route = { type: type, id: id, title: '', desc: '', initial: false, load: null, filters: [], loadFilters: null };
      appState.routes.set(id, route); appState.routeOrder.push(id);
    } else { route.type = type; }
    if (typeof titleOrOpts === 'string') route.title = titleOrOpts;
    else if (titleOrOpts && typeof titleOrOpts === 'object') applyRouteOptions(route, titleOrOpts);
    var b = {
      _route: route, id: route.id,
      initial: function (v) { route.initial = !!v; return b; },
      title: function (t) { route.title = t == null ? '' : String(t); return b; },
      desc: function (t) { route.desc = t == null ? '' : String(t); return b; },
      load: function (fn) { route.load = fn; return b; },
      filter: function (g) { route.filters.push(g); return b; },
      loadFilters: function (fn) { route.loadFilters = fn; return b; },
      onShow: function (fn) { route.onShow = fn; return b; },
      onHide: function (fn) { route.onHide = fn; return b; }
    };
    return b;
  }
  function applyRouteOptions(route, o) {
    if ('title' in o) route.title = o.title == null ? '' : String(o.title);
    if ('desc' in o) route.desc = o.desc == null ? '' : String(o.desc);
    if ('initial' in o) route.initial = !!o.initial;
    if ('load' in o) route.load = o.load;
    if (Array.isArray(o.filters)) route.filters = o.filters.slice();
    if ('loadFilters' in o) route.loadFilters = o.loadFilters;
  }
  function defineApp(rawConfig) {
    if (appState.app) throw new Error('defineApp() 在整个入口模块中只能调用一次');
    var src = (rawConfig && rawConfig.config && typeof rawConfig.config === 'object') ? rawConfig.config : (rawConfig || {});
    var configValues = { searchMode: src.searchMode === 'aggregate' ? 'aggregate' : 'fixed' };
    Object.keys(src).forEach(function (k) { if (k !== 'searchMode' && !(k in configValues)) configValues[k] = src[k]; });
    var configObj = {};
    Object.defineProperty(configObj, 'searchMode', {
      enumerable: true,
      get: function () { return configValues.searchMode; },
      set: function (v) { if (v !== 'fixed' && v !== 'aggregate') throw new Error("searchMode 只能是 'fixed' 或 'aggregate'"); configValues.searchMode = v; }
    });
    Object.keys(src).forEach(function (k) {
      if (k === 'searchMode') return;
      Object.defineProperty(configObj, k, { enumerable: true, get: function () { return configValues[k]; } });
    });
    var app = {
      manifest: deepFreeze(cloneJSON(RT.manifest) || {}),
      config: configObj,
      home: function (id, t) { return upsertRoute('home', id, t); },
      search: function (id, t) { return upsertRoute('search', id, t); },
      page: function (id, t) { return upsertRoute('page', id, t); },
      removePage: function (id) { appState.routes.delete(id); },
      api: function (id, fn) {
        if (typeof fn !== 'function') throw new Error('app.api(id, fn) 需要函数');
        appState.apiFns.set(id, fn); appState.fnIds.set(fn, id);
        return fn;
      },
      searchFilter: function (def) {
        appState.searchFilters.push(def);
        return { update: function (patch) { Object.assign(def, patch || {}); return Promise.resolve(); }, definition: def };
      },
      onInit: function (fn) { appState.hooks.init = fn; return app; },
      onOpen: function (fn) { appState.hooks.open = fn; return app; },
      onShow: function (fn) { appState.hooks.show = fn; return app; },
      onReady: function (fn) { appState.hooks.ready = fn; return app; },
      onHide: function (fn) { appState.hooks.hide = fn; return app; },
      onDispose: function (fn) { appState.hooks.dispose = fn; return app; },
      onError: function (fn) { appState.hooks.error = fn; return app; }
    };
    appState.app = app;
    return app;
  }

  function makeCmd(name, args) {
    var list = Array.prototype.slice.call(args || []);
    var c = {
      __cmd: name, __args: list,
      run: function () { return runCommand(name, list); }
    };
    if (name === 'openPage') {
      c.wait = function () {
        var token = 'w' + (++uidSeq);
        var p = new Promise(function (resolve) { RT.waiters[token] = resolve; });
        var opts = Object.assign({}, list[2] || {}, { waitToken: token });
        runCommand('openPage', [list[0], list[1], opts]).catch(function (e) { delete RT.waiters[token]; reportError(e); });
        return p;
      };
    }
    return c;
  }
  var Host = {
    openPage: function (pageId, params, options) { return makeCmd('openPage', arguments); },
    openDetail: function (entry, params) { return makeCmd('openDetail', arguments); },
    openPlayer: function (entry, params) { return makeCmd('openPlayer', arguments); },
    openReader: function (entry, params) { return makeCmd('openReader', arguments); },
    openSearch: function (keyword, params) { return makeCmd('openSearch', arguments); },
    openMySpace: function (page) { return makeCmd('openMySpace', arguments); },
    reloadPage: function (opts) { return makeCmd('reloadPage', arguments); },
    back: function (value) { return makeCmd('back', arguments); },
    backTo: function (instanceId) { return makeCmd('backTo', arguments); },
    switchTab: function (pageId) { return makeCmd('switchTab', arguments); },
    canGoBack: function () { return RT.stack.length > 1; },
    getCurrentPage: function () {
      var it = currentItem();
      if (!it) return null;
      return { instanceId: it.__iid || (it.__iid = uid()), type: it.type, pageId: it.routeId || undefined, tabId: it.lineId || undefined };
    },
    closeApp: function () { return makeCmd('closeApp', arguments); }
  };

  function buildDialog() {
    var d = {
      __title: '', __blocks: [], __buttons: { confirm: null, cancel: null }, __cancelable: true,
      __visible: false, __waiters: [], __onClosed: null
    };
    d.title = function (t) { d.__title = t == null ? '' : String(t); return d; };
    d.cancelable = function (v) { d.__cancelable = !!v; return d; };
    d.blocks = function (arg) {
      if (arg == null) return d;
      d.__blocks = d.__blocks.concat(normalizeBlocks(arg));
      return d;
    };
    d.confirm = function (name, cb) {
      d.__buttons.confirm = { name: (name === undefined ? '确定' : (name == null ? '' : String(name))), cb: typeof cb === 'function' ? cb : null, enabled: true, loading: false, __busy: false };
      return d;
    };
    d.cancel = function (name, cb) {
      d.__buttons.cancel = { name: (name === undefined ? '取消' : (name == null ? '' : String(name))), cb: typeof cb === 'function' ? cb : null, enabled: true, loading: false, __busy: false };
      return d;
    };
    d.button = function (which) {
      return {
        update: function (patch) {
          var b = d.__buttons[which];
          if (!b) { b = d.__buttons[which] = { name: which === 'confirm' ? '确定' : '取消', cb: null, enabled: true, loading: false, __busy: false }; }
          Object.assign(b, patch || {});
          if (RT.dialog && RT.dialog.d === d) renderDialog();
          return Promise.resolve();
        }
      };
    };
    d.ui = function (id) { return makeUIHandle('dialog', id, d); };
    d.show = function () {
      if (d.__visible) return Promise.resolve();
      d.__visible = true;
      RT.dialog = { d: d };
      renderDialog();
      return Promise.resolve();
    };
    d.wait = function () {
      if (!d.__visible) d.show();
      return new Promise(function (resolve) { d.__waiters.push(resolve); });
    };
    d.onShown = function (fn) { d.__onShown = fn; return d; };
    d.onClosed = function (fn) { d.__onClosed = fn; return d; };
    d.close = function () { return closeDialog(d); };
    return d;
  }
  function closeDialog(d) {
    if (!d.__visible) return Promise.resolve();
    d.__visible = false;
    if (RT.dialog && RT.dialog.d === d) RT.dialog = null;
    renderDialog();
    var ws = d.__waiters.splice(0);
    ws.forEach(function (fn) { try { fn(); } catch (e) {} });
    if (typeof d.__onClosed === 'function') { try { var p = d.__onClosed(); if (p && p.catch) p.catch(function () {}); } catch (e) { reportError(e); } }
    return Promise.resolve();
  }
  var Dialog = { create: buildDialog };
  var Loading = {
    show: async function () {
      RT.loadingCount++;
      var lo = $('#rtLoading'); if (lo) lo.hidden = false;
      var closed = false;
      return { close: async function () { if (closed) return; closed = true; RT.loadingCount = Math.max(0, RT.loadingCount - 1); if (!RT.loadingCount) { var l2 = $('#rtLoading'); if (l2) l2.hidden = true; } } };
    },
    run: async function (fn) { var h = await Loading.show(); try { return await fn(); } finally { await h.close(); } }
  };

  /* ---- UI handles ---- */
  function locateBlock(scope, id, dlg) {
    var list = null;
    if (scope === 'dialog') { list = dlg ? dlg.__blocks : null; }
    else {
      var item = currentItem(); if (!item) return null;
      var lists = [];
      if (item.content) {
        if (item.content.__blocks) lists.push(item.content.__blocks);
        if (Array.isArray(item.content.actions)) {
          for (var a = 0; a < item.content.actions.length; a++) if (item.content.actions[a] && item.content.actions[a].id === id) return { node: item.content.actions[a], list: item.content.actions, index: a, parent: null };
        }
      }
      if (item.info && item.info.__blocks) lists.push(item.info.__blocks);
      if (item.blocks) lists.push(item.blocks);
      for (var li = 0; li < lists.length; li++) {
        var L = lists[li];
        for (var i = 0; i < L.length; i++) {
          if (L[i].id === id) return { node: L[i], list: L, index: i, parent: null };
          if (Array.isArray(L[i].items)) {
            for (var j = 0; j < L[i].items.length; j++) if (L[i].items[j] && L[i].items[j].id === id) return { node: L[i].items[j], list: L[i].items, index: j, parent: L[i] };
          }
        }
      }
      return null;
    }
    if (!list) return null;
    for (var k = 0; k < list.length; k++) {
      if (list[k].id === id) return { node: list[k], list: list, index: k, parent: null };
      if (Array.isArray(list[k].items)) {
        for (var n = 0; n < list[k].items.length; n++) if (list[k].items[n] && list[k].items[n].id === id) return { node: list[k].items[n], list: list[k].items, index: n, parent: list[k] };
      }
    }
    return null;
  }
  function buildSingleBlock(spec) {
    if (!spec) return null;
    if (typeof spec === 'function') { var b = new Blocks(); spec(b); return b.blocks[0] || null; }
    if (spec instanceof Blocks) return spec.blocks[0] || null;
    if (Array.isArray(spec)) return spec[0] || null;
    if (spec.type) return spec;
    if (spec._block) return spec._block;
    return null;
  }
  function rerenderScope(scope, dlg) { if (scope === 'dialog') renderDialog(); else renderTop(true); }

  function makeUIHandle(scope, id, dlg) {
    function locate() { return locateBlock(scope, id, dlg); }
    var h = {
      exists: async function () { return !!locate(); },
      get: async function () { var loc = locate(); return loc ? blockSnapshot(loc.node) : null; },
      update: async function (patch) {
        var loc = locate(); if (!loc) throw kodetError('NOT_FOUND', '找不到组件：' + id);
        var node = loc.node;
        Object.keys(patch || {}).forEach(function (k) {
          if (k === 'id') return;
          var v = patch[k];
          if (k === 'value') { node.__value = v; if (typeof node.persist === 'string') lsSet(storagePrefix(''), node.persist, cloneJSON(v)); }
          else if (k === 'text' && node.type === 'input') { node.__text = v; }
          else node[k] = v;
        });
        rerenderScope(scope, dlg);
        return;
      },
      replace: async function (spec) {
        var loc = locate(); if (!loc) throw kodetError('NOT_FOUND', '找不到组件：' + id);
        var nb = buildSingleBlock(spec); if (!nb) throw kodetError('INVALID_ARGUMENT', 'replace 需要一个积木');
        nb.id = loc.node.id || nb.id;
        loc.parent ? (loc.parent.items[loc.index] = nb) : (loc.list[loc.index] = nb);
        rerenderScope(scope, dlg);
        return;
      },
      remove: async function () {
        var loc = locate(); if (!loc) throw kodetError('NOT_FOUND', '找不到组件：' + id);
        loc.parent ? loc.parent.items.splice(loc.index, 1) : loc.list.splice(loc.index, 1);
        rerenderScope(scope, dlg);
        return;
      },
      hide: async function () { var loc = locate(); if (!loc) throw kodetError('NOT_FOUND', '找不到组件：' + id); loc.node.__hidden = true; rerenderScope(scope, dlg); return; },
      show: async function () { var loc = locate(); if (!loc) throw kodetError('NOT_FOUND', '找不到组件：' + id); loc.node.__hidden = false; rerenderScope(scope, dlg); return; },
      before: async function (spec) {
        var loc = locate(); if (!loc) throw kodetError('NOT_FOUND', '找不到组件：' + id);
        var nb = buildSingleBlock(spec); if (!nb) throw kodetError('INVALID_ARGUMENT', 'before 需要一个积木');
        if (!loc.parent) { loc.list.splice(loc.index, 0, nb); } else { loc.parent.items.splice(loc.index, 0, nb); }
        rerenderScope(scope, dlg); return;
      },
      after: async function (spec) {
        var loc = locate(); if (!loc) throw kodetError('NOT_FOUND', '找不到组件：' + id);
        var nb = buildSingleBlock(spec); if (!nb) throw kodetError('INVALID_ARGUMENT', 'after 需要一个积木');
        if (!loc.parent) { loc.list.splice(loc.index + 1, 0, nb); } else { loc.parent.items.splice(loc.index + 1, 0, nb); }
        rerenderScope(scope, dlg); return;
      },
      item: function (itemId) {
        var lh = {
          exists: async function () { var loc = locate(); return !!(loc && loc.node.items && loc.node.items.some(function (x) { return x.id === itemId; })); },
          get: async function () { var loc = locate(); if (!loc || !loc.node.items) return null; var it = loc.node.items.filter(function (x) { return x.id === itemId; })[0]; return it ? blockSnapshot(it) : null; },
          update: async function (patch) {
            var loc = locate(); if (!loc || !loc.node.items) throw kodetError('NOT_FOUND', '找不到列表项：' + itemId);
            var it = loc.node.items.filter(function (x) { return x.id === itemId; })[0];
            if (!it) throw kodetError('NOT_FOUND', '找不到列表项：' + itemId);
            Object.keys(patch || {}).forEach(function (k) { if (k !== 'id') it[k] = patch[k]; });
            rerenderScope(scope, dlg); return;
          },
          replace: async function (spec) {
            var loc = locate(); if (!loc || !loc.node.items) throw kodetError('NOT_FOUND', '找不到列表项：' + itemId);
            var idx = -1; for (var i = 0; i < loc.node.items.length; i++) if (loc.node.items[i].id === itemId) idx = i;
            if (idx < 0) throw kodetError('NOT_FOUND', '找不到列表项：' + itemId);
            var cfg = Object.assign({}, (spec && spec._block) ? spec._block : spec, { id: itemId });
            loc.node.items[idx] = cfg; rerenderScope(scope, dlg); return;
          },
          remove: async function () {
            var loc = locate(); if (!loc || !loc.node.items) throw kodetError('NOT_FOUND', '找不到列表项：' + itemId);
            var idx = -1; for (var i = 0; i < loc.node.items.length; i++) if (loc.node.items[i].id === itemId) idx = i;
            if (idx < 0) throw kodetError('NOT_FOUND', '找不到列表项：' + itemId);
            loc.node.items.splice(idx, 1); rerenderScope(scope, dlg); return;
          },
          hide: async function () { await lh.update({ __hidden: true }); },
          show: async function () { await lh.update({ __hidden: false }); }
        };
        return lh;
      }
    };
    Object.defineProperty(h, 'items', {
      get: function () {
        return {
          append: async function (cfg) { var loc = locate(); if (!loc || !loc.node.items) return; loc.node.items.push(cfg && cfg._block ? cfg._block : cfg); rerenderScope(scope, dlg); },
          prepend: async function (cfg) { var loc = locate(); if (!loc || !loc.node.items) return; loc.node.items.unshift(cfg && cfg._block ? cfg._block : cfg); rerenderScope(scope, dlg); },
          clear: async function () { var loc = locate(); if (loc && loc.node.items) loc.node.items.length = 0; rerenderScope(scope, dlg); },
          replaceAll: async function (list) { var loc = locate(); if (!loc || !loc.node.items) return; loc.node.items = (list || []).slice(); rerenderScope(scope, dlg); }
        };
      }
    });
    return h;
  }
  function UI(id) { return makeUIHandle('page', id, null); }
  UI.batch = function (fn, opts) {
    try { var r = fn(makeUIHandle('page', null, null)); return Promise.resolve(r).then(function () {}); }
    catch (e) { return Promise.reject(e); }
  };
  UI.page = function () {
    return {
      get: async function () { var it = currentItem(); if (!it) return null; return { title: it.title || '', desc: it.subtitle || '', filters: collectFilters(it), nextPage: it.next !== undefined ? cloneJSON(it.next) : null }; },
      update: async function (patch) {
        var it = currentItem(); if (!it) throw kodetError('NOT_FOUND', '没有当前页面');
        if (patch && typeof patch === 'object') {
          if ('title' in patch) it.title = patch.title == null ? '' : String(patch.title);
          if ('desc' in patch) it.subtitle = patch.desc == null ? '' : String(patch.desc);
          if (Array.isArray(patch.filters)) it.__filtersOverride = patch.filters;
          if ('filterValues' in patch && patch.filterValues && typeof patch.filterValues === 'object') { it.filters = Object.assign({}, it.filters, patch.filterValues); }
          if ('nextPage' in patch) { it.next = patch.nextPage; it.hasNext = patch.nextPage !== null && patch.nextPage !== undefined; }
        }
        renderTop(true); return;
      }
    };
  };

  var content = {
    defineApp: defineApp,
    Page: { create: function (opts) { return makePage(opts); } },
    Blocks: Blocks,
    Content: { create: function (opts) { return Object.assign({ __type: 'Content' }, opts || {}); } },
    Info: {
      video: function (opts) { return Object.assign({ __type: 'Info', kind: 'video' }, opts || {}); },
      book: function (opts) { return Object.assign({ __type: 'Info', kind: 'book' }, opts || {}); },
      comic: function (opts) { return Object.assign({ __type: 'Info', kind: 'comic' }, opts || {}); }
    },
    Host: Host,
    UI: UI,
    Dialog: Dialog,
    Loading: Loading,
    mediaImage: function (opts) { return Object.assign({ __type: 'mediaImage' }, opts || {}); }
  };
  content['default'] = content;
  return content;
}

/* ======================= programmatic builders ======================= */
function pageViewBlock(type) {
  return { type: type, items: [], header: null };
}
function makeListBuilder(block) { return makeCollection(block); }

/* ======================= navigation ======================= */
function pushItem(item) {
  if (!item.__iid) item.__iid = uid();
  RT.stack.push(item);
  try { history.pushState({ kd: RT.stack.length }, ''); } catch (e) {}
}
function replaceTopItem(item) {
  if (!item.__iid) item.__iid = uid();
  RT.stack[RT.stack.length - 1] = item;
}
function resolveEntry(entry) {
  if (typeof entry === 'function') return entry;
  if (entry && typeof entry === 'object' && typeof entry.fn === 'function') return entry.fn;
  if (typeof entry === 'string') { var f = appState.apiFns.get(entry); if (f) return f; }
  throw new Error('内容入口无效（需要 app.api 登记的函数）');
}
function entryIdOf(entry) {
  if (typeof entry === 'string') return entry;
  return appState.fnIds.get(entry) || null;
}

async function runCommand(name, args) {
  args = args || [];
  if (name === 'openPage') return cmdOpenPage(args);
  if (name === 'openDetail') return cmdOpenContent('detail', args);
  if (name === 'openPlayer') return cmdOpenContent('player', args);
  if (name === 'openReader') return cmdOpenContent('reader', args);
  if (name === 'openSearch') return cmdOpenSearch(args);
  if (name === 'openMySpace') return cmdOpenMySpace(args);
  if (name === 'reloadPage') return cmdReloadPage(args);
  if (name === 'back') return cmdBack(args);
  if (name === 'backTo') { return cmdBack([]); }
  if (name === 'switchTab') return cmdOpenPage([args[0], {}, {}]);
  if (name === 'closeApp') { closeApp(); return; }
  return;
}
function cmdOpenPage(args) {
  var pageId = args[0], params = (args[1] && typeof args[1] === 'object') ? cloneJSON(args[1]) : {}, options = args[2] || {};
  var route = appState.routes.get(pageId);
  if (!route) throw kodetError('NOT_FOUND', '页面不存在：' + pageId);
  var cur = currentItem();
  if (options.singleTop && cur && cur.routeId === pageId && cur.type === route.type) return;
  var item = { type: route.type, routeId: pageId, params: params || {}, keyword: '', filters: {}, waitToken: options.waitToken || null };
  if (options.mode === 'replace') replaceTopItem(item); else pushItem(item);
  loadAndRender(item);
  return;
}
function cmdOpenContent(kind, args) {
  var entry = args[0], params = (args[1] && typeof args[1] === 'object') ? cloneJSON(args[1]) : {};
  resolveEntry(entry);
  var item = { type: 'detail', entry: entry, entryId: entryIdOf(entry), params: params || {}, autoConsume: kind === 'detail' ? null : kind };
  pushItem(item);
  loadAndRender(item);
  return;
}
function cmdOpenSearch(args) {
  var keyword = typeof args[0] === 'string' ? args[0] : '';
  var params = (args[1] && typeof args[1] === 'object') ? cloneJSON(args[1]) : {};
  var route = null;
  for (var i = 0; i < appState.routeOrder.length; i++) { var r = appState.routes.get(appState.routeOrder[i]); if (r && r.type === 'search') { route = r; break; } }
  if (!route) throw kodetError('NOT_FOUND', '应用没有声明搜索页');
  var item = { type: 'search', routeId: route.id, params: params || {}, keyword: keyword, keywordDraft: keyword, filters: {} };
  pushItem(item);
  loadAndRender(item);
  return;
}
function cmdOpenMySpace(args) {
  var page = typeof args[0] === 'string' ? args[0] : 'history';
  var item = { type: 'myspace', tab: page, params: {} };
  pushItem(item);
  loadAndRender(item);
  return;
}
function cmdReloadPage(args) {
  var opts = args[0] || {};
  var target = currentItem();
  if (opts.pageId) {
    target = null;
    for (var i = RT.stack.length - 1; i >= 0; i--) if (RT.stack[i].routeId === opts.pageId) { target = RT.stack[i]; break; }
    if (!target) throw kodetError('NOT_FOUND', '页面尚未打开：' + opts.pageId);
  }
  if (!target) return;
  if ('params' in opts) target.params = cloneJSON(opts.params) || {};
  loadAndRender(target);
  return;
}
function cmdBack(args) {
  if (RT.stack.length <= 1) { closeApp(); return; }
  var hasValue = args.length > 0 && args[0] !== undefined;
  RT.pendingBack = { hasValue: hasValue, value: hasValue ? args[0] : undefined };
  try {
    if (history.state && history.state.kd > 1) history.back();
    else { popStack(RT.pendingBack); RT.pendingBack = null; }
  } catch (e) { popStack(RT.pendingBack); RT.pendingBack = null; }
}
function popStack(backInfo) {
  if (RT.stack.length <= 1) return;
  var top = RT.stack.pop();
  if (top && top.waitToken && RT.waiters[top.waitToken]) {
    var res = (backInfo && backInfo.hasValue) ? { status: 'returned', value: cloneJSON(backInfo.value) } : { status: 'cancelled', reason: 'back' };
    var fn = RT.waiters[top.waitToken]; delete RT.waiters[top.waitToken];
    try { fn(res); } catch (e) {}
  }
  if (top && top.route && typeof top.route.onHide === 'function') {
    try { var p = top.route.onHide(makePageCtx(top)); if (p && p.catch) p.catch(function () {}); } catch (e) {}
  }
  var now = currentItem();
  if (now) renderTop(true);
}
function closeApp() { location.href = 'index.html'; }

function backButton() {
  if (RT.stack.length > 1) {
    RT.pendingBack = { hasValue: false };
    try { if (history.state && history.state.kd > 1) history.back(); else { popStack(null); RT.pendingBack = null; } }
    catch (e) { popStack(null); RT.pendingBack = null; }
    return;
  }
  closeApp();
}
window.addEventListener('popstate', function (e) {
  var state = e.state;
  var kd = (state && state.kd) || 0;
  if (kd <= 0) {
    if (RT.stack.length > 1) {
      while (RT.stack.length > 1) { popStack(null); }
      RT.pendingBack = null;
      renderTop(true);
      var now = currentItem();
      if (now) { try { history.replaceState({ kd: 1 }, ''); } catch (er) {} }
      return;
    }
    RT.pendingBack = null;
    try { location.replace('index.html'); } catch (er) {}
    return;
  }
  var info = RT.pendingBack || null;
  RT.pendingBack = null;
  var first = true;
  while (RT.stack.length > kd) { popStack(first ? info : null); first = false; }
  if (RT.stack.length && currentItem()) renderTop(true);
});

/* ======================= loading / rendering core ======================= */
function renderTop(preserveScroll) {
  var item = currentItem();
  var view = $('#rtView');
  if (!view) return;
  var oldTop = preserveScroll ? view.scrollTop : 0;
  updateHeader(item);
  if (!item) { view.innerHTML = ''; return; }
  var html;
  if (item.error) html = errorHtml(item);
  else if (item.loading) html = loadingHtml(item);
  else if (item.type === 'page' || item.type === 'home' || item.type === 'search') html = pageViewHtml(item);
  else if (item.type === 'detail') html = detailViewHtml(item);
  else if (item.type === 'player') html = playerViewHtml(item);
  else if (item.type === 'reader') html = readerViewHtml(item);
  else if (item.type === 'myspace') html = myspaceViewHtml(item);
  else html = '';
  view.innerHTML = html;
  view.scrollTop = oldTop;
  if (item.type === 'player' && !item.loading && !item.error) attachVideo(item);
  if (item.type === 'reader' && item.format === 'comic') attachComicImages(item);
}
function updateHeader(item) {
  var btn = $('#rtBack');
  if (btn) btn.innerHTML = RT.stack.length > 1 ? ICON_BACK : ICON_X;
  var titleEl = $('#rtTitle'), subEl = $('#rtSub');
  if (titleEl) titleEl.textContent = (item && item.title) || (typeof RT.appName === 'string' && RT.stack.length === 0 ? RT.appName : (item && item.title) || RT.manifest && RT.manifest.name || 'Space');
  if (subEl) subEl.textContent = (item && item.subtitle) || '';
}
function loadingHtml(item) {
  return '<div class="rt-center"><span class="rt-spinner"></span><div class="rt-muted">正在加载…</div></div>';
}
function errorHtml(item) {
  var e = item.error;
  return '<div class="rt-center">' +
    '<div class="rt-err-title">这个页面没能打开</div>' +
    '<div class="rt-err-msg">' + esc(errText(e)) + '</div>' +
    (e && e.stack ? '<details style="max-width:100%"><summary class="rt-muted" style="cursor:pointer">查看错误详情</summary><div class="rt-err-stack">' + esc(String(e.stack).slice(0, 1600)) + '</div></details>' : '') +
    '<div class="rt-btn-row" style="margin-top:6px"><button type="button" class="rt-btn primary" data-act="retry">重试</button><button type="button" class="rt-btn ghost" data-act="back">返回</button></div>' +
    '<div class="rt-muted" style="font-size:11.5px;max-width:300px">如果这个 .kod 使用了 Space 运行时暂未实现的 Kodet 接口，就会出现这里的提示。</div>' +
  '</div>';
}
function myspaceViewHtml(item) {
  var tab = item.tab || 'history';
  var names = { history: '历史', bookshelf: '书架', favorites: '收藏' };
  var tabs = '<div class="c-lines">' + Object.keys(names).map(function (k) {
    return '<button type="button" class="c-line' + (k === tab ? ' on' : '') + '" data-act="myspace-tab" data-tab="' + k + '">' + names[k] + '</button>';
  }).join('') + '</div>';
  return '<div style="margin-top:6px">' + tabs + '<div class="rt-center" style="min-height:36vh"><div class="rt-muted">' + names[tab] + '里还没有内容</div></div></div>';
}

async function loadAndRender(item) {
  item.loading = true; item.error = null;
  if (currentItem() === item) renderTop(true);
  try {
    if (item.type === 'page' || item.type === 'home' || item.type === 'search') await loadRouteItem(item);
    else if (item.type === 'detail') await loadDetail(item);
    else if (item.type === 'player') await loadPlayer(item);
    else if (item.type === 'reader') await loadReader(item);
    else if (item.type === 'myspace') { item.title = '我的空间'; item.subtitle = ''; item.loading = false; }
  } catch (err) {
    item.loading = false;
    item.error = err;
    reportError(err, item.type);
  }
  if (currentItem() === item) renderTop(true);
}

function collectFilters(item) {
  var route = item.route;
  var staticGroups = (route && Array.isArray(route.filters)) ? route.filters : [];
  var dyn = Array.isArray(item.dynamicFilters) ? item.dynamicFilters : [];
  var over = Array.isArray(item.__filtersOverride) ? item.__filtersOverride : null;
  var source = over ? over : staticGroups.concat(dyn);
  var out = [];
  source.forEach(function (g) {
    if (!g || typeof g !== 'object' || !g.key) return;
    var items = arr(g.items).map(function (it) {
      if (typeof it === 'string') return { name: it, value: it };
      if (it && typeof it === 'object') return { name: it.name != null ? String(it.name) : String(it.value), value: ('value' in it) ? it.value : it.name };
      return null;
    }).filter(Boolean);
    if (!items.length) return;
    out.push({ key: g.key, name: g.name || g.key, style: g.style || 'tabs', multiple: !!g.multiple, items: items, defaultValue: g.defaultValue });
  });
  return out;
}
function initFilterValue(group, item) {
  if (!item.filters || typeof item.filters !== 'object') item.filters = {};
  var vals = group.items.map(function (x) { return x.value; });
  var cur = item.filters[group.key];
  if (group.multiple) {
    if (!Array.isArray(cur)) cur = Array.isArray(group.defaultValue) ? group.defaultValue.slice() : [];
    cur = cur.filter(function (v) { return vals.indexOf(v) !== -1; });
    item.filters[group.key] = cur;
  } else {
    if (cur === undefined || vals.indexOf(cur) === -1) cur = (group.defaultValue !== undefined && vals.indexOf(group.defaultValue) !== -1) ? group.defaultValue : vals[0];
    item.filters[group.key] = cur;
  }
}
function filtersHtml(item, groups) {
  var out = [];
  groups.forEach(function (g) {
    var cur = item.filters[g.key];
    out.push('<div class="sf-row" style="margin-top:0;margin-bottom:9px">');
    out.push('<span class="sf-name">' + esc(g.name) + '</span>');
    g.items.forEach(function (opt) {
      var on = g.multiple ? (Array.isArray(cur) && cur.indexOf(opt.value) !== -1) : cur === opt.value;
      out.push('<button type="button" class="b-chip' + (on ? ' on' : '') + '" data-act="page-filter" data-key="' + esc(g.key) + '" data-val="' + esc(opt.value) + '" data-multi="' + (g.multiple ? '1' : '0') + '">' + esc(opt.name) + '</button>');
    });
    out.push('</div>');
  });
  return out.length ? '<div class="b-card" style="padding-bottom:4px">' + out.join('') + '</div>' : '';
}
function pageViewHtml(item) {
  var route = item.route || {};
  var out = [];
  if (route.type === 'search') out.push(searchFormHtml(item));
  var groups = collectFilters(item);
  if (groups.length) out.push(filtersHtml(item, groups));
  var blocksHtml = renderBlocks(item.blocks || [], 'page');
  if (blocksHtml) out.push(blocksHtml);
  else if (!item.hasNext) out.push('<div class="rt-center" style="min-height:36vh"><div class="rt-muted">这里还没有内容</div></div>');
  if (item.hasNext) out.push('<div style="text-align:center;margin:14px 0 4px"><button type="button" class="rt-btn" data-act="page-more">' + (item.moreLoading ? '加载中…' : '加载更多') + '</button></div>');
  return out.join('');
}
function searchFormHtml(item) {
  var sf = getContentGroups();
  var draft = (item.keywordDraft != null ? item.keywordDraft : (item.keyword || ''));
  var html = '<div class="s-wrap"><div class="s-form">' +
    '<input class="s-input" id="sInput" type="search" placeholder="搜索" autocomplete="off" enterkeyhint="search" value="' + esc(draft) + '">' +
    '<button type="button" class="s-btn" data-act="search-submit">搜索</button></div>';
  if (sf.length) {
    if (!item.sf) item.sf = {};
    html += '<div style="margin-top:9px">';
    sf.forEach(function (def) {
      var key = def.key;
      var items = arr(def.items).map(function (it) { return typeof it === 'string' ? { name: it, value: it } : { name: it.name, value: ('value' in it) ? it.value : it.name }; });
      var vals = items.map(function (x) { return x.value; });
      var cur = item.sf[key];
      if (def.multiple) { if (!Array.isArray(cur)) { cur = (Array.isArray(def.defaultValue) ? def.defaultValue : []).filter(function (v) { return vals.indexOf(v) !== -1; }); item.sf[key] = cur; } }
      else if (cur === undefined || vals.indexOf(cur) === -1) { cur = (def.defaultValue !== undefined && vals.indexOf(def.defaultValue) !== -1) ? def.defaultValue : vals[0]; item.sf[key] = cur; }
      html += '<div class="sf-row"><span class="sf-name">' + esc(def.name) + '</span>';
      items.forEach(function (opt) {
        var on = def.multiple ? (cur.indexOf(opt.value) !== -1) : cur === opt.value;
        html += '<button type="button" class="b-chip' + (on ? ' on' : '') + '" data-act="searchfilter" data-key="' + esc(key) + '" data-val="' + esc(opt.value) + '" data-multi="' + (def.multiple ? '1' : '0') + '">' + esc(opt.name) + '</button>';
      });
      html += '</div>';
    });
    html += '</div>';
  }
  html += '</div>';
  return html;
}
function getSearchFilters(item) {
  var out = {};
  var sf = getContentGroups();
  if (!sf.length) return out;
  if (!item.sf) item.sf = {};
  sf.forEach(function (def) {
    var items = arr(def.items).map(function (it) { return typeof it === 'string' ? it : { name: it.name, value: ('value' in it) ? it.value : it.name }; });
    var vals = items.map(function (x) { return x.value; });
    var cur = item.sf[def.key];
    if (def.multiple) {
      if (!Array.isArray(cur)) cur = [];
      cur = cur.filter(function (v) { return vals.indexOf(v) !== -1; });
      item.sf[def.key] = cur;
      if (cur.length) out[def.key] = cur.slice();
    } else {
      if (cur === undefined || vals.indexOf(cur) === -1) cur = (def.defaultValue !== undefined && vals.indexOf(def.defaultValue) !== -1) ? def.defaultValue : vals[0];
      item.sf[def.key] = cur;
      if (cur !== undefined) out[def.key] = cur;
    }
  });
  return out;
}
async function loadRouteItem(item) {
  var route = appState.routes.get(item.routeId);
  if (!route) throw new Error('页面未注册：' + item.routeId);
  item.route = route;
  item.title = route.title || (route.type === 'search' ? '搜索' : (RT.manifest && RT.manifest.name) || 'Space');
  item.subtitle = route.desc || '';
  if (route.type === 'search' && !item.keyword) item.keyword = item.keyword || '';
  if (route.type === 'search') getSearchFilters(item);
  if (route.type !== 'search' && typeof route.loadFilters === 'function' && item.__dynLoaded !== true) {
    try {
      var dyn = await route.loadFilters({ params: cloneJSON(item.params || {}) || {}, filters: cloneJSON(item.filters || {}) || {}, signal: undefined });
      item.dynamicFilters = Array.isArray(dyn) ? dyn : [];
      item.__dynLoaded = true;
    } catch (e) { item.dynamicFilters = []; reportError(e, 'loadFilters'); }
  }
  var groups = collectFilters(item);
  groups.forEach(function (g) { initFilterValue(g, item); });
  await runRouteLoad(item, true);
  item.loading = false;
  if (typeof route.onShow === 'function' && item.__shownHook !== route.onShow) {
    item.__shownHook = route.onShow;
    try { var p = route.onShow(makePageCtx(item)); if (p && p.catch) p.catch(function (e) { reportError(e, 'page.onShow'); }); } catch (e) { reportError(e, 'page.onShow'); }
  }
}
async function runRouteLoad(item, reset) {
  var route = item.route;
  var ctx = makePageCtx(item);
  if (route.type === 'search') { ctx.keyword = item.keyword || ''; ctx.searchFilters = getSearchFilters(item); }
  if (!reset) ctx.nextPage = item.next === undefined ? null : cloneJSON(item.next);
  var res = null;
  if (typeof route.load === 'function') res = await route.load(ctx);
  var blocks = [];
  if (res && res.__type === 'Page') blocks = res.__blocks || [];
  else if (res && Array.isArray(res.blocks)) blocks = res.blocks;
  else if (Array.isArray(res)) blocks = res;
  item.blocks = reset ? blocks.slice() : (item.blocks || []).concat(blocks);
  item.hasNext = !!(res && res.__type === 'Page' && res.hasNext && res.nextValue !== null && res.nextValue !== undefined);
  item.next = item.hasNext ? res.nextValue : null;
  item.loaded = true;
}
async function loadMorePage() {
  var item = currentItem();
  if (!item || item.moreLoading || !item.hasNext) return;
  item.moreLoading = true; renderTop(true);
  try {
    await runRouteLoad(item, false);
    item.moreLoading = false;
  } catch (e) {
    item.moreLoading = false; renderTop(true);
    showToast('加载更多失败：' + errText(e));
    reportError(e, 'page.more');
  }
  renderTop(true);
}
function submitSearch() {
  var item = currentItem(); if (!item || item.type !== 'search') return;
  var inp = $('#sInput');
  item.keyword = inp ? inp.value : (item.keywordDraft || '');
  item.keywordDraft = item.keyword;
  item.loading = true; renderTop(true);
  loadAndRender(item);
}
function tapPageFilter(el) {
  var item = currentItem(); if (!item) return;
  var key = el.getAttribute('data-key'), val = el.getAttribute('data-val'), multi = el.getAttribute('data-multi') === '1';
  var groups = collectFilters(item);
  var g = groups.filter(function (x) { return x.key === key; })[0];
  if (!g) return;
  if (multi) {
    var cur = Array.isArray(item.filters[key]) ? item.filters[key].slice() : [];
    var idx = cur.indexOf(val);
    if (idx === -1) cur.push(val); else cur.splice(idx, 1);
    cur = g.items.map(function (x) { return x.value; }).filter(function (v) { return cur.indexOf(v) !== -1; });
    item.filters[key] = cur;
  } else {
    item.filters[key] = val;
  }
  item.loading = true; renderTop(true);
  loadAndRender(item);
}
function tapSearchFilter(el) {
  var item = currentItem(); if (!item) return;
  var key = el.getAttribute('data-key'), val = el.getAttribute('data-val'), multi = el.getAttribute('data-multi') === '1';
  var def = getContentGroups().filter(function (d) { return d.key === key; })[0];
  if (!def) return;
  if (!item.sf) item.sf = {};
  if (multi) {
    var cur = Array.isArray(item.sf[key]) ? item.sf[key].slice() : [];
    var idx = cur.indexOf(val);
    if (idx === -1) cur.push(val); else cur.splice(idx, 1);
    item.sf[key] = cur;
  } else item.sf[key] = val;
  var inp = $('#sInput');
  if (inp) item.keywordDraft = inp.value;
  item.keyword = item.keywordDraft || '';
  loadAndRender(item);
}

/* ======================= blocks rendering ======================= */
function renderBlocks(blocks, scope) {
  var out = [];
  (blocks || []).forEach(function (b) { if (b && !b.__hidden) out.push(renderBlock(b, scope)); });
  return out.join('');
}
function coverImg(url, cls, extra) {
  if (!url) return '';
  return '<img class="' + cls + '" src="' + esc(url) + '" alt="" loading="lazy"' + (extra || '') + '>';
}
function tagsHtml(it) {
  var out = '';
  if (Array.isArray(it.tags) && it.tags.length) {
    out += it.tags.map(function (t) { var n = (t && typeof t === 'object') ? t.name : t; return n ? '<span class="b-tag">' + esc(n) + '</span>' : ''; }).join('');
  }
  if (it.author && (it.author.name || it.author.text)) out += '<span class="b-author">' + esc(it.author.name || it.author.text) + '</span>';
  return out ? '<div class="b-meta">' + out + '</div>' : '';
}
function itemImg(it) {
  if (!it) return null;
  return assetUrl(it.image) || (it.image && /^(https?:|data:)/.test(String(it.image)) ? it.image : null);
}
function aspectCss(ratio, fallback) {
  if (ratio === 'square') return 'aspect-ratio:1/1;';
  if (ratio === 'landscape') return 'aspect-ratio:16/9;';
  if (ratio === 'poster') return fallback || 'aspect-ratio:3/4;';
  return fallback || 'aspect-ratio:3/4;';
}
function clampNum(v, min, max, def) { v = parseInt(v, 10); if (isNaN(v)) return def; return Math.max(min, Math.min(max, v)); }

function renderBlock(b, scope) {
  if (!b || b.__hidden) return '';
  var key = blockKey(b);
  var sc = scope === 'dialog' ? 'dialog' : 'page';
  switch (b.type) {
    case 'text': {
      var html = renderMarkdown(b.text);
      return '<div class="b-text' + (b.onClick ? ' clickable' : '') + '" data-bid="' + esc(key) + '" data-scope="' + sc + '">' + html + '</div>';
    }
    case 'divider': {
      var sz = Math.max(0, parseInt(b.size, 10) || 0);
      return '<div class="b-divider" style="height:' + sz + 'px' + (sz === 0 ? ';margin-bottom:4px' : '') + '"></div>';
    }
    case 'entry': {
      var img = itemImg(b);
      return '<button type="button" class="b-entry" data-bid="' + esc(key) + '" data-scope="' + sc + '">' +
        (img ? coverImg(img, 'b-entry-thumb') : '') +
        '<span class="b-entry-main"><span class="b-entry-name" style="display:block">' + esc(b.name || '') + '</span>' +
        (b.desc ? '<span class="b-entry-desc" style="display:block">' + esc(b.desc) + '</span>' : '') + '</span>' + ICON_CHEV + '</button>';
    }
    case 'list': return renderListBlock(b, key, sc);
    case 'banner': return renderBannerBlock(b, key, sc);
    case 'tools': return renderToolsBlock(b, key, sc);
    case 'switch': return renderSwitchBlock(b, key, sc);
    case 'select': return renderSelectBlock(b, key, sc);
    case 'input': return renderInputBlock(b, key, sc);
    case 'buttons': return renderButtonsBlock(b, key, sc);
    case 'webView': return renderWebViewBlock(b, key);
    default: return '';
  }
}
function listHeaderHtml(h) {
  if (!h) return '';
  var img = itemImg(h);
  return '<div class="b-card-head"' + (h.onClick ? ' data-bid="' + esc(h.id || '') + '"' : '') + '>' +
    (img ? coverImg(img, 'b-card-headimg') : '') +
    '<div class="b-card-headmain"><div class="b-card-headname">' + esc(h.name || '') + '</div>' + (h.desc ? '<div class="b-card-headdesc">' + esc(h.desc) + '</div>' : '') + '</div>' +
    (h.actionText ? '<span class="b-card-headaction">' + esc(h.actionText) + '</span>' : '') + '</div>';
}
function renderListBlock(b, key, sc) {
  var style = b.style || 'media';
  var items = arr(b.items);
  var out = [];
  if (style === 'info_tile') {
    var rows = [];
    items.forEach(function (it, idx) {
      if (it.__hidden) return;
      var img = itemImg(it);
      rows.push('<button type="button" class="b-row" data-act="item" data-bid="' + esc(key) + '" data-i="' + idx + '" data-scope="' + sc + '">' +
        '<span class="b-row-main"><span class="b-row-name" style="display:block">' + esc(it.name || '') + '</span>' +
        (it.desc ? '<span class="b-row-desc" style="display:block">' + esc(it.desc) + '</span>' : '') + tagsHtml(it) + '</span>' +
        (it.score ? '<span class="b-score">' + esc(it.score) + '</span>' : '') +
        (img ? coverImg(img, 'b-row-img') : '') + '</button>');
    });
    return '<div class="b-list-info" data-bid="' + esc(key) + '" data-scope="' + sc + '">' + rows.join('') + '</div>';
  }
  if (style === 'cover_row') {
    var cols = clampNum(b.columns, 1, 12, 3);
    var cards = [];
    items.forEach(function (it, idx) {
      if (it.__hidden) return;
      var img = itemImg(it);
      cards.push('<button type="button" class="b-cover-card" style="' + aspectCss(b.ratio, 'aspect-ratio:3/4;') + '" data-act="item" data-bid="' + esc(key) + '" data-i="' + idx + '" data-scope="' + sc + '">' +
        (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '<span class="b-cover-empty">' + esc(String(it.name || '?').slice(0, 1)) + '</span>') +
        '<span class="b-cover-shade"></span>' + (it.label ? '<span class="b-cover-label">' + esc(it.label) + '</span>' : '') +
        '<span class="b-cover-name">' + esc(it.name || '') + '</span></button>');
    });
    var head = b.header ? listHeaderHtml(b.header) : '';
    return '<div class="b-card" data-bid="' + esc(key) + '" data-scope="' + sc + '">' + head + '<div class="b-cover-grid" style="grid-template-columns:repeat(' + cols + ',minmax(0,1fr))">' + cards.join('') + '</div></div>';
  }
  // media
  var horizontal = b.orientation === 'horizontal';
  var mediaHead = b.header ? listHeaderHtml(b.header) : '';
  if (horizontal) {
    items.forEach(function (it, idx) {
      if (it.__hidden) return;
      var img = itemImg(it);
      out.push('<button type="button" class="b-media-card" data-act="item" data-bid="' + esc(key) + '" data-i="' + idx + '" data-scope="' + sc + '">' +
        (img ? '<img class="b-pic" style="' + aspectCss(b.ratio, 'aspect-ratio:3/4;') + '" src="' + esc(img) + '" alt="" loading="lazy">' : '<span class="b-pic" style="display:block;' + aspectCss(b.ratio, 'aspect-ratio:3/4;') + '"></span>') +
        '<span class="b-name" style="display:block">' + esc(it.name || '') + '</span>' +
        (it.desc ? '<span class="b-desc" style="display:block">' + esc(it.desc) + '</span>' : '') + '</button>');
    });
    return '<div data-bid="' + esc(key) + '" data-scope="' + sc + '">' + (mediaHead ? '<div class="b-card" style="margin-bottom:10px">' + mediaHead + '</div>' : '') + '<div class="b-media-row">' + out.join('') + '</div></div>';
  }
  items.forEach(function (it, idx) {
    if (it.__hidden) return;
    var img = itemImg(it);
    out.push('<button type="button" class="b-media-v" data-act="item" data-bid="' + esc(key) + '" data-i="' + idx + '" data-scope="' + sc + '">' +
      (img ? '<img style="' + aspectCss(b.ratio, 'aspect-ratio:4/3;') + '" src="' + esc(img) + '" alt="" loading="lazy">' : '') +
      '<span class="b-row-main"><span class="b-row-name" style="display:block">' + esc(it.name || '') + '</span>' +
      (it.desc ? '<span class="b-row-desc" style="display:block">' + esc(it.desc) + '</span>' : '') + tagsHtml(it) + '</span>' +
      (it.score ? '<span class="b-score">' + esc(it.score) + '</span>' : '') + '</button>');
  });
  return '<div data-bid="' + esc(key) + '" data-scope="' + sc + '">' + (mediaHead ? '<div class="b-card">' + mediaHead + '</div>' : '') + out.join('') + '</div>';
}
function renderBannerBlock(b, key, sc) {
  var ratio = b.ratio || 'landscape';
  var items = arr(b.items);
  var cards = [];
  items.forEach(function (it, idx) {
    if (it.__hidden) return;
    var img = itemImg(it);
    cards.push('<button type="button" class="b-banner-card" style="' + aspectCss(ratio, 'aspect-ratio:16/9;') + '" data-act="item" data-bid="' + esc(key) + '" data-i="' + idx + '" data-scope="' + sc + '">' +
      (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '<span class="b-cover-empty">' + esc(String(it.name || '?').slice(0, 1)) + '</span>') +
      '<span class="b-cover-shade"></span>' + (it.name ? '<span class="b-banner-name">' + esc(it.name) + (it.desc ? ' · ' + esc(it.desc) : '') + '</span>' : '') + '</button>');
  });
  return '<div class="b-banner-row" data-bid="' + esc(key) + '" data-scope="' + sc + '">' + cards.join('') + '</div>';
}
function renderToolsBlock(b, key, sc) {
  var style = b.style || 'card';
  var items = arr(b.items);
  var head = b.header ? listHeaderHtml(b.header) : '';
  var cls = 'b-tool' + (style === 'chip' ? ' chip' : (style === 'outline' ? ' outline' : ''));
  var cards = items.map(function (it, idx) {
    if (it.__hidden) return '';
    var img = itemImg(it);
    var inner = (img ? '<img src="' + esc(img) + '" alt="">' : '') +
      (it.icon && !img && String(it.icon).length <= 2 ? '<span class="b-tool-ico">' + esc(it.icon) + '</span>' : '') +
      '<span class="b-tool-name">' + esc(it.name || '') + '</span>';
    return '<button type="button" class="' + cls + '" data-act="item" data-bid="' + esc(key) + '" data-i="' + idx + '" data-scope="' + sc + '">' + inner + '</button>';
  }).join('');
  return '<div data-bid="' + esc(key) + '" data-scope="' + sc + '">' + (head ? '<div style="margin-bottom:8px">' + head + '</div>' : '') + '<div class="b-tools">' + cards + '</div></div>';
}
function optionList(values) {
  return arr(values).map(function (v) {
    if (typeof v === 'string') return { name: v, value: v };
    if (v && typeof v === 'object') return { name: v.name != null ? String(v.name) : String(v.value), value: ('value' in v) ? v.value : v.name };
    return null;
  }).filter(Boolean);
}
function widgetVal(b) {
  if (b.__value !== undefined) return b.__value;
  var opts = optionList(b.values);
  var vals = opts.map(function (o) { return o.value; });
  var def;
  if (b.type === 'switch') def = typeof b.defaultValue === 'boolean' ? b.defaultValue : false;
  else if (b.multiple) def = Array.isArray(b.defaultValue) ? b.defaultValue.slice() : [];
  else def = (b.defaultValue !== undefined && vals.indexOf(b.defaultValue) !== -1) ? b.defaultValue : (vals[0] !== undefined ? vals[0] : '');
  if (typeof b.persist === 'string') {
    var saved = lsGet(storagePrefix(''), b.persist);
    if (saved !== undefined) {
      if (b.type === 'switch') { if (typeof saved === 'boolean') def = saved; }
      else if (b.multiple) { if (Array.isArray(saved)) def = opts.map(function (o) { return o.value; }).filter(function (v) { return saved.indexOf(v) !== -1; }); }
      else if (vals.indexOf(saved) !== -1) def = saved;
    }
  }
  b.__value = def;
  return def;
}
function renderSwitchBlock(b, key, sc) {
  var on = !!widgetVal(b);
  return '<div class="b-switch" data-bid="' + esc(key) + '" data-scope="' + sc + '">' +
    '<div class="b-switch-main"' + (b.onClick ? ' data-act="row-click"' : '') + ' data-bid="' + esc(key) + '" data-scope="' + sc + '">' +
      '<div class="b-switch-name">' + esc(b.name || '') + '</div>' + (b.desc ? '<div class="b-switch-desc">' + esc(b.desc) + '</div>' : '') + '</div>' +
    '<button type="button" class="rt-toggle' + (on ? ' on' : '') + '" role="switch" aria-checked="' + on + '" aria-label="' + esc(b.name || '开关') + '" data-act="switch" data-bid="' + esc(key) + '" data-scope="' + sc + '"></button>' +
  '</div>';
}
function renderSelectBlock(b, key, sc) {
  var opts = optionList(b.values);
  var val = widgetVal(b);
  var chips = opts.map(function (o, i) {
    var on = b.multiple ? (Array.isArray(val) && val.indexOf(o.value) !== -1) : val === o.value;
    return '<button type="button" class="b-chip' + (on ? ' on' : '') + '" data-act="chip" data-bid="' + esc(key) + '" data-i="' + i + '" data-scope="' + sc + '">' + esc(o.name) + '</button>';
  }).join('');
  return '<div class="b-select" data-bid="' + esc(key) + '" data-scope="' + sc + '">' +
    '<div class="b-select-head"><span class="b-select-name">' + esc(b.name || '') + '</span><span class="b-select-desc">' + esc(b.desc || '') + '</span></div>' +
    '<div class="b-chips">' + chips + '</div></div>';
}
function renderInputBlock(b, key, sc) {
  var val = b.__text !== undefined ? b.__text : (b.text !== undefined ? b.text : '');
  var multi = !!b.multiline;
  var maxLines = Math.max(1, parseInt(b.maxLines, 10) || 5);
  if (multi) {
    return '<textarea class="b-input" rows="' + maxLines + '" placeholder="' + esc(b.hint || '') + '" data-bid="' + esc(key) + '" data-scope="' + sc + '">' + esc(val) + '</textarea>';
  }
  return '<input class="b-input" type="text" placeholder="' + esc(b.hint || '') + '" value="' + esc(val) + '" data-bid="' + esc(key) + '" data-scope="' + sc + '">';
}
function renderButtonsBlock(b, key, sc) {
  var style = b.style || 'tonal';
  var btns = arr(b.items).map(function (it, idx) {
    return '<button type="button" class="rt-btn' + (style === 'filled' ? ' primary' : '') + ' sm" data-act="item" data-bid="' + esc(key) + '" data-i="' + idx + '" data-scope="' + sc + '">' + esc(it.name || '') + '</button>';
  }).join('');
  return '<div class="b-btns" data-bid="' + esc(key) + '" data-scope="' + sc + '">' + btns + '</div>';
}
function renderWebViewBlock(b, key) {
  var h = b.height;
  var style = '';
  if (typeof h === 'number') style = 'height:' + h + 'px;';
  else if (h === 'fill') style = 'height:60vh;';
  else style = 'height:320px;';
  var src = b.url ? esc(b.url) : '';
  var srcdoc = b.html ? ' srcdoc="' + esc(b.html) + '"' : '';
  return '<iframe class="b-webview" style="' + style + '" data-bid="' + esc(key) + '"' + (src ? ' src="' + src + '"' : '') + srcdoc + ' sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>';
}

/* ======================= content detail / player / reader ======================= */
function contentKind(kind) {
  kind = String(kind || '');
  if (/^video_/.test(kind)) return 'video';
  if (kind === 'book_comic') return 'comic';
  if (kind === 'book_text') return 'book';
  if (/^audio_/.test(kind)) return 'audio';
  if (/^resource_/.test(kind)) return 'resource';
  return 'book';
}
function nonEmptyLines(catalog) {
  return arr(catalog).filter(function (l) { return l && Array.isArray(l.items) && l.items.length > 0; }).map(function (l) {
    return { id: String(l.id != null ? l.id : l.name || 'line'), name: l.name || '线路', desc: l.desc || '', items: l.items.slice(), raw: l };
  });
}
function normContent(c) {
  if (!c) return c;
  if (!c.__type) c.__type = 'Content';
  if (c.blocks && !c.__blocks) { c.__blocks = normalizeBlocks(c.blocks); }
  else if (!c.__blocks) c.__blocks = [];
  return c;
}
function detailViewHtml(item) {
  var c = item.content; if (!c) return '';
  var kind = contentKind(c.kind);
  var cover = assetUrl(c.image) || (c.image && /^(https?:|data:)/.test(String(c.image)) ? c.image : null);
  var out = [];
  out.push('<div class="c-hero">' +
    (cover ? '<img class="c-cover" src="' + esc(cover) + '" alt="" onerror="this.style.display=\'none\'">' : '<div class="c-cover-ph">' + esc(String(c.name || '?').slice(0, 1)) + '</div>') +
    '<div class="c-hero-main"><div class="c-name">' + esc(c.name || '未命名') + '</div>' +
    '<div class="c-subline">' + (c.score ? '<span class="c-score">' + esc(c.score) + '</span>' : '') + (c.label ? '<span class="c-label">' + esc(c.label) + '</span>' : '') + '</div>' +
    infosHtml(c) + '</div></div>');
  if (c.desc) {
    var open = !!item.descOpen;
    out.push('<div class="c-desc' + (open ? '' : ' clamp') + '">' + esc(c.desc) + '</div>');
    if (String(c.desc).length > 70) out.push('<button type="button" class="c-desc-more" data-act="desc-toggle">' + (open ? '收起' : '展开全部') + '</button>');
  }
  var actions = arr(c.actions);
  if (actions.length && kind !== 'resource') {
    out.push('<div class="c-actions">' + actions.map(function (a, i) {
      if (!a) return '';
      var ic = a.icon ? assetUrl(a.icon) : null;
      var busy = !!a.__busy;
      return '<button type="button" class="c-action' + (a.selected ? ' selected' : '') + (busy ? ' busy' : '') + '" data-act="action" data-ai="' + i + '"' + (a.id ? ' data-bid="' + esc(a.id) + '"' : '') + '>' +
        (busy ? '<span class="rt-spinner"></span>' : (ic ? '<img src="' + esc(ic) + '" alt="">' : '')) +
        '<span>' + esc(a.text || '') + '</span></button>';
    }).join('') + '</div>');
  }
  if (kind === 'resource' && c.open && (typeof c.open.onClick === 'function' || (c.open.onClick && c.open.onClick.run))) {
    out.push('<button type="button" class="c-open" data-act="res-open">' + esc(c.open.text || '打开资源') + '</button>');
  }
  if (kind === 'video' || kind === 'book' || kind === 'comic') {
    out.push(catalogHtml(item, 'detail'));
  }
  if (c.__blocks && c.__blocks.length) {
    out.push(renderBlocks(c.__blocks, 'page'));
  }
  return out.join('');
}
function infosHtml(c) {
  if (!c.info) return '';
  var infos = arr(c.info);
  if (!infos.length) return '';
  var parts = infos.map(function (it, i) {
    var text = typeof it === 'string' ? it : (it && it.text ? String(it.text) : '');
    if (!text) return '';
    var clickable = it && typeof it === 'object' && (typeof it.onClick === 'function' || (it.onClick && it.onClick.run));
    if (clickable) return '<button type="button" class="c-info click" style="text-align:left" data-act="info-click" data-ii="' + i + '">' + esc(text) + '</button>';
    return '<div class="c-info">' + esc(text) + '</div>';
  }).filter(Boolean);
  return parts.length ? '<div class="c-infos">' + parts.join('') + '</div>' : '';
}
function catalogHtml(item, mode) {
  var c = item.content;
  var lines = nonEmptyLines(c.catalog);
  if (!lines.length) return '';
  var kind = contentKind(c.kind);
  var lineId = item.lineId || (mode === 'detail' ? (item.detailLineId || lines[0].id) : lines[0].id);
  var line = lines.filter(function (l) { return l.id === lineId; })[0] || lines[0];
  if (mode === 'detail') item.detailLineId = line.id;
  var total = lines.reduce(function (n, l) { return n + l.items.length; }, 0);
  var out = ['<div class="c-sec-title"><span>目录</span><span class="c-sec-count">' + (lines.length > 1 ? lines.length + ' 条线路 · ' : '') + '共 ' + total + (kind === 'video' ? ' 集' : ' 章') + '</span></div>'];
  if (lines.length > 1) {
    out.push('<div class="c-lines">' + lines.map(function (l) {
      return '<button type="button" class="c-line' + (l.id === line.id ? ' on' : '') + '" data-act="line" data-line="' + esc(l.id) + '">' + esc(l.name) + '</button>';
    }).join('') + '</div>');
  }
  out.push('<div>' + line.items.map(function (it, idx) {
    if (it && it.__hidden) return '';
    var on = (item.lineId === line.id && item.itemId === it.id);
    var desc = it.desc ? '<div class="c-ep-desc">' + esc(it.desc) + '</div>' : '';
    var side = on ? (kind === 'video' ? '<span>播放中</span>' : '<span>阅读中</span>') : (kind === 'video' ? ICON_PLAY + '<span>播放</span>' : '<span>阅读</span>');
    return '<button type="button" class="c-ep' + (on ? ' on' : '') + '" data-act="catalog" data-line="' + esc(line.id) + '" data-item="' + esc(it.id) + '">' +
      '<span class="c-ep-main"><span class="c-ep-name" style="display:block">' + esc(it.name || ('第 ' + (idx + 1) + (kind === 'video' ? ' 集' : ' 章'))) + '</span>' + desc + '</span>' +
      '<span class="c-ep-side">' + side + '</span></button>';
  }).join('') + '</div>');
  return out.join('');
}
function catalogCtx(parent, line, citem) {
  return {
    id: citem.id, event: 'click', targetType: 'catalog',
    target: blockSnapshot(citem), item: blockSnapshot(citem),
    line: blockSnapshot({ id: line.id, name: line.name, desc: line.desc }),
    content: blockSnapshot({ id: parent.content.id, kind: parent.content.kind, name: parent.content.name }),
    params: cloneJSON(parent.params || {}) || {},
    open: function () { consumeContent(parent, { lineId: line.id, itemId: citem.id }); }
  };
}
function consumeContent(parent, target, replaceCurrent) {
  var c = parent.content; if (!c) return;
  var kind = contentKind(c.kind);
  var lines = nonEmptyLines(c.catalog);
  if (!lines.length) throw new Error('该作品没有可打开的内容');
  var line = null, citem = null;
  if (target) {
    line = lines.filter(function (l) { return l.id === target.lineId; })[0];
    if (line) citem = line.items.filter(function (it) { return it.id === target.itemId; })[0];
  }
  if (!line) { line = lines[0]; citem = line.items[0]; }
  if (!citem) citem = line.items[0];
  var isVideo = kind === 'video';
  var child = {
    type: isVideo ? 'player' : 'reader', format: kind === 'comic' ? 'comic' : 'text',
    content: c, entry: parent.entry, params: parent.params || {},
    lineId: line.id, itemId: citem.id, autoPlay: true, blocks: []
  };
  if (replaceCurrent) { replaceTopItem(child); } else { pushItem(child); }
  loadAndRender(child);
}
async function loadDetail(item) {
  if (!item.content) {
    var fn = resolveEntry(item.entry);
    var ctx = { params: cloneJSON(item.params || {}) || {}, signal: undefined, app: appState.app };
    var c = await fn(ctx);
    if (!c || (c.__type !== 'Content' && !c.kind)) throw new Error('内容入口没有返回 Content.create(...)');
    item.content = normContent(c);
  } else normContent(item.content);
  item.title = item.content.name || '';
  item.subtitle = '';
  if (item.autoConsume) {
    var mode = item.autoConsume; item.autoConsume = null;
    item.loading = false;
    consumeContent(item, item.consumeTarget || null, true);
    return;
  }
  item.loading = false;
}
async function openCatalogItem(lineId, itemId) {
  var item = currentItem(); if (!item) return;
  if (item.type === 'detail') {
    var c = item.content; var lines = nonEmptyLines(c.catalog);
    var line = lines.filter(function (l) { return l.id === lineId; })[0]; if (!line) return;
    var citem = line.items.filter(function (it) { return it.id === itemId; })[0]; if (!citem) return;
    if (typeof citem.onClick === 'function' || (citem.onClick && citem.onClick.run)) {
      runClick(citem.onClick, catalogCtx(item, line, citem));
      return;
    }
    if (typeof citem.load !== 'function') {
      if (citem.onClick) runClick(citem.onClick, catalogCtx(item, line, citem));
      return;
    }
    try { consumeContent(item, { lineId: line.id, itemId: citem.id }); } catch (e) { reportError(e); showToast(errText(e)); }
    return;
  }
  if (item.type === 'player' || item.type === 'reader') {
    item.lineId = lineId; item.itemId = itemId; item.autoPlay = true;
    if (item.__hls) { try { item.__hls.destroy(); } catch (e) {} item.__hls = null; }
    loadAndRender(item);
  }
}
function switchLine(lineId) {
  var item = currentItem(); if (!item) return;
  if (item.type === 'detail') { item.detailLineId = lineId; renderTop(true); return; }
  var lines = nonEmptyLines(item.content.catalog);
  var line = lines.filter(function (l) { return l.id === lineId; })[0]; if (!line) return;
  item.lineId = lineId; item.itemId = line.items[0].id; item.autoPlay = true;
  loadAndRender(item);
}
function pickSources(info) {
  var out = [];
  if (Array.isArray(info.sources)) {
    info.sources.forEach(function (s, i) {
      if (!s) return;
      out.push({ name: s.name || s.quality || s.label || ('线路 ' + (i + 1)), url: s.url || null, stream: s.stream || null, mimeType: s.mimeType || '' });
    });
  }
  if (!out.length && info.url) out.push({ name: '默认', url: info.url, stream: info.stream || null, mimeType: info.mimeType || '' });
  // de-dup by url
  var seen = {};
  return out.filter(function (s) { var k = s.url || ('stream:' + s.name); if (seen[k]) return false; seen[k] = 1; return true; });
}
function pickMediaUrl(item) {
  var info = item.info || {};
  var srcs = pickSources(info);
  if (!srcs.length) { item.mediaError = (info.stream || (info.sources && info.sources[0] && info.sources[0].stream)) ? '该剧集使用 stream 流式来源，当前 Space 运行时暂不支持' : '该剧集没有可用的播放地址'; return null; }
  var idx = (typeof item.qualityIndex === 'number' && item.qualityIndex >= 0 && item.qualityIndex < srcs.length) ? item.qualityIndex : 0;
  var s = srcs[idx];
  if (!s.url) { item.mediaError = '该剧集使用 stream 流式来源，当前 Space 运行时暂不支持'; return null; }
  item.mediaError = null; item.mediaUrl = s.url; return s.url;
}
async function loadPlayer(pl) {
  var content = pl.content;
  var lines = nonEmptyLines(content.catalog);
  if (!lines.length) throw new Error('该作品没有可播放的剧集');
  var line = lines.filter(function (l) { return l.id === pl.lineId; })[0] || lines[0];
  pl.lineId = line.id;
  var citem = line.items.filter(function (it) { return it.id === pl.itemId; })[0] || line.items[0];
  pl.itemId = citem.id; pl.line = line; pl.citem = citem;
  if (typeof citem.load !== 'function') throw new Error('剧集没有可用的 load 函数');
  if (pl.__hls) { try { pl.__hls.destroy(); } catch (e) {} pl.__hls = null; }
  var ctx = catalogCtx(pl, line, citem);
  var info = await citem.load(ctx);
  if (!info) throw new Error('剧集没有返回 Info.video(...)');
  if (info.__type !== 'Info') info = Object.assign({ __type: 'Info', kind: 'video' }, info);
  info.__blocks = normalizeBlocks(info.blocks);
  pl.info = info;
  pl.title = content.name || '';
  var ep = info.name || citem.name || '';
  if (info.episode && ep.indexOf(info.episode) === -1) ep += ' · ' + info.episode;
  pl.subtitle = ep;
  pl.chapterName = ep;
  pl.qualityIndex = 0;
  pl.__hlsErrorShown = false;
  pickMediaUrl(pl);
  pl.loading = false;
}
function playerViewHtml(item) {
  var info = item.info || {};
  var content = item.content || {};
  var srcs = pickSources(info);
  var out = [];
  out.push('<div class="p-wrap">');
  if (item.mediaUrl) {
    var poster = assetUrl(content.image) || (content.image && /^(https?:|data:)/.test(String(content.image)) ? content.image : null);
    out.push('<video id="rtVideo" class="p-video" controls playsinline webkit-playsinline autoplay preload="metadata"' + (poster ? ' poster="' + esc(poster) + '"' : '') + '></video>');
  } else {
    out.push('<div class="p-novideo">' + esc(item.mediaError || '该剧集没有可用的播放地址') + '</div>');
  }
  out.push('</div>');
  out.push('<div class="p-meta"><div class="p-epname">' + esc(item.chapterName || info.name || (item.citem && item.citem.name) || '') + '</div></div>');
  if (srcs.length > 1) {
    out.push('<div class="p-qualities">' + srcs.map(function (s, i) {
      return '<button type="button" class="p-q' + (i === item.qualityIndex ? ' on' : '') + '" data-act="quality" data-q="' + i + '">' + esc(s.name) + '</button>';
    }).join('') + '</div>');
  }
  if (info.__blocks && info.__blocks.length) out.push(renderBlocks(info.__blocks, 'page'));
  if (content.__blocks && content.__blocks.length) out.push(renderBlocks(content.__blocks, 'page'));
  out.push(catalogHtml(item, 'player'));
  return out.join('');
}
function onQualityTap(idx) {
  var item = currentItem(); if (!item || item.type !== 'player') return;
  item.qualityIndex = idx; item.autoPlay = true;
  if (item.__hls) { try { item.__hls.destroy(); } catch (e) {} item.__hls = null; }
  pickMediaUrl(item);
  renderTop(true);
}
function ensureHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (RT.hlsPromise) return RT.hlsPromise;
  RT.hlsPromise = new Promise(function (resolve, reject) {
    var urls = [
      'https://cdn.jsdelivr.net/npm/hls.js@1.5.20/dist/hls.min.js',
      'https://unpkg.com/hls.js@1.5.20/dist/hls.min.js'
    ];
    var i = 0;
    function tryNext() {
      if (i >= urls.length) { reject(new Error('无法加载 hls.js')); return; }
      var s = document.createElement('script');
      s.src = urls[i++];
      s.onload = function () { window.Hls ? resolve(window.Hls) : tryNext(); };
      s.onerror = function () { try { s.remove(); } catch (e) {} tryNext(); };
      document.head.appendChild(s);
    }
    tryNext();
  });
  RT.hlsPromise.catch(function () { RT.hlsPromise = null; });
  return RT.hlsPromise;
}
function attachVideo(item) {
  var v = $('#rtVideo'); if (!v) return;
  var url = item.mediaUrl; if (!url) return;
  var mime = '';
  try { var s = pickSources(item.info || {})[item.qualityIndex || 0]; if (s) mime = s.mimeType || ''; } catch (e) {}
  var isHls = /\.m3u8(\?|#|$)/i.test(url) || /mpegurl/i.test(mime);
  if (isHls && !v.canPlayType('application/vnd.apple.mpegurl')) {
    ensureHls().then(function (Hls) {
      if (currentItem() !== item) return;
      var vv = $('#rtVideo'); if (!vv) return;
      if (Hls && Hls.isSupported()) {
        var h = new Hls({ enableWorker: true });
        h.loadSource(url); h.attachMedia(vv);
        h.on(Hls.Events.ERROR, function (evt, data) {
          if (data && data.fatal) {
            if (data.type === 'networkError') { try { h.startLoad(); } catch (e) {} }
            else if (data.type === 'mediaError') { try { h.recoverMediaError(); } catch (e) {} }
            else if (!item.__hlsErrorShown) { item.__hlsErrorShown = true; showToast('视频加载失败，请检查网络'); }
          }
        });
        item.__hls = h;
        try { vv.play().catch(function () {}); } catch (e) {}
      } else { vv.src = url; try { vv.play().catch(function () {}); } catch (e) {} }
    }).catch(function () { var vv = $('#rtVideo'); if (vv) { vv.src = url; try { vv.play().catch(function () {}); } catch (e) {} } });
  } else {
    v.src = url;
    try { var p = v.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
  }
  v.addEventListener('ended', function () {
    if (currentItem() !== item) return;
    var lines = nonEmptyLines(item.content.catalog);
    var line = lines.filter(function (l) { return l.id === item.lineId; })[0]; if (!line) return;
    var idx = -1; for (var i = 0; i < line.items.length; i++) if (line.items[i].id === item.itemId) idx = i;
    if (idx >= 0 && idx + 1 < line.items.length) {
      item.itemId = line.items[idx + 1].id; item.autoPlay = true;
      loadAndRender(item);
    }
  });
}
async function loadReader(rd) {
  var content = rd.content;
  var lines = nonEmptyLines(content.catalog);
  if (!lines.length) throw new Error('该作品没有可阅读的章节');
  var line = lines.filter(function (l) { return l.id === rd.lineId; })[0] || lines[0];
  rd.lineId = line.id;
  var citem = line.items.filter(function (it) { return it.id === rd.itemId; })[0] || line.items[0];
  rd.itemId = citem.id; rd.line = line; rd.citem = citem;
  if (typeof citem.load !== 'function') throw new Error('章节没有可用的 load 函数');
  var info = await citem.load(catalogCtx(rd, line, citem));
  if (!info) throw new Error('章节没有返回 Info.book(...) 或 Info.comic(...)');
  if (info.__type !== 'Info') info = Object.assign({ __type: 'Info', kind: rd.format === 'comic' ? 'comic' : 'book' }, info);
  info.__blocks = normalizeBlocks(info.blocks);
  rd.info = info;
  rd.title = content.name || '';
  rd.chapterName = info.name || citem.name || '';
  rd.subtitle = rd.chapterName;
  rd.loading = false;
}
function readerViewHtml(rd) {
  var info = rd.info || {};
  var out = [];
  if (rd.chapterName) out.push('<div class="rd-chap">' + esc(rd.chapterName) + '</div>');
  if (rd.format === 'comic') {
    var imgs = arr(info.images);
    out.push('<div class="rd-comic" id="rdComic">');
    if (!imgs.length) out.push('<div class="rt-muted">本话没有图片</div>');
    imgs.forEach(function (im, i) {
      var url = typeof im === 'string' ? assetUrl(im) || im : (im && im.url ? (assetUrl(im.url) || im.url) : null);
      if (url) out.push('<img src="' + esc(url) + '" alt="" loading="lazy">');
      else out.push('<div class="rt-muted" data-comic-idx="' + i + '" style="padding:26px 0;text-align:center">正在加载图片…</div>');
    });
    out.push('</div>');
  } else {
    var text = info.content != null ? String(info.content) : (info.text != null ? String(info.text) : '');
    var body = text.split(/\r?\n{2,}/).map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; }).join('');
    out.push('<div class="rd-body">' + (body || '<div class="rt-muted">本章暂无正文</div>') + '</div>');
  }
  if (info.content && rd.format !== 'comic') { /* content used */ }
  if (info.__blocks && info.__blocks.length) out.push(renderBlocks(info.__blocks, 'page'));
  var nav = readerNeighbors(rd);
  out.push('<div class="rd-nav"><button type="button" data-act="reader-prev"' + (nav.prev ? '' : ' disabled') + '>上一章</button><button type="button" class="rt-btn primary" style="flex:1" data-act="reader-next"' + (nav.next ? '' : ' disabled') + '>下一章</button></div>');
  out.push(catalogHtml(rd, 'reader'));
  return out.join('');
}
function readerNeighbors(rd) {
  var lines = nonEmptyLines(rd.content.catalog);
  var line = lines.filter(function (l) { return l.id === rd.lineId; })[0];
  if (!line) return { prev: null, next: null };
  var idx = -1; for (var i = 0; i < line.items.length; i++) if (line.items[i].id === rd.itemId) idx = i;
  return { prev: idx > 0 ? line.items[idx - 1] : null, next: (idx >= 0 && idx + 1 < line.items.length) ? line.items[idx + 1] : null };
}
function stepReader(delta) {
  var rd = currentItem(); if (!rd || rd.type !== 'reader') return;
  var nav = readerNeighbors(rd);
  var target = delta < 0 ? nav.prev : nav.next;
  if (!target) return;
  rd.itemId = target.id;
  loadAndRender(rd);
}
function attachComicImages(rd) {
  var imgs = arr(rd.info && rd.info.images);
  var holders = document.querySelectorAll('[data-comic-idx]');
  for (var i = 0; i < holders.length; i++) {
    (function (holder) {
      var idx = +holder.getAttribute('data-comic-idx');
      var im = imgs[idx];
      if (!im || typeof im.load !== 'function') { holder.textContent = '图片不可用'; return; }
      Promise.resolve(im.load({ id: im.id, index: idx, params: cloneJSON(rd.params || {}) || {}, content: rd.content, line: rd.line, item: rd.citem, signal: undefined }))
        .then(function (res) {
          var url = null;
          if (typeof res === 'string') url = assetUrl(res) || res;
          else if (res && typeof res.arrayBuffer === 'function') url = URL.createObjectURL(res);
          if (url) { var el = document.createElement('img'); el.src = url; el.alt = ''; el.loading = 'lazy'; holder.parentNode.replaceChild(el, holder); }
          else holder.textContent = '图片不可用';
        }).catch(function (e) { holder.textContent = '图片加载失败'; });
    })(holders[i]);
  }
}

/* ======================= dialogs rendering ======================= */
function renderDialog() {
  var root = $('#rtDialog');
  if (!root) return;
  var d = RT.dialog && RT.dialog.d;
  if (!d || !d.__visible) { root.hidden = true; root.innerHTML = ''; return; }
  var parts = [];
  parts.push('<div class="rt-dialog"><div class="rt-dialog-backdrop" data-act="dialog-close"></div><div class="rt-dialog-sheet">');
  if (d.__title) parts.push('<div class="rt-dialog-title">' + esc(d.__title) + '</div>');
  parts.push('<div class="rt-dialog-body">' + renderBlocks(d.__blocks, 'dialog') + '</div>');
  var btns = [];
  ['cancel', 'confirm'].forEach(function (which) {
    var b = d.__buttons[which];
    if (!b || b.name === '') return;
    var busy = !!b.__busy;
    var dis = busy || b.enabled === false || !!b.loading;
    btns.push('<button type="button" class="' + (which === 'confirm' ? 'dlg-confirm' : 'dlg-cancel') + '" data-act="dlg-btn" data-btn="' + which + '"' + (dis ? ' disabled' : '') + '>' + (busy ? '<span class="rt-spinner sm' + (which === 'confirm' ? ' light' : '') + '"></span> ' : '') + esc(b.name || (which === 'confirm' ? '确定' : '取消')) + '</button>');
  });
  if (btns.length) parts.push('<div class="rt-dialog-btns">' + btns.join('') + '</div>');
  parts.push('</div></div>');
  root.hidden = false;
  root.innerHTML = parts.join('');
  if (typeof d.__onShown === 'function' && !d.__shownFired) { d.__shownFired = true; try { var p = d.__onShown(); if (p && p.catch) p.catch(function () {}); } catch (e) { reportError(e); } }
}
async function onDialogButton(which) {
  var st = RT.dialog; if (!st) return;
  var d = st.d; var btn = d.__buttons[which]; if (!btn || btn.__busy) return;
  if (btn.enabled === false || btn.loading) return;
  var cb = btn.cb;
  if (typeof cb !== 'function') { closeDialog(d); return; }
  btn.__busy = true; renderDialog();
  try { await cb({ event: 'click' }); }
  catch (e) { reportError(e); showToast('操作失败：' + errText(e)); }
  finally {
    btn.__busy = false;
    if (RT.dialog && RT.dialog.d === d) renderDialog();
  }
}

/* ======================= block interaction ======================= */
function findBlockIn(list, id) {
  if (!list) return null;
  for (var i = 0; i < list.length; i++) {
    var b = list[i];
    if (!b) continue;
    if (b.id === id || b.__rid === id) return b;
    if (Array.isArray(b.items)) {
      for (var j = 0; j < b.items.length; j++) if (b.items[j] && b.items[j].id === id) return b.items[j];
    }
  }
  return null;
}
function findBlock(id, scope) {
  if (!id) return null;
  if (scope === 'dialog') return RT.dialog ? findBlockIn(RT.dialog.d.__blocks, id) : null;
  var item = currentItem(); if (!item) return null;
  var b = null;
  if (item.content) {
    b = findBlockIn(item.content.__blocks, id);
    if (!b && Array.isArray(item.content.actions)) {
      for (var i = 0; i < item.content.actions.length; i++) if (item.content.actions[i] && item.content.actions[i].id === id) return item.content.actions[i];
    }
  }
  if (!b && item.info && item.info.__blocks) b = findBlockIn(item.info.__blocks, id);
  if (!b && item.blocks) b = findBlockIn(item.blocks, id);
  return b;
}
function blockCtx(b) {
  var item = currentItem();
  var base = { id: b.id || blockKey(b), event: 'click', targetType: b.type, target: blockSnapshot(b), value: b.__value };
  if (item) {
    base.pageId = item.routeId || undefined;
    base.params = cloneJSON(item.params || {}) || {};
    if (item.content) base.content = blockSnapshot({ id: item.content.id, kind: item.content.kind, name: item.content.name });
  }
  return base;
}
function itemCtx(block, it, extra) {
  return Object.assign({ id: it.id || '', event: 'click', targetType: 'item', target: blockSnapshot(it) }, extra || {});
}
async function runClick(cb, ctx) {
  if (!cb) return;
  try {
    if (typeof cb === 'function') {
      var r = await cb(ctx || {});
      if (r && typeof r.run === 'function') await r.run();
    } else if (typeof cb.run === 'function') await cb.run();
  } catch (e) {
    reportError(e, 'click');
    showToast('操作失败：' + errText(e));
  }
}
function toggleSwitch(bid, scope) {
  var b = findBlock(bid, scope); if (!b) return;
  var prev = !!widgetVal(b); var next = !prev;
  b.__value = next;
  if (typeof b.persist === 'string') { try { lsSet(storagePrefix(''), b.persist, next); } catch (e) {} }
  rerenderForScope(scope);
  if (typeof b.onChange === 'function') {
    var ctx = blockCtx(b); ctx.event = 'change'; ctx.value = next; ctx.previousValue = prev; ctx.persist = b.persist;
    try { var p = b.onChange(ctx); if (p && p.catch) p.catch(function (e) { reportError(e, 'switch.onChange'); }); } catch (e) { reportError(e, 'switch.onChange'); }
  }
}
function tapChip(el, scope) {
  var bid = el.getAttribute('data-bid'); var idx = parseInt(el.getAttribute('data-i'), 10);
  var b = findBlock(bid, scope); if (!b) return;
  var opts = optionList(b.values); var opt = opts[idx]; if (!opt) return;
  var prev = widgetVal(b); var next;
  if (b.multiple) {
    var cur = Array.isArray(prev) ? prev.slice() : [];
    var i = cur.indexOf(opt.value);
    if (i === -1) cur.push(opt.value); else cur.splice(i, 1);
    next = opts.map(function (o) { return o.value; }).filter(function (v) { return cur.indexOf(v) !== -1; });
  } else next = opt.value;
  b.__value = next;
  if (typeof b.persist === 'string') { try { lsSet(storagePrefix(''), b.persist, cloneJSON(next)); } catch (e) {} }
  rerenderForScope(scope);
  if (typeof b.onChange === 'function') {
    var ctx = blockCtx(b); ctx.event = 'change'; ctx.value = cloneJSON(next); ctx.previousValue = cloneJSON(prev); ctx.persist = b.persist;
    try { var p = b.onChange(ctx); if (p && p.catch) p.catch(function (e) { reportError(e, 'select.onChange'); }); } catch (e) { reportError(e, 'select.onChange'); }
  }
}
function tapItem(el, scope) {
  var bid = el.getAttribute('data-bid'); var idx = parseInt(el.getAttribute('data-i'), 10);
  var b = findBlock(bid, scope); if (!b || !Array.isArray(b.items)) return;
  var it = b.items[idx]; if (!it) return;
  var ctx = itemCtx(b, it, { blockType: b.type });
  if (it.onClick) runClick(it.onClick, ctx);
}
function rerenderForScope(scope) {
  if (scope === 'dialog') renderDialog();
  else renderTop(true);
}
async function onActionClick(i) {
  var item = currentItem(); if (!item || !item.content) return;
  var actions = item.content.actions; var a = actions && actions[i]; if (!a || a.__busy) return;
  if (typeof a.onClick !== 'function' && !(a.onClick && typeof a.onClick.run === 'function')) return;
  a.__busy = true; renderTop(true);
  try { await runClick(a.onClick, { id: a.id, event: 'click', targetType: 'action', target: blockSnapshot(a), value: a.selected, content: blockSnapshot({ id: item.content.id, kind: item.content.kind, name: item.content.name }), params: cloneJSON(item.params || {}) || {} }); }
  finally { a.__busy = false; if (currentItem() === item) renderTop(true); }
}

/* ======================= DOM event wiring ======================= */
document.addEventListener('click', function (e) {
  var t = e.target;
  if (!t || !t.closest) return;
  var aLink = t.closest('a.md-a');
  if (aLink) { e.preventDefault(); openUrl(aLink.getAttribute('href')); return; }
  var scope = t.closest('#rtDialog') ? 'dialog' : 'page';
  var actEl = t.closest('[data-act]');
  var act = actEl ? actEl.getAttribute('data-act') : null;

  if (act === 'back') { backButton(); return; }
  if (act === 'exit') { closeApp(); return; }
  if (act === 'dialog-close') { if (RT.dialog && RT.dialog.d.__cancelable !== false) closeDialog(RT.dialog.d); return; }
  if (act === 'dlg-btn') { onDialogButton(actEl.getAttribute('data-btn')); return; }
  if (act === 'retry') { var ri = currentItem(); if (ri) { ri.error = null; loadAndRender(ri); } return; }
  if (act === 'switch') { toggleSwitch(actEl.getAttribute('data-bid'), scope); return; }
  if (act === 'chip') { tapChip(actEl, scope); return; }
  if (act === 'item') { tapItem(actEl, scope); return; }
  if (act === 'row-click') {
    var rb = findBlock(actEl.getAttribute('data-bid'), scope);
    if (rb && rb.onClick) runClick(rb.onClick, blockCtx(rb));
    return;
  }
  if (act === 'action') { onActionClick(parseInt(actEl.getAttribute('data-ai'), 10)); return; }
  if (act === 'info-click') {
    var ii = currentItem(); if (ii && ii.content) { var inf = arr(ii.content.info)[parseInt(actEl.getAttribute('data-ii'), 10)]; if (inf && inf.onClick) runClick(inf.onClick, { id: inf.id, event: 'click', targetType: 'info', target: blockSnapshot(inf) }); }
    return;
  }
  if (act === 'catalog') { openCatalogItem(actEl.getAttribute('data-line'), actEl.getAttribute('data-item')); return; }
  if (act === 'line') { var ln = actEl.getAttribute('data-line'); var ci = currentItem(); if (ci && ci.type === 'detail') { ci.detailLineId = ln; renderTop(true); } else switchLine(ln); return; }
  if (act === 'quality') { onQualityTap(parseInt(actEl.getAttribute('data-q'), 10)); return; }
  if (act === 'page-more') { loadMorePage(); return; }
  if (act === 'page-filter') { tapPageFilter(actEl); return; }
  if (act === 'search-submit') { submitSearch(); return; }
  if (act === 'searchfilter') { tapSearchFilter(actEl); return; }
  if (act === 'reader-prev') { stepReader(-1); return; }
  if (act === 'reader-next') { stepReader(1); return; }
  if (act === 'desc-toggle') { var di = currentItem(); if (di) { di.descOpen = !di.descOpen; renderTop(true); } return; }
  if (act === 'res-open') { var rs = currentItem(); if (rs && rs.content && rs.content.open && rs.content.open.onClick) runClick(rs.content.open.onClick, { id: rs.content.id, event: 'click', targetType: 'content', target: blockSnapshot(rs.content) }); return; }
  if (act === 'myspace-tab') { var mi = currentItem(); if (mi && mi.type === 'myspace') { mi.tab = actEl.getAttribute('data-tab') || 'history'; renderTop(true); } return; }

  var bEl = t.closest('[data-bid]');
  if (bEl) {
    var bid = bEl.getAttribute('data-bid');
    var b = findBlock(bid, scope);
    if (b && b.onClick) runClick(b.onClick, blockCtx(b));
  }
});
document.addEventListener('input', function (e) {
  var t = e.target; if (!t) return;
  if (t.id === 'sInput') { var it = currentItem(); if (it) it.keywordDraft = t.value; return; }
  if (t.classList && t.classList.contains('b-input')) {
    var scope = t.closest('#rtDialog') ? 'dialog' : 'page';
    var b = findBlock(t.getAttribute('data-bid'), scope); if (!b) return;
    b.__text = t.value;
    if (typeof b.onChange === 'function') {
      var ctx = Object.assign(blockCtx(b), { event: 'change', value: t.value });
      try { var p = b.onChange(ctx); if (p && p.catch) p.catch(function (er) { reportError(er, 'input.onChange'); }); } catch (er) { reportError(er, 'input.onChange'); }
    }
  }
});
document.addEventListener('keydown', function (e) {
  var t = e.target; if (!t) return;
  if (e.key !== 'Enter') return;
  if (t.id === 'sInput') { e.preventDefault(); submitSearch(); return; }
  if (t.classList && t.classList.contains('b-input') && t.tagName === 'INPUT') {
    var scope = t.closest('#rtDialog') ? 'dialog' : 'page';
    var b = findBlock(t.getAttribute('data-bid'), scope); if (!b || typeof b.onSubmit !== 'function') return;
    var ctx = Object.assign(blockCtx(b), { event: 'submit', value: t.value });
    try { var p = b.onSubmit(ctx); if (p && p.catch) p.catch(function (er) { reportError(er, 'input.onSubmit'); }); } catch (er) { reportError(er, 'input.onSubmit'); }
  }
});

/* ======================= database & boot ======================= */
function openSpaceDB() {
  return new Promise(function (resolve, reject) {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB 不可用')); return; }
    var req;
    try { req = indexedDB.open('space-kodet-db', 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = function () { var d = req.result; if (!d.objectStoreNames.contains('apps')) d.createObjectStore('apps', { keyPath: 'id' }); };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
  });
}
function dbGetApp(id) {
  return openSpaceDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction('apps', 'readonly');
      var req = tx.objectStore('apps').get(id);
      req.onsuccess = function () { resolve(req.result || null); };
      req.onerror = function () { reject(req.error || new Error('读取应用失败')); };
    });
  });
}
function fatalUi(title, msg, detail) {
  var view = $('#rtView');
  var tb = $('#rtBack'); if (tb) tb.innerHTML = ICON_X;
  $('#rtTitle').textContent = title || 'Space';
  $('#rtSub').textContent = '';
  if (view) view.innerHTML = '<div class="rt-center"><div class="rt-err-title">' + esc(title || '无法打开') + '</div><div class="rt-err-msg">' + esc(msg || '') + '</div>' +
    (detail ? '<details style="max-width:100%"><summary class="rt-muted" style="cursor:pointer">错误详情</summary><div class="rt-err-stack">' + esc(String(detail).slice(0, 2000)) + '</div></details>' : '') +
    '<div class="rt-btn-row"><button type="button" class="rt-btn primary" data-act="exit">返回 Space</button></div></div>';
}

async function boot() {
  var qs = {};
  try { location.search.replace(/^\?/, '').split('&').forEach(function (kv) { if (!kv) return; var p = kv.split('='); qs[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); }); } catch (e) {}
  var appId = qs.id || '';
  RT.appId = appId;
  var tb = $('#rtBack'); if (tb) tb.innerHTML = ICON_X;
  if (!appId) { fatalUi('缺少应用', '没有指定要打开的 .kod 应用 ID'); return; }
  $('#rtTitle').textContent = 'Space';
  $('#rtView').innerHTML = '<div class="rt-center"><span class="rt-spinner"></span><div class="rt-muted">正在启动应用…</div></div>';

  var record;
  try { record = await dbGetApp(appId); }
  catch (e) { fatalUi('读取应用失败', errText(e), e && e.stack); return; }
  if (!record) { fatalUi('应用不存在', 'Space 里找不到这个应用，可能已经被卸载。'); return; }

  RT.record = record;
  RT.manifest = record.manifest || {};
  RT.appName = record.name || RT.manifest.name || 'Space';
  document.title = RT.appName;
  // files: record.files = [{path,size,data}]
  RT.files = {}; RT.filePathMap = {};
  arr(record.files).forEach(function (f) {
    if (!f || !f.path) return;
    var bytes;
    if (f.data instanceof Uint8Array) bytes = f.data;
    else if (f.data instanceof ArrayBuffer) bytes = new Uint8Array(f.data);
    else if (f.data && typeof f.data === 'object' && typeof f.data.buffer === 'object') bytes = new Uint8Array(f.data.buffer, f.data.byteOffset || 0, f.data.byteLength);
    else if (typeof f.data === 'string') { try { bytes = new TextEncoder().encode(f.data); } catch (e) { bytes = null; } }
    if (!bytes) return;
    RT.files[f.path] = bytes;
  });

  appState = {
    app: null, routes: new Map(), routeOrder: [], apiFns: new Map(), fnIds: new Map(),
    searchFilters: [],
    hooks: { init: null, open: null, show: null, ready: null, hide: null, dispose: null, error: null }
  };
  window.__KODET_SDK__ = { '@kodet/core': buildCoreSDK(), '@kodet/content': buildContentSDK() };

  try {
    var entry = normPath(RT.manifest.runtime && RT.manifest.runtime.entry ? RT.manifest.runtime.entry : '');
    if (!entry || !RT.files[entry]) throw new Error('manifest.json 的 runtime.entry 指向的入口文件不存在：' + (entry || '(未填写)'));
    var entryUrl = await loadPackageModule(entry);
    await import(entryUrl);
    // allow trailing microtasks to settle (some apps register routes at the end of evaluation)
    await new Promise(function (r) { setTimeout(r, 30); });
  } catch (e) {
    reportError(e, 'boot');
    fatalUi('应用启动失败', errText(e), e && e.stack ? e.stack : '');
    return;
  }
  if (!appState.app) {
    fatalUi('应用启动失败', '入口模块执行完了，但没有调用 defineApp() 注册应用。');
    return;
  }
  var app = appState.app;
  try {
    if (typeof appState.hooks.init === 'function') {
      await appState.hooks.init(Object.freeze({ config: app.config, manifest: app.manifest }));
    }
  } catch (e) {
    reportError(e, 'onInit');
    fatalUi('应用初始化失败', errText(e), e && e.stack ? e.stack : '');
    return;
  }
  // optional hooks: onOpen / onShow / onReady
  try { if (typeof appState.hooks.open === 'function') { var po = appState.hooks.open(Object.freeze({ kind: 'launch' })); if (po && po.catch) po.catch(function (e) { reportError(e, 'onOpen'); }); } } catch (e) { reportError(e, 'onOpen'); }
  try { if (typeof appState.hooks.show === 'function') { var ps = appState.hooks.show(); if (ps && ps.catch) ps.catch(function (e) { reportError(e, 'onShow'); }); } } catch (e) { reportError(e, 'onShow'); }

  // choose initial page
  var firstRoute = null, initialRoute = null;
  for (var i = 0; i < appState.routeOrder.length; i++) {
    var r = appState.routes.get(appState.routeOrder[i]);
    if (!r) continue;
    if (!firstRoute) firstRoute = r;
    if (r.type === 'home' && r.initial) { initialRoute = r; break; }
  }
  if (!initialRoute) {
    for (var j = 0; j < appState.routeOrder.length; j++) { var r2 = appState.routes.get(appState.routeOrder[j]); if (r2 && r2.type === 'home') { initialRoute = r2; break; } }
  }
  if (!initialRoute) initialRoute = firstRoute;
  if (!initialRoute) {
    fatalUi('没有可用页面', '应用没有声明任何首页或页面（app.home / app.search / app.page）。');
    return;
  }
  RT.booted = true;
  try { history.replaceState({ kd: 1 }, ''); } catch (e) {}
  var item = { type: initialRoute.type, routeId: initialRoute.id, params: {}, keyword: '', filters: {} };
  RT.stack = [item];
  if (item.__iid === undefined) item.__iid = uid();
  loadAndRender(item).then(function () {
    try { if (typeof appState.hooks.ready === 'function') { var pr = appState.hooks.ready(); if (pr && pr.catch) pr.catch(function (e) { reportError(e, 'onReady'); }); } } catch (e) { reportError(e, 'onReady'); }
  });
}

/* expose for tests & native back handling */
window.KodetRuntime = {
  state: RT,
  boot: boot,
  openApp: function (id) { location.href = 'runtime.html?id=' + encodeURIComponent(id); },
  handleBack: function () {
    if (RT.dialog && RT.dialog.d && typeof RT.dialog.d.close === 'function') { try { RT.dialog.d.close(); return true; } catch (e) {} }
    backButton(); return true;
  }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { boot(); });
else boot();

})();