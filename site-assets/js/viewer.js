/* =========================================================
   Source viewer: browses the project repositories live from GitHub.

   Security: every byte fetched from GitHub/jsDelivr is untrusted.
   It reaches the DOM only through textContent, createTextNode and
   attribute values built from validated https URLs. No innerHTML,
   no eval, no inline handlers. Highlighting classes come from the
   fixed token names below, never from fetched data.
   ========================================================= */
(function () {
  'use strict';

  const SOURCE_REPOS = [
    { id: 'save-editor', name: 'Save Editor', owner: 'RifaiV', repo: 'roadcraft-save-editor', branch: 'main' },
    { id: 'pak-editor', name: 'Pak Editor', owner: 'RifaiV', repo: 'roadcraft-pak-editor', branch: 'main' },
  ];

  const API = 'https://api.github.com';
  const RAW = 'https://raw.githubusercontent.com';
  const CDN = 'https://cdn.jsdelivr.net/gh';
  const CDN_DATA = 'https://data.jsdelivr.com/v1/packages/gh';
  const GH = 'https://github.com';
  const MAX_PREVIEW = 1024 * 1024;   // bytes
  const CHUNK_AFTER = 5000;          // render in chunks above this many lines
  const CHUNK_LINES = 1500;
  const MAX_TABS = 8;
  const MISSING_TTL = 15 * 60 * 1000;
  const FRESH_TTL = 10 * 60 * 1000;     // reuse a cached tree/commit this long without asking
  const LS = 'rcsv:v2:';
  const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const $ = (id) => document.getElementById(id);
  const root = $('cv');
  const section = $('source');
  if (!root || !section || !window.fetch) return;

  const el = {
    repos: $('cvRepos'), repoPath: $('cvRepoPath'), repoLink: $('cvRepoLink'), branch: $('cvBranch'),
    commit: $('cvCommit'), commitSha: $('cvCommitSha'), commitMsg: $('cvCommitMsg'),
    quickBtn: $('cvQuickBtn'), quickKbd: $('cvQuickKbd'),
    statFiles: $('cvStatFiles'), statSize: $('cvStatSize'), statPy: $('cvStatPy'), statUpdated: $('cvStatUpdated'),
    langBar: $('cvLangBar'), langKey: $('cvLangKey'),
    body: $('cvBody'), side: root.querySelector('.cv-side'), main: root.querySelector('.cv-main'),
    treeCount: $('cvTreeCount'), filter: $('cvFilter'), tree: $('cvTree'), select: $('cvSelect'),
    tabs: $('cvTabs'), crumbs: $('cvCrumbs'),
    preview: $('cvPreview'), wrap: $('cvWrap'), copy: $('cvCopy'), copyLabel: $('cvCopyLabel'),
    download: $('cvDownload'), raw: $('cvRaw'), github: $('cvGithub'), view: $('cvView'),
    closed: $('cvClosed'), closedTag: $('cvClosedTag'), closedTitle: $('cvClosedTitle'),
    closedText: $('cvClosedText'), closedLink: $('cvClosedLink'), retry: $('cvRetry'),
    stSource: $('cvStSource'), stBranch: $('cvStBranch'), stSel: $('cvStSel'), stLang: $('cvStLang'),
    stLines: $('cvStLines'), stSize: $('cvStSize'), stEnc: $('cvStEnc'), live: $('cvLive'),
    quick: $('cvQuick'), quickInput: $('cvQuickInput'), quickList: $('cvQuickList'),
  };

  /* ---------- Small DOM helpers (text only) ---------- */
  function h(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  const SVGNS = 'http://www.w3.org/2000/svg';
  function icon(id, cls) {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    if (cls) s.setAttribute('class', cls);
    const u = document.createElementNS(SVGNS, 'use');
    u.setAttribute('href', '#' + id);
    s.appendChild(u);
    return s;
  }
  function extLink(href, text, cls) {
    const a = h('a', cls || 'btn btn-ghost', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  function announce(msg) { el.live.textContent = ''; setTimeout(() => { el.live.textContent = msg; }, 30); }

  /* ---------- Storage ---------- */
  function lsGet(k) {
    try { const v = localStorage.getItem(LS + k); return v ? JSON.parse(v) : null; } catch (e) { return null; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) { /* storage full or disabled */ }
  }

  /* ---------- URLs ---------- */
  const encPath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
  const rawUrl = (c, p) => `${RAW}/${c.owner}/${c.repo}/${encPath(c.branch)}/${encPath(p)}`;
  const cdnUrl = (c, p) => `${CDN}/${c.owner}/${c.repo}@${encPath(c.branch)}/${encPath(p)}`;
  const repoUrl = (c) => `${GH}/${c.owner}/${c.repo}`;
  const treeUrl = (c, p) => `${repoUrl(c)}/tree/${encPath(c.branch)}${p ? '/' + encPath(p) : ''}`;
  const lineFrag = (sel) => (sel ? `#L${sel[0]}` + (sel[1] !== sel[0] ? `-L${sel[1]}` : '') : '');
  const blobUrl = (c, p, sel) => `${repoUrl(c)}/blob/${encPath(c.branch)}/${encPath(p)}${lineFrag(sel)}`;

  /* ---------- Formatting ---------- */
  function fmtBytes(n) {
    if (!(n >= 0)) return '\u2013';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  const fmtInt = (n) => Number(n).toLocaleString('en-US');
  function relTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const s = (d.getTime() - Date.now()) / 1000;
    const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
    try {
      const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
      for (const [u, sec] of units) if (Math.abs(s) >= sec) return rtf.format(Math.round(s / sec), u);
      return 'just now';
    } catch (e) { return d.toISOString().slice(0, 10); }
  }
  const basename = (p) => p.slice(p.lastIndexOf('/') + 1);
  const dirname = (p) => (p.lastIndexOf('/') < 0 ? '' : p.slice(0, p.lastIndexOf('/')));

  /* ---------- File kinds and languages ---------- */
  const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'svg', 'bmp', 'avif']);
  const BIN_EXT = new Set(['exe', 'dll', 'pyd', 'pyc', 'pyo', 'so', 'dylib', 'zip', '7z', 'rar', 'gz', 'tgz', 'tar', 'bz2', 'xz',
    'pak', 'bin', 'dat', 'pdf', 'ttf', 'otf', 'woff', 'woff2', 'eot', 'mp3', 'wav', 'ogg', 'flac', 'mp4', 'mov', 'avi', 'webm',
    'psd', 'blend', 'fbx', 'dds', 'tga', 'db', 'sqlite', 'bak', 'icns', 'jar', 'class', 'msi']);
  const LANGS = {
    python: { name: 'Python', color: '#f0b800' },
    json: { name: 'JSON', color: '#e0a84a' },
    markdown: { name: 'Markdown', color: '#8fb4d8' },
    yaml: { name: 'YAML', color: '#ee8fae' },
    ini: { name: 'INI', color: '#70d1c4' },
    batch: { name: 'Batchfile', color: '#a6d189' },
    html: { name: 'HTML', color: '#f08c7a' },
    css: { name: 'CSS', color: '#c6a7f2' },
    js: { name: 'JavaScript', color: '#e8d44d' },
    gitignore: { name: 'Ignore list', color: '#9aa2ab' },
    text: { name: 'Plain text', color: '#6b737b' },
  };
  const EXT_LANG = {
    py: 'python', pyw: 'python', pyi: 'python', spec: 'python',
    json: 'json', jsonc: 'json', geojson: 'json',
    md: 'markdown', markdown: 'markdown',
    yml: 'yaml', yaml: 'yaml',
    ini: 'ini', cfg: 'ini', conf: 'ini', toml: 'ini', properties: 'ini', editorconfig: 'ini',
    bat: 'batch', cmd: 'batch',
    html: 'html', htm: 'html', xml: 'html', ui: 'html', qrc: 'html',
    css: 'css', qss: 'css',
    js: 'js', mjs: 'js', cjs: 'js', ts: 'js',
    gitignore: 'gitignore', gitattributes: 'gitignore', dockerignore: 'gitignore',
  };
  function extOf(path) {
    const name = basename(path).toLowerCase();
    const dot = name.lastIndexOf('.');
    return dot < 0 ? '' : name.slice(dot + 1);
  }
  function langOf(path) { return EXT_LANG[extOf(path)] || 'text'; }
  function kindOf(path) {
    const e = extOf(path);
    if (IMG_EXT.has(e)) return 'image';
    if (BIN_EXT.has(e)) return 'binary';
    return 'text';
  }
  function iconFor(path) {
    const e = extOf(path);
    const k = kindOf(path);
    if (k === 'image') return ['cvi-img', 'fi-img'];
    if (k === 'binary') return ['cvi-bin', 'fi-bin'];
    switch (langOf(path)) {
      case 'python': return ['cvi-py', 'fi-py'];
      case 'markdown': return ['cvi-md', 'fi-md'];
      case 'json': return ['cvi-json', 'fi-json'];
      case 'yaml': case 'ini': return ['cvi-cfg', 'fi-cfg'];
      case 'batch': return ['cvi-term', 'fi-term'];
      case 'html': case 'css': case 'js': return ['cvi-code', 'fi-code'];
      case 'gitignore': return ['cvi-git', 'fi-git'];
      default: return [e === 'txt' || e === '' ? 'cvi-text' : 'cvi-file', 'fi'];
    }
  }

  /* ---------- Tokeniser engine ----------
     A lexer is a list of [regex source, class | classifier fn]. All sources are
     joined into one sticky regex; the first matching group decides the class.
     Output: [[className|null, text], ...] covering the input exactly. */
  function makeLexer(rules, flags) {
    const re = new RegExp(rules.map((r) => '(' + r[0] + ')').join('|') + '|([\\s\\S])', 'y' + (flags || ''));
    const n = rules.length;
    return function lex(src, state) {
      state = state || {};
      const out = [];
      let plain = '';
      let m;
      re.lastIndex = 0;
      while (re.lastIndex < src.length && (m = re.exec(src)) !== null) {
        const text = m[0];
        if (!text) { plain += src[re.lastIndex]; re.lastIndex++; continue; }
        let k = 1;
        while (k <= n && m[k] === undefined) k++;
        let cls = k <= n ? rules[k - 1][1] : null;
        if (typeof cls === 'function') cls = cls(text, state, src, re.lastIndex);
        if (cls) {
          if (plain) { out.push([null, plain]); plain = ''; }
          out.push([cls, text]);
        } else {
          plain += text;
        }
      }
      if (plain) out.push([null, plain]);
      return out;
    };
  }
  const words = (s) => new Set(s.split(/\s+/).filter(Boolean));
  function nextNonSpace(src, i) { while (src[i] === ' ' || src[i] === '\t') i++; return src[i]; }

  /* ---------- Python ---------- */
  const PY_KW = words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield');
  const PY_CON = words('True False None NotImplemented Ellipsis __name__ __file__ __doc__ __all__');
  const PY_BI = words('abs all any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip __import__ ' +
    'BaseException Exception ArithmeticError AssertionError AttributeError EOFError FileExistsError FileNotFoundError ImportError IndexError KeyError KeyboardInterrupt LookupError MemoryError ModuleNotFoundError NameError NotImplementedError OSError IOError OverflowError PermissionError RecursionError RuntimeError StopIteration SyntaxError SystemExit TimeoutError TypeError UnicodeDecodeError UnicodeEncodeError ValueError ZeroDivisionError Warning UserWarning DeprecationWarning');
  const PY_PRE = '(?:[rRbBuUfF]{1,2})?';
  function pyIdent(text, st, src, end) {
    if (st.expect) { const e = st.expect; st.expect = null; return e; }
    if (PY_CON.has(text)) return 't-con';
    if (PY_KW.has(text)) {
      if (text === 'def') st.expect = 't-fn';
      else if (text === 'class') st.expect = 't-ty';
      return 't-kw';
    }
    if (text === 'self' || text === 'cls') return 't-self';
    const prev = src[end - text.length - 1];
    if (prev !== '.' && PY_BI.has(text)) return 't-bi';
    if (/^[A-Z][A-Z0-9_]{2,}$/.test(text)) return 't-con';
    if (/^[A-Z]/.test(text) && /[a-z]/.test(text)) return 't-ty';
    if (nextNonSpace(src, end) === '(') return 't-call';
    return null;
  }
  function pyDecorator(text, st, src, end) {
    let i = end - text.length - 1;
    while (i >= 0 && (src[i] === ' ' || src[i] === '\t')) i--;
    return i < 0 || src[i] === '\n' ? 't-dec' : 't-op';
  }
  const lexPython = makeLexer([
    [/#[^\n]*/.source, 't-cmt'],
    [PY_PRE + /(?:"""(?:[^"\\]|\\[\s\S]|"(?!""))*(?:"""|$)|'''(?:[^'\\]|\\[\s\S]|'(?!''))*(?:'''|$))/.source, 't-str'],
    [PY_PRE + /(?:"(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?)/.source, 't-str'],
    [/@[A-Za-z_][\w.]*/.source, pyDecorator],
    [/(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[jJ]?)/.source, 't-num'],
    [/[A-Za-z_\u00C0-\uFFFF][\w\u00C0-\uFFFF]*/.source, pyIdent],
    [/\s+/.source, null],
    [/->|:=|\*\*=?|\/\/=?|<<=?|>>=?|[-+*/%&|^~<>!=]=?/.source, 't-op'],
    [/[()[\]{},.:;]/.source, 't-pun'],
  ]);

  /* ---------- JSON ---------- */
  const lexJSON = makeLexer([
    [/"(?:[^"\\\n]|\\.)*"?/.source, (t, s, src, end) => (nextNonSpace(src, end) === ':' ? 't-key' : 't-str')],
    [/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.source, 't-num'],
    [/\b(?:true|false|null)\b/.source, 't-con'],
    [/\s+/.source, null],
    [/[{}[\],:]/.source, 't-pun'],
  ]);

  /* ---------- Markdown (source view) ---------- */
  const lexMarkdown = makeLexer([
    [/^[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?(?:^[ \t]*(?:```|~~~)[ \t]*$|(?![\s\S]))/.source, 't-code'],
    [/^#{1,6}[ \t][^\n]*/.source, 't-h'],
    [/^[ \t]*>[^\n]*/.source, 't-cmt'],
    [/^(?:[-*_][ \t]*){3,}$/.source, 't-pun'],
    [/^[ \t]*(?:[-*+]|\d+[.)])(?=[ \t])/.source, 't-kw'],
    [/<!--[\s\S]*?(?:-->|(?![\s\S]))/.source, 't-cmt'],
    [/`[^`\n]+`/.source, 't-code'],
    [/!?\[[^\]\n]*\]\([^)\n]*\)/.source, 't-link'],
    [/\*\*[^*\n]+\*\*|__[^_\n]+__/.source, 't-b'],
    [/(?<![\w*])\*[^*\s][^*\n]*\*(?!\*)|(?<!\w)_[^_\s][^_\n]*_(?!\w)/.source, 't-i'],
    [/<\/?[A-Za-z][^>\n]*>/.source, 't-tag'],
    [/\|/.source, 't-pun'],
    [/[A-Za-z0-9\u00C0-\uFFFF]+|\s+/.source, null],
  ], 'm');

  /* ---------- YAML ---------- */
  const lexYAML = makeLexer([
    [/(?:^|(?<=[ \t]))#[^\n]*/.source, 't-cmt'],
    [/^(?:---|\.\.\.)[ \t]*$/.source, 't-pun'],
    [/[^\s:#'"\-[\]{},&*!|>][^:\n#]*?(?=:(?:[ \t]|$))/.source, 't-key'],
    [/"(?:[^"\\\n]|\\.)*"?|'(?:[^'\n]|'')*'?/.source, 't-str'],
    [/[&*][\w-]+|![\w!-]*/.source, 't-ty'],
    [/\b(?:true|false|yes|no|on|off|null)\b|~/.source, 't-con'],
    [/-?\b\d+(?:\.\d+)?\b/.source, 't-num'],
    [/[:\-|>[\]{},?]/.source, 't-pun'],
    [/[A-Za-z0-9_]+|\s+/.source, null],
  ], 'm');

  /* ---------- INI / CFG / TOML ---------- */
  const lexINI = makeLexer([
    [/^[ \t]*[;#][^\n]*/.source, 't-cmt'],
    [/^[ \t]*\[[^\]\n]*\]/.source, 't-ty'],
    [/^[ \t]*[^=:\s[;#][^=:\n]*?(?=[ \t]*[=:])/.source, 't-key'],
    [/"(?:[^"\\\n]|\\.)*"?|'[^'\n]*'?/.source, 't-str'],
    [/\b(?:true|false|yes|no|on|off)\b/.source, 't-con'],
    [/-?\b\d+(?:\.\d+)?\b/.source, 't-num'],
    [/[=:]/.source, 't-op'],
    [/[A-Za-z0-9_]+|\s+/.source, null],
  ], 'mi');

  /* ---------- Batch (.bat / .cmd) ---------- */
  const lexBatch = makeLexer([
    [/^[ \t]*@?rem(?:[ \t][^\n]*)?$|^[ \t]*::[^\n]*/.source, 't-cmt'],
    [/^[ \t]*:[^\s:][^\n]*/.source, 't-fn'],
    [/%%~?[A-Za-z]|%~[a-z]*\d|%[^%\s]+%|![^!\s]+!/.source, 't-var'],
    [/"[^"\n]*"?/.source, 't-str'],
    [/\b(?:echo|off|on|set|setlocal|endlocal|enabledelayedexpansion|if|else|not|exist|defined|errorlevel|goto|call|for|in|do|exit|pushd|popd|cd|chdir|shift|start|title|pause|cls|del|erase|copy|xcopy|move|ren|mkdir|md|rd|rmdir|type|choice|equ|neq|lss|leq|gtr|geq|nul|where|timeout)\b/.source, 't-kw'],
    [/\b\d+\b/.source, 't-num'],
    [/[@|&<>()=]/.source, 't-op'],
    [/[A-Za-z0-9_]+|\s+/.source, null],
  ], 'mi');

  /* ---------- CSS ---------- */
  const lexCSS = makeLexer([
    [/\/\*[\s\S]*?(?:\*\/|(?![\s\S]))/.source, 't-cmt'],
    [/"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?/.source, 't-str'],
    [/@[\w-]+/.source, 't-kw'],
    [/#[\da-fA-F]{3,8}\b/.source, (t, s) => (s.depth > 0 ? 't-num' : 't-ty')],
    [/#[\w-]+|\.[A-Za-z_-][\w-]*/.source, (t, s) => (s.depth > 0 ? null : 't-ty')],
    [/-?(?:\d*\.)?\d+(?:%|[A-Za-z]+)?/.source, 't-num'],
    [/--[\w-]+|[A-Za-z-][\w-]*(?=\s*:(?!:))/.source, (t, s) => (s.depth > 0 ? 't-key' : (t.startsWith('--') ? 't-var' : 't-tag'))],
    [/!important/.source, 't-kw'],
    [/\{/.source, (t, s) => { s.depth = (s.depth || 0) + 1; return 't-pun'; }],
    [/\}/.source, (t, s) => { s.depth = Math.max(0, (s.depth || 0) - 1); return 't-pun'; }],
    [/::?[\w-]+/.source, (t, s) => (s.depth > 0 ? null : 't-attr')],
    [/[A-Za-z_-][\w-]*/.source, (t, s) => (s.depth > 0 ? null : 't-tag')],
    [/[;:,>+~()[\]=*]/.source, 't-pun'],
    [/\s+/.source, null],
  ]);

  /* ---------- JavaScript ---------- */
  const JS_KW = words('break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new of return static super switch throw try typeof var void while with yield async await get set from as');
  const JS_CON = words('true false null undefined NaN Infinity');
  const JS_BI = words('console window document globalThis Math JSON Object Array Promise Number String Boolean Map Set WeakMap Date RegExp Error TypeError Symbol fetch localStorage navigator location history setTimeout clearTimeout setInterval requestAnimationFrame URL Intl');
  function jsIdent(text, st, src, end) {
    if (st.expect) { const e = st.expect; st.expect = null; return e; }
    if (text === 'this') return 't-self';
    if (JS_CON.has(text)) return 't-con';
    if (JS_KW.has(text)) {
      if (text === 'function') st.expect = 't-fn';
      else if (text === 'class') st.expect = 't-ty';
      return 't-kw';
    }
    const prev = src[end - text.length - 1];
    if (prev !== '.' && JS_BI.has(text)) return 't-bi';
    if (nextNonSpace(src, end) === '(') return 't-call';
    return null;
  }
  const lexJS = makeLexer([
    [/\/\/[^\n]*/.source, 't-cmt'],
    [/\/\*[\s\S]*?(?:\*\/|(?![\s\S]))/.source, 't-cmt'],
    [/`(?:[^`\\]|\\[\s\S])*`?/.source, 't-str'],
    [/"(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?/.source, 't-str'],
    [/(?:0[xX][\da-fA-F_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?n?)/.source, 't-num'],
    [/[A-Za-z_$\u00C0-\uFFFF][\w$\u00C0-\uFFFF]*/.source, jsIdent],
    [/\s+/.source, null],
    [/=>|\.\.\.|[-+*/%&|^~<>!=?:]+/.source, 't-op'],
    [/[()[\]{},.;]/.source, 't-pun'],
  ]);

  /* ---------- HTML / XML (tags, attributes, embedded <script>/<style>) ---------- */
  const lexAttrs = makeLexer([
    [/"[^"]*"?|'[^']*'?/.source, 't-str'],
    [/=/.source, 't-op'],
    [/[^\s=>"'/]+/.source, 't-attr'],
    [/\s+/.source, null],
  ]);
  function lexHTML(src) {
    const out = [];
    const re = /<!--[\s\S]*?(?:-->|$)|<![^>]*>?|<\?[\s\S]*?(?:\?>|$)|<\/?[A-Za-z][\w:.-]*|&#?\w+;/g;
    let last = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) out.push([null, src.slice(last, m.index)]);
      const t = m[0];
      if (t.startsWith('<!--')) { out.push(['t-cmt', t]); last = re.lastIndex; continue; }
      if (t.startsWith('<!') || t.startsWith('<?')) { out.push(['t-kw', t]); last = re.lastIndex; continue; }
      if (t[0] === '&') { out.push(['t-con', t]); last = re.lastIndex; continue; }
      out.push(['t-tag', t]);
      // attributes until the closing '>' (quotes may contain '>')
      let i = re.lastIndex;
      let q = null;
      while (i < src.length) {
        const c = src[i];
        if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
        i++;
      }
      let attrEnd = i;
      if (src[i - 1] === '/' && i < src.length) attrEnd = i - 1;
      if (attrEnd > re.lastIndex) out.push(...lexAttrs(src.slice(re.lastIndex, attrEnd)));
      if (i < src.length) { out.push(['t-tag', src.slice(attrEnd, i + 1)]); i++; }
      last = i;
      re.lastIndex = i;
      const name = t.slice(1).toLowerCase();
      if (name === 'script' || name === 'style') {
        const close = src.toLowerCase().indexOf('</' + name, i);
        const stop = close < 0 ? src.length : close;
        if (stop > i) out.push(...(name === 'script' ? lexJS : lexCSS)(src.slice(i, stop)));
        last = stop;
        re.lastIndex = stop;
      }
    }
    if (last < src.length) out.push([null, src.slice(last)]);
    return out;
  }

  /* ---------- .gitignore ---------- */
  const lexIgnore = makeLexer([
    [/^[ \t]*#[^\n]*/.source, 't-cmt'],
    [/^!/.source, 't-kw'],
    [/\*\*|[*?]+/.source, 't-op'],
    [/\[[^\]\n]*\]/.source, 't-attr'],
    [/\//.source, 't-pun'],
    [/[^\s*?/[!#]+|\s+|[!#]/.source, null],
  ], 'm');

  const LEXERS = {
    python: lexPython, json: lexJSON, markdown: lexMarkdown, yaml: lexYAML, ini: lexINI,
    batch: lexBatch, html: lexHTML, css: lexCSS, js: lexJS, gitignore: lexIgnore,
  };
  const FENCE_LANG = {
    python: 'python', py: 'python', json: 'json', bash: 'text', sh: 'text', shell: 'text', console: 'text',
    bat: 'batch', batch: 'batch', cmd: 'batch', powershell: 'text', ps1: 'text', yaml: 'yaml', yml: 'yaml',
    ini: 'ini', toml: 'ini', html: 'html', xml: 'html', css: 'css', js: 'js', javascript: 'js', md: 'markdown', markdown: 'markdown',
  };
  function tokenize(lang, text) {
    const lex = LEXERS[lang];
    if (!lex) return [[null, text]];
    try { return lex(text, {}); } catch (e) { return [[null, text]]; }
  }

  /* Split tokens into lines. A trailing newline does not start an extra line
     (same rule as GitHub's line count). */
  function toLines(tokens, text) {
    const lines = [[]];
    for (const tk of tokens) {
      const t = tk[1];
      if (t.indexOf('\n') < 0) { lines[lines.length - 1].push(tk); continue; }
      const parts = t.split('\n');
      for (let i = 0; i < parts.length; i++) {
        if (i > 0) lines.push([]);
        if (parts[i]) lines[lines.length - 1].push([tk[0], parts[i]]);
      }
    }
    if (lines.length > 1 && text.endsWith('\n')) lines.pop();
    return lines;
  }

  /* ---------- Markdown preview: a small safe renderer that builds DOM nodes ---------- */
  const LIST_RE = /^( *)([-*+]|\d{1,9}[.)])( +|$)/;
  const FENCE_RE = /^ *(`{3,}|~{3,})\s*([\w+#.-]*)/;
  const TABLE_SEP_RE = /^ *\|? *:?-{3,}:? *(\| *:?-{3,}:? *)*\|? *$/;
  function isTableStart(lines, i, end) {
    return i + 1 < end && lines[i].indexOf('|') >= 0 && TABLE_SEP_RE.test(lines[i + 1]);
  }
  function isBlockStart(lines, i, end) {
    const l = lines[i];
    return FENCE_RE.test(l) || /^#{1,6}\s/.test(l) || /^ *>/.test(l) || LIST_RE.test(l) ||
      /^ *([-*_])( *\1){2,} *$/.test(l) || isTableStart(lines, i, end);
  }
  function splitRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  }

  function mdBlocks(lines, start, end, parent, ctx) {
    let i = start;
    while (i < end) {
      const line = lines[i];
      let m;
      if (/^\s*$/.test(line)) { i++; continue; }
      if ((m = FENCE_RE.exec(line))) {
        const fence = m[1];
        const closeRe = new RegExp('^ *' + (fence[0] === '`' ? '`' : '~') + '{' + fence.length + ',}\\s*$');
        const body = [];
        i++;
        while (i < end && !closeRe.test(lines[i])) { body.push(lines[i]); i++; }
        i++;
        const pre = h('pre');
        const code = h('code');
        const lang = FENCE_LANG[(m[2] || '').toLowerCase()] || 'text';
        appendTokens(code, tokenize(lang, body.join('\n')));
        pre.appendChild(code);
        parent.appendChild(pre);
        continue;
      }
      if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
        const level = m[1].length;
        const hx = h('h' + Math.min(6, level + 2), 'md-h' + level);
        mdInline(m[2], hx, ctx);
        parent.appendChild(hx);
        i++;
        continue;
      }
      if (/^ *([-*_])( *\1){2,} *$/.test(line)) { parent.appendChild(h('hr')); i++; continue; }
      if (/^ *>/.test(line)) {
        const inner = [];
        while (i < end && /^ *>/.test(lines[i])) { inner.push(lines[i].replace(/^ *> ?/, '')); i++; }
        const bq = h('blockquote');
        mdBlocks(inner, 0, inner.length, bq, ctx);
        parent.appendChild(bq);
        continue;
      }
      if (isTableStart(lines, i, end)) { i = mdTable(lines, i, end, parent, ctx); continue; }
      if (LIST_RE.test(line)) { i = mdList(lines, i, end, parent, ctx); continue; }
      const buf = [line.trim()];
      i++;
      while (i < end && !/^\s*$/.test(lines[i]) && !isBlockStart(lines, i, end)) { buf.push(lines[i].trim()); i++; }
      const p = h('p');
      mdInline(buf.join(' '), p, ctx);
      parent.appendChild(p);
    }
  }

  function mdList(lines, i, end, parent, ctx) {
    const first = LIST_RE.exec(lines[i]);
    const indent = first[1].length;
    const ordered = /\d/.test(first[2]);
    const list = h(ordered ? 'ol' : 'ul');
    if (ordered && parseInt(first[2], 10) !== 1) list.start = parseInt(first[2], 10);
    while (i < end) {
      const m = LIST_RE.exec(lines[i]);
      if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
      const contentIndent = m[0].length || indent + m[2].length + 1;
      const item = [lines[i].slice(m[0].length)];
      i++;
      let lastBlank = false;
      while (i < end) {
        const l = lines[i];
        if (/^\s*$/.test(l)) { item.push(''); lastBlank = true; i++; continue; }
        const ind = l.length - l.replace(/^ +/, '').length;
        if (ind > indent) { item.push(l.slice(Math.min(ind, contentIndent))); lastBlank = false; i++; continue; }
        if (!lastBlank && !isBlockStart(lines, i, end)) { item.push(l.trim()); i++; continue; }
        break;
      }
      while (item.length && item[item.length - 1] === '') { item.pop(); i--; }
      while (i < end && /^\s*$/.test(lines[i])) {
        let j = i;
        while (j < end && /^\s*$/.test(lines[j])) j++;
        const nm = j < end ? LIST_RE.exec(lines[j]) : null;
        if (nm && nm[1].length === indent) i = j; else break;
      }
      const li = h('li');
      mdBlocks(item, 0, item.length, li, ctx);
      if (li.childNodes.length === 1 && li.firstChild.tagName === 'P') {
        const p = li.firstChild;
        while (p.firstChild) li.appendChild(p.firstChild);
        li.removeChild(p);
      } else if (li.firstChild && li.firstChild.tagName === 'P') {
        const p = li.firstChild;
        const frag = document.createDocumentFragment();
        while (p.firstChild) frag.appendChild(p.firstChild);
        li.replaceChild(frag, p);
      }
      list.appendChild(li);
    }
    parent.appendChild(list);
    return i;
  }

  function mdTable(lines, i, end, parent, ctx) {
    const head = splitRow(lines[i]);
    const aligns = splitRow(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
    i += 2;
    const wrap = h('div', 'md-table');
    const table = h('table');
    const thead = h('thead');
    const tr = h('tr');
    head.forEach((c, k) => { const th = h('th'); if (aligns[k]) th.style.textAlign = aligns[k]; mdInline(c, th, ctx); tr.appendChild(th); });
    thead.appendChild(tr);
    table.appendChild(thead);
    const tbody = h('tbody');
    while (i < end && lines[i].indexOf('|') >= 0 && !/^\s*$/.test(lines[i])) {
      const row = h('tr');
      const cells = splitRow(lines[i]);
      for (let k = 0; k < head.length; k++) {
        const td = h('td');
        if (aligns[k]) td.style.textAlign = aligns[k];
        mdInline(cells[k] || '', td, ctx);
        row.appendChild(td);
      }
      tbody.appendChild(row);
      i++;
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    parent.appendChild(wrap);
    return i;
  }

  const INLINE_RE = new RegExp([
    /(`+)([\s\S]*?[^`])\1(?!`)/.source,                                                   // 1,2 code
    /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/.source,                          // 3,4 image
    /\[((?:[^[\]]|\[[^\]]*\])+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/.source,            // 5,6 link
    /<(https?:\/\/[^>\s]+)>/.source,                                                     // 7 autolink
    /(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*_])/.source,                                  // 8 bare URL
    /\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__/.source,                            // 9,10 strong
    /(?<![\w*])\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)|(?<![\w_])_(?=[^\s_])([\s\S]*?[^\s_])_(?![\w_])/.source, // 11,12 em
    /~~(?=\S)([\s\S]*?\S)~~/.source,                                                     // 13 del
  ].join('|'), 'g');

  function unescapeMd(s) { return s.replace(/\\([\\`*_{}[\]()#+\-.!|>~<])/g, '$1'); }

  function mdInline(text, parent, ctx) {
    const re = new RegExp(INLINE_RE.source, 'g');
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) parent.appendChild(document.createTextNode(unescapeMd(text.slice(last, m.index))));
      last = re.lastIndex;
      if (m[1]) {
        parent.appendChild(h('code', null, m[2].replace(/^ (.*) $/, '$1')));
      } else if (m[4] !== undefined) {
        parent.appendChild(mdImage(m[3], m[4], ctx));
      } else if (m[6] !== undefined) {
        const r = resolveHref(m[6], ctx);
        if (!r) { mdInline(m[5], parent, ctx); continue; }
        const a = h('a');
        a.href = r.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        if (r.internal) a.setAttribute('data-cv-path', r.internal);
        mdInline(m[5], a, ctx);
        parent.appendChild(a);
      } else if (m[7] || m[8]) {
        const url = safeHttpUrl(m[7] || m[8]);
        if (!url) { parent.appendChild(document.createTextNode(m[0])); continue; }
        const a = h('a', null, m[7] || m[8]);
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        parent.appendChild(a);
      } else if (m[9] !== undefined || m[10] !== undefined) {
        const s = h('strong');
        mdInline(m[9] !== undefined ? m[9] : m[10], s, ctx);
        parent.appendChild(s);
      } else if (m[11] !== undefined || m[12] !== undefined) {
        const e = h('em');
        mdInline(m[11] !== undefined ? m[11] : m[12], e, ctx);
        parent.appendChild(e);
      } else if (m[13] !== undefined) {
        const d = h('del');
        mdInline(m[13], d, ctx);
        parent.appendChild(d);
      }
    }
    if (last < text.length) parent.appendChild(document.createTextNode(unescapeMd(text.slice(last))));
  }

  function safeHttpUrl(s, httpsOnly) {
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' || (!httpsOnly && u.protocol === 'http:')) return u.href;
    } catch (e) { /* invalid URL */ }
    return null;
  }
  function resolvePath(base, rel) {
    let segs = rel.startsWith('/') ? [] : (base ? base.split('/') : []);
    for (let s of rel.split('/')) {
      try { s = decodeURIComponent(s); } catch (e) { /* keep as is */ }
      if (s === '' || s === '.') continue;
      if (s === '..') { if (!segs.length) return null; segs.pop(); } else segs.push(s);
    }
    return segs.join('/');
  }
  function splitRef(href) {
    let hash = '';
    const hi = href.indexOf('#');
    if (hi >= 0) { hash = href.slice(hi); href = href.slice(0, hi); }
    const qi = href.indexOf('?');
    if (qi >= 0) href = href.slice(0, qi);
    return [href, hash];
  }
  // Links: only http(s); relative paths resolve to the file on GitHub (or open in the viewer).
  function resolveHref(href, ctx) {
    href = href.trim();
    if (/^https?:\/\//i.test(href)) { const u = safeHttpUrl(href); return u ? { url: u } : null; }
    if (/^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith('//')) return null;
    const [path, hash] = splitRef(href);
    const c = ctx.repo.cfg;
    if (!path) return { url: blobUrl(c, ctx.path) + encodeURI(decodeSafe(hash)) };
    const target = resolvePath(dirname(ctx.path), path);
    if (target === null) return null;
    const isFile = ctx.repo.byPath.has(target);
    const url = (target === '' ? repoUrl(c) : (isFile ? blobUrl(c, target) : treeUrl(c, target))) + encodeURI(decodeSafe(hash));
    return { url, internal: isFile && !hash ? target : null };
  }
  function decodeSafe(s) { try { return decodeURI(s); } catch (e) { return s; } }
  // Images: only https, or relative paths (served from raw.githubusercontent.com).
  function resolveImage(src, ctx) {
    src = src.trim();
    if (/^https:\/\//i.test(src)) return safeHttpUrl(src, true);
    if (/^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith('//')) return null;
    const target = resolvePath(dirname(ctx.path), splitRef(src)[0]);
    return target ? rawUrl(ctx.repo.cfg, target) : null;
  }
  function mdImage(alt, src, ctx) {
    const url = resolveImage(src, ctx);
    const altText = unescapeMd(alt || '');
    if (!url) return h('span', 't-cmt', '[image: ' + (altText || 'blocked') + ']');
    const img = h('img');
    img.alt = altText;
    img.width = 1;
    img.height = 1;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('load', () => { img.width = img.naturalWidth; img.height = img.naturalHeight; }, { once: true });
    img.addEventListener('error', () => { img.replaceWith(h('span', 't-cmt', '[image: ' + (altText || 'not available') + ']')); }, { once: true });
    img.src = url;
    return img;
  }

  /* Append [cls, text] tokens to a node as spans / text nodes. */
  function appendTokens(node, tokens) {
    for (const tk of tokens) {
      if (tk[0]) { const s = document.createElement('span'); s.className = tk[0]; s.textContent = tk[1]; node.appendChild(s); }
      else node.appendChild(document.createTextNode(tk[1]));
    }
  }

  /* ---------- State ---------- */
  const repos = new Map();
  SOURCE_REPOS.forEach((cfg) => repos.set(cfg.id, {
    cfg, status: 'idle', loading: null, files: null, byPath: null, root: null, treeSource: '',
    commit: null, tabs: [], active: null, expanded: null, nodes: null, error: '',
  }));
  let cur = null;           // current repo state
  let file = null;          // current file view
  let sel = null;           // [a, b] selected lines
  let anchor = null;
  let openSeq = 0;
  let renderSeq = 0;
  let ctrl = null;
  let started = false;
  let mdPreview = false;
  const fileCache = new Map();

  /* ---------- Network: tree ----------
     GitHub API first (with ETag from localStorage; a 304 costs nothing against
     the 60/hour limit). On 403/429, network error or a truncated tree: jsDelivr.
     404 on both: the repository is not published. */
  async function loadTree(c) {
    const key = `tree:${c.owner}/${c.repo}@${c.branch}`;
    const missKey = `missing:${c.owner}/${c.repo}@${c.branch}`;
    const cached = lsGet(key);
    const miss = lsGet(missKey);
    if (miss && Date.now() - miss.t < MISSING_TTL) return { missing: true };
    // Fresh enough: no request at all (unauthenticated 304s can still use up the hourly limit).
    if (cached && Array.isArray(cached.files) && Date.now() - cached.t < FRESH_TTL) return { files: cached.files, source: 'cache', api: true };
    let gh = 0;
    try {
      const headers = { Accept: 'application/vnd.github+json' };
      if (cached && cached.etag) headers['If-None-Match'] = cached.etag;
      const res = await fetch(`${API}/repos/${c.owner}/${c.repo}/git/trees/${encPath(c.branch)}?recursive=1`, { headers, cache: 'no-store' });
      gh = res.status;
      if (res.status === 304 && cached && Array.isArray(cached.files)) {
        lsSet(key, { etag: cached.etag, files: cached.files, t: Date.now() });
        return { files: cached.files, source: 'cache', api: true };
      }
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.tree) && !json.truncated) {
          const files = json.tree
            .filter((n) => n && n.type === 'blob' && typeof n.path === 'string')
            .map((n) => [n.path, typeof n.size === 'number' ? n.size : -1]);
          const etag = res.headers.get('ETag');
          if (etag) lsSet(key, { etag, files, t: Date.now() });
          return { files, source: 'github', api: true };
        }
      }
    } catch (e) { gh = -1; }

    let cdn = 0;
    try {
      const res = await fetch(`${CDN_DATA}/${c.owner}/${c.repo}@${encPath(c.branch)}?structure=flat`);
      cdn = res.status;
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.files)) {
          const files = json.files
            .filter((f) => f && typeof f.name === 'string')
            .map((f) => [f.name.replace(/^\/+/, ''), typeof f.size === 'number' ? f.size : -1]);
          return { files, source: 'jsdelivr', api: false, ghStatus: gh };
        }
      }
    } catch (e) { cdn = -1; }

    if (gh === 404 && cdn !== 200) { lsSet(missKey, { t: Date.now() }); return { missing: true }; }
    if (cdn === 404 && gh !== 200 && gh !== 304) return { missing: true };
    if (cached && Array.isArray(cached.files)) return { files: cached.files, source: 'cache', api: false, stale: true };
    return { error: gh === 403 || gh === 429 ? 'GitHub API rate limit reached and jsDelivr is unavailable.' : 'GitHub and jsDelivr could not be reached.' };
  }

  /* One optional call for the latest commit; cached with its ETag, silently skipped on failure. */
  async function loadCommit(c, allowNetwork) {
    const key = `commit:${c.owner}/${c.repo}@${c.branch}`;
    const cached = lsGet(key);
    if (!allowNetwork || (cached && Date.now() - cached.t < FRESH_TTL)) return cached ? cached.info : null;
    try {
      const headers = { Accept: 'application/vnd.github+json' };
      if (cached && cached.etag) headers['If-None-Match'] = cached.etag;
      const res = await fetch(`${API}/repos/${c.owner}/${c.repo}/commits?per_page=1&sha=${encodeURIComponent(c.branch)}`, { headers, cache: 'no-store' });
      if (res.status === 304 && cached) { lsSet(key, { etag: cached.etag, info: cached.info, t: Date.now() }); return cached.info; }
      if (!res.ok) return cached ? cached.info : null;
      const json = await res.json();
      const it = Array.isArray(json) ? json[0] : null;
      if (!it || typeof it.sha !== 'string') return cached ? cached.info : null;
      const cm = it.commit || {};
      const info = {
        sha: it.sha.slice(0, 40),
        msg: String(cm.message || '').split('\n')[0].slice(0, 200),
        date: (cm.committer && cm.committer.date) || (cm.author && cm.author.date) || '',
        url: /^[0-9a-f]{7,40}$/i.test(it.sha) ? `${repoUrl(c)}/commit/${it.sha}` : repoUrl(c),
      };
      const etag = res.headers.get('ETag');
      lsSet(key, { etag, info, t: Date.now() });
      return info;
    } catch (e) { return cached ? cached.info : null; }
  }

  /* File bytes: raw.githubusercontent.com first, jsDelivr fallback, in-memory cache. */
  async function fetchBytes(st, path, signal) {
    const key = st.cfg.id + '\n' + path;
    const hit = fileCache.get(key);
    if (hit) return { bytes: hit.bytes, source: 'cache' };
    const tryOne = async (url) => {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return new Uint8Array(await res.arrayBuffer());
    };
    let bytes;
    let source = 'github';
    try {
      bytes = await tryOne(rawUrl(st.cfg, path));
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      bytes = await tryOne(cdnUrl(st.cfg, path));
      source = 'jsdelivr';
    }
    if (fileCache.size > 60) fileCache.delete(fileCache.keys().next().value);
    fileCache.set(key, { bytes });
    return { bytes, source };
  }

  function hasNul(bytes) {
    const n = Math.min(bytes.length, 8000);
    for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
    return false;
  }
  function decodeText(bytes) {
    let label = 'utf-8';
    let enc = 'UTF-8';
    let off = 0;
    if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) { off = 3; enc = 'UTF-8 with BOM'; }
    else if (bytes[0] === 0xFF && bytes[1] === 0xFE) { off = 2; label = 'utf-16le'; enc = 'UTF-16 LE'; }
    else if (bytes[0] === 0xFE && bytes[1] === 0xFF) { off = 2; label = 'utf-16be'; enc = 'UTF-16 BE'; }
    else if (hasNul(bytes)) return null;
    let text;
    try { text = new TextDecoder(label, { fatal: true }).decode(bytes.subarray(off)); }
    catch (e) { text = new TextDecoder('windows-1252').decode(bytes.subarray(off)); enc = 'Windows-1252'; }
    const crlf = (text.match(/\r\n/g) || []).length;
    const lf = (text.match(/\n/g) || []).length - crlf;
    const eol = crlf && lf ? 'Mixed EOL' : crlf ? 'CRLF' : 'LF';
    return { text: text.replace(/\r\n?/g, '\n'), enc, eol };
  }
  const SOURCE_LABEL = { github: 'GitHub', jsdelivr: 'jsDelivr (fallback)', cache: 'cache' };

  /* ---------- Chrome: repo switcher, commit, stats ---------- */
  function buildRepoButtons() {
    clear(el.repos);
    SOURCE_REPOS.forEach((cfg) => {
      const b = h('button', 'cv-repo', cfg.name);
      b.type = 'button';
      b.setAttribute('aria-pressed', 'false');
      b.setAttribute('data-repo', cfg.id);
      b.title = `${cfg.owner}/${cfg.repo}`;
      el.repos.appendChild(b);
    });
  }
  function markRepoButtons() {
    Array.prototype.forEach.call(el.repos.children, (b) => {
      b.setAttribute('aria-pressed', cur && b.getAttribute('data-repo') === cur.cfg.id ? 'true' : 'false');
    });
  }
  function showCommit(st) {
    const info = st.commit;
    if (!info) {
      el.commit.hidden = true;
      el.statUpdated.textContent = '\u2013';
      el.statUpdated.title = st.status === 'ready' ? 'Commit details unavailable right now' : '';
      return;
    }
    el.commit.hidden = false;
    el.commit.href = info.url;
    el.commit.title = 'Latest commit on ' + st.cfg.branch;
    el.commitSha.textContent = info.sha.slice(0, 7);
    el.commitMsg.textContent = info.msg;
    el.statUpdated.textContent = relTime(info.date) || '\u2013';
    el.statUpdated.title = info.date ? new Date(info.date).toUTCString() : '';
  }
  function showStats(st) {
    el.statFiles.textContent = '\u2013';
    el.statSize.textContent = '\u2013';
    el.statPy.textContent = '\u2013';
    clear(el.langBar);
    clear(el.langKey);
    showCommit(st);
    if (st.status !== 'ready') return;
    let total = 0;
    let py = 0;
    const bytesBy = new Map();
    for (const [path, size] of st.files) {
      if (size > 0) total += size;
      if (langOf(path) === 'python' && /\.pyw?$/i.test(path)) py++;
      if (kindOf(path) !== 'text') continue;
      const lang = langOf(path);
      bytesBy.set(lang, (bytesBy.get(lang) || 0) + Math.max(0, size));
    }
    el.statFiles.textContent = fmtInt(st.files.length);
    el.statSize.textContent = fmtBytes(total);
    el.statPy.textContent = fmtInt(py);
    const textTotal = Array.from(bytesBy.values()).reduce((a, b) => a + b, 0);
    if (!textTotal) { el.langKey.appendChild(h('span', null, 'No text files')); return; }
    const rows = Array.from(bytesBy.entries()).sort((a, b) => b[1] - a[1]);
    const top = rows.slice(0, 5);
    const rest = rows.slice(5).reduce((a, r) => a + r[1], 0);
    if (rest) top.push(['other', rest]);
    for (const [lang, bytes] of top) {
      const info = LANGS[lang] || { name: 'Other', color: '#5b636c' };
      const pct = (bytes / textTotal) * 100;
      const seg = h('i');
      seg.style.width = pct.toFixed(2) + '%';
      seg.style.background = info.color;
      seg.title = `${info.name} ${pct.toFixed(1)}%`;
      el.langBar.appendChild(seg);
      const k = h('span');
      const sw = h('i');
      sw.style.background = info.color;
      k.appendChild(sw);
      k.appendChild(document.createTextNode(info.name + ' '));
      k.appendChild(h('b', null, pct < 0.1 ? '<0.1%' : pct.toFixed(1) + '%'));
      el.langKey.appendChild(k);
    }
    el.langBar.setAttribute('role', 'img');
    el.langBar.setAttribute('aria-label', 'Languages by bytes: ' + top.map(([l, b]) => `${(LANGS[l] || { name: 'Other' }).name} ${((b / textTotal) * 100).toFixed(1)}%`).join(', '));
  }

  /* ---------- Explorer tree ---------- */
  function buildTree(files) {
    const rootDir = { name: '', path: '', dirs: new Map(), files: [], count: 0 };
    for (const [path, size] of files) {
      const parts = path.split('/');
      let node = rootDir;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!node.dirs.has(parts[i])) {
          node.dirs.set(parts[i], { name: parts[i], path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [], count: 0 });
        }
        node = node.dirs.get(parts[i]);
        node.count++;
      }
      node.files.push({ name: parts[parts.length - 1], path, size });
    }
    return rootDir;
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true });
  function defaultExpanded(path) {
    const top = path.split('/')[0].toLowerCase();
    return path.indexOf('/') < 0 && top !== 'images' && top !== 'screenshot' && top !== 'screenshots';
  }
  function isExpanded(st, path) {
    return st.expanded.has(path) ? st.expanded.get(path) : defaultExpanded(path);
  }
  function saveExpanded(st) {
    lsSet('exp:' + st.cfg.id, Array.from(st.expanded.entries()));
  }

  function renderTree(st) {
    clear(el.tree);
    st.nodes = new Map();
    const ul = renderDir(st, st.root);
    ul.className = 'cv-tree-root';
    el.tree.appendChild(ul);
    const first = el.tree.querySelector('.cv-node');
    if (first) first.tabIndex = 0;
  }
  function nodeButton(kind, path, name, extra) {
    const b = h('button', 'cv-node');
    b.type = 'button';
    b.tabIndex = -1;
    b.setAttribute('data-kind', kind);
    b.setAttribute('data-path', path);
    b.title = path;
    if (kind === 'dir') {
      b.appendChild(icon('cvi-chev', 'cv-chev'));
      b.appendChild(icon('cvi-folder', 'fi fi-folder'));
    } else {
      b.appendChild(h('span', 'cv-spacer'));
      const ic = iconFor(path);
      b.appendChild(icon(ic[0], 'fi ' + ic[1]));
    }
    b.appendChild(h('span', 'cv-name', name));
    b.appendChild(h('span', 'cv-size', extra));
    return b;
  }
  function renderDir(st, dir) {
    const ul = h('ul');
    for (const sub of Array.from(dir.dirs.values()).sort(byName)) {
      const li = h('li');
      const open = isExpanded(st, sub.path);
      const b = nodeButton('dir', sub.path, sub.name, String(sub.count));
      b.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) b.querySelector('.fi-folder use').setAttribute('href', '#cvi-folder-open');
      const child = renderDir(st, sub);
      child.hidden = !open;
      li.appendChild(b);
      li.appendChild(child);
      ul.appendChild(li);
      st.nodes.set(sub.path, { kind: 'dir', btn: b, li, ul: child });
    }
    for (const f of dir.files.slice().sort(byName)) {
      const li = h('li');
      const b = nodeButton('file', f.path, f.name, f.size >= 0 ? fmtBytes(f.size) : '');
      li.appendChild(b);
      ul.appendChild(li);
      st.nodes.set(f.path, { kind: 'file', btn: b, li });
    }
    return ul;
  }
  function setExpanded(st, path, open, persist) {
    const n = st.nodes.get(path);
    if (!n || n.kind !== 'dir') return;
    n.btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    const icn = n.btn.querySelector('.fi-folder use');
    if (icn) icn.setAttribute('href', open ? '#cvi-folder-open' : '#cvi-folder');
    if (!el.filter.value.trim()) n.ul.hidden = !open;
    if (persist !== false) { st.expanded.set(path, open); saveExpanded(st); }
  }
  function revealInTree(st, path) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const p = parts.slice(0, i).join('/');
      if (!isExpanded(st, p)) setExpanded(st, p, true);
    }
  }
  function markActiveInTree(st) {
    el.tree.querySelectorAll('.cv-node[aria-current]').forEach((b) => b.removeAttribute('aria-current'));
    const n = st.active && st.nodes.get(st.active);
    if (!n) return;
    n.btn.setAttribute('aria-current', 'true');
    el.tree.querySelectorAll('.cv-node[tabindex="0"]').forEach((b) => { b.tabIndex = -1; });
    n.btn.tabIndex = 0;
    const tr = el.tree.getBoundingClientRect();
    const br = n.btn.getBoundingClientRect();
    if (br.height && (br.top < tr.top || br.bottom > tr.bottom)) {
      el.tree.scrollTop += br.top - tr.top - tr.height / 3;
    }
  }

  function setNameMarks(btn, name, q) {
    const span = btn.querySelector('.cv-name');
    clear(span);
    const i = q ? name.toLowerCase().indexOf(q) : -1;
    if (i < 0) { span.textContent = name; return; }
    span.appendChild(document.createTextNode(name.slice(0, i)));
    span.appendChild(h('mark', null, name.slice(i, i + q.length)));
    span.appendChild(document.createTextNode(name.slice(i + q.length)));
  }
  function applyFilter() {
    const st = cur;
    if (!st || !st.nodes) return;
    const q = el.filter.value.trim().toLowerCase();
    const shown = new Set();
    let count = 0;
    st.nodes.forEach((n, path) => {
      if (n.kind !== 'file') return;
      const ok = !q || path.toLowerCase().indexOf(q) >= 0;
      n.li.hidden = !ok;
      setNameMarks(n.btn, basename(path), q);
      if (ok) {
        count++;
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++) shown.add(parts.slice(0, i).join('/'));
      }
    });
    st.nodes.forEach((n, path) => {
      if (n.kind !== 'dir') return;
      n.li.hidden = !!q && !shown.has(path);
      n.ul.hidden = q ? false : !isExpanded(st, path);
    });
    let empty = el.tree.querySelector('.cv-tree-empty');
    if (q && !count) {
      if (!empty) { empty = h('p', 'cv-tree-empty'); el.tree.appendChild(empty); }
      empty.textContent = 'No files match \u201c' + el.filter.value.trim() + '\u201d.';
    } else if (empty) empty.remove();
  }

  function visibleNodes() {
    return Array.prototype.filter.call(el.tree.querySelectorAll('.cv-node'), (b) => b.getClientRects().length > 0);
  }
  function focusNode(b) {
    if (!b) return;
    el.tree.querySelectorAll('.cv-node[tabindex="0"]').forEach((x) => { x.tabIndex = -1; });
    b.tabIndex = 0;
    b.focus();
  }
  function onTreeKey(e) {
    const b = e.target.closest && e.target.closest('.cv-node');
    if (!b || !cur) return;
    const list = visibleNodes();
    const i = list.indexOf(b);
    const isDir = b.getAttribute('data-kind') === 'dir';
    const path = b.getAttribute('data-path');
    switch (e.key) {
      case 'ArrowDown': focusNode(list[i + 1]); break;
      case 'ArrowUp': focusNode(list[i - 1]); break;
      case 'Home': focusNode(list[0]); break;
      case 'End': focusNode(list[list.length - 1]); break;
      case 'ArrowRight':
        if (isDir && b.getAttribute('aria-expanded') !== 'true') setExpanded(cur, path, true);
        else if (isDir) focusNode(list[i + 1]);
        break;
      case 'ArrowLeft':
        if (isDir && b.getAttribute('aria-expanded') === 'true') setExpanded(cur, path, false);
        else { const p = cur.nodes.get(dirname(path)); if (p) focusNode(p.btn); }
        break;
      default: return;
    }
    e.preventDefault();
  }

  function fillSelect(st) {
    clear(el.select);
    const groups = new Map();
    for (const [path] of st.files.slice().sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }))) {
      const g = path.indexOf('/') < 0 ? '/' : path.slice(0, path.indexOf('/') + 1);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(path);
    }
    const order = Array.from(groups.keys()).sort((a, b) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)));
    for (const g of order) {
      const og = document.createElement('optgroup');
      og.label = g === '/' ? 'Repository root' : g;
      for (const path of groups.get(g)) {
        const o = document.createElement('option');
        o.value = path;
        o.textContent = g === '/' ? path : path.slice(g.length);
        og.appendChild(o);
      }
      el.select.appendChild(og);
    }
  }

  /* ---------- Tabs, breadcrumbs, links ---------- */
  function addTab(st, path) {
    if (st.tabs.indexOf(path) < 0) st.tabs.push(path);
    while (st.tabs.length > MAX_TABS) {
      const k = st.tabs.findIndex((p) => p !== path);
      st.tabs.splice(k, 1);
    }
  }
  function renderTabs() {
    clear(el.tabs);
    const st = cur;
    if (!st) return;
    for (const path of st.tabs) {
      const li = h('li', 'cv-tab' + (path === st.active ? ' is-active' : ''));
      const open = h('button', 'cv-tab-open');
      open.type = 'button';
      open.title = path;
      open.setAttribute('data-path', path);
      if (path === st.active) open.setAttribute('aria-current', 'page');
      const ic = iconFor(path);
      open.appendChild(icon(ic[0], 'fi ' + ic[1]));
      open.appendChild(h('span', null, basename(path)));
      const close = h('button', 'cv-tab-close');
      close.type = 'button';
      close.setAttribute('data-close', path);
      close.setAttribute('aria-label', 'Close ' + basename(path));
      close.title = 'Close';
      close.appendChild(icon('cvi-close'));
      li.appendChild(open);
      li.appendChild(close);
      el.tabs.appendChild(li);
    }
    const act = el.tabs.querySelector('.is-active');
    if (act) {
      const tr = el.tabs.getBoundingClientRect();
      const ar = act.getBoundingClientRect();
      if (ar.left < tr.left || ar.right > tr.right) el.tabs.scrollLeft += ar.left - tr.left - 24;
    }
  }
  function closeTab(path) {
    const st = cur;
    const k = st.tabs.indexOf(path);
    if (k < 0) return;
    st.tabs.splice(k, 1);
    if (st.active !== path) { renderTabs(); return; }
    const next = st.tabs[k] || st.tabs[k - 1];
    if (next) { openFile(next, { updateHash: true }); return; }
    st.active = null;
    file = null;
    sel = null;
    renderTabs();
    markActiveInTree(st);
    renderCrumbs();
    updateLinks();
    showMessage({ title: 'No file open', text: 'Pick a file in the explorer, or press Go to file.' });
    updateStatus();
  }
  function renderCrumbs() {
    clear(el.crumbs);
    const st = cur;
    if (!st) return;
    const repoBtn = h('button', null, st.cfg.repo);
    repoBtn.type = 'button';
    repoBtn.setAttribute('data-crumb', '');
    el.crumbs.appendChild(repoBtn);
    if (!st.active) return;
    const parts = st.active.split('/');
    parts.forEach((part, i) => {
      el.crumbs.appendChild(h('span', 'cv-sep', '/'));
      if (i === parts.length - 1) {
        const s = h('span', null, part);
        s.setAttribute('aria-current', 'page');
        el.crumbs.appendChild(s);
      } else {
        const b = h('button', null, part);
        b.type = 'button';
        b.setAttribute('data-crumb', parts.slice(0, i + 1).join('/'));
        b.title = 'Show in explorer';
        el.crumbs.appendChild(b);
      }
    });
  }
  function setToolLink(a, href) {
    if (href) { a.href = href; a.removeAttribute('aria-disabled'); a.removeAttribute('tabindex'); }
    else { a.href = cur ? repoUrl(cur.cfg) : GH; a.setAttribute('aria-disabled', 'true'); a.tabIndex = -1; }
  }
  function updateLinks() {
    const st = cur;
    const has = !!(st && st.active);
    setToolLink(el.github, has ? blobUrl(st.cfg, st.active, sel) : (st ? repoUrl(st.cfg) : null));
    setToolLink(el.raw, has ? rawUrl(st.cfg, st.active) : null);
    const isText = !!(file && file.text !== null && file.text !== undefined);
    el.copy.disabled = !isText;
    el.download.disabled = !has;
    el.preview.hidden = !(file && file.lang === 'markdown' && isText);
    el.preview.setAttribute('aria-pressed', mdPreview ? 'true' : 'false');
  }
  function updateStatus() {
    const st = cur;
    el.stBranch.textContent = st ? st.cfg.branch : '';
    if (!file) {
      el.stSource.textContent = st && st.status === 'ready' ? 'Tree: ' + (SOURCE_LABEL[st.treeSource] || st.treeSource) : (st && st.status === 'missing' ? 'Not published' : 'Idle');
      el.stSel.textContent = '';
      el.stLang.textContent = '';
      el.stLines.textContent = '';
      el.stSize.textContent = '';
      el.stEnc.textContent = '';
      return;
    }
    el.stSource.textContent = 'Source: ' + (SOURCE_LABEL[file.source] || 'GitHub');
    el.stSel.textContent = sel ? (sel[0] === sel[1] ? `Ln ${sel[0]} selected` : `Ln ${sel[0]}\u2013${sel[1]} selected (${sel[1] - sel[0] + 1} lines)`) : '';
    el.stLang.textContent = file.kind === 'image' ? 'Image' : file.kind === 'binary' ? 'Binary' : (LANGS[file.lang] || LANGS.text).name;
    el.stLines.textContent = file.lines ? fmtInt(file.lines.length) + (file.lines.length === 1 ? ' line' : ' lines') : '';
    el.stSize.textContent = file.size >= 0 ? fmtBytes(file.size) : '';
    el.stEnc.textContent = file.enc ? file.enc + ' \u00b7 ' + file.eol : '';
  }

  /* ---------- Content area ---------- */
  function setView(node) {
    renderSeq++;
    clear(el.view);
    el.view.scrollTop = 0;
    el.view.scrollLeft = 0;
    if (node) el.view.appendChild(node);
  }
  function showMessage(o) {
    const box = h('div', 'cv-msg');
    if (o.loading) box.appendChild(h('div', 'cv-loading'));
    if (o.tag) box.appendChild(h('p', 'label', o.tag));
    if (o.title) box.appendChild(h('h4', null, o.title));
    if (o.text) box.appendChild(h('p', null, o.text));
    if (o.actions && o.actions.length) {
      const row = h('div', 'cv-msg-actions');
      o.actions.forEach((a) => row.appendChild(a));
      box.appendChild(row);
    }
    setView(box);
  }

  function renderRows(container, lines, from, to) {
    const frag = document.createDocumentFragment();
    for (let i = from; i < to; i++) {
      const row = document.createElement('div');
      row.className = 'ln';
      const num = document.createElement('span');
      num.className = 'ln-n';
      num.textContent = String(i + 1);
      const code = document.createElement('span');
      code.className = 'ln-c';
      appendTokens(code, lines[i]);
      row.appendChild(num);
      row.appendChild(code);
      frag.appendChild(row);
    }
    container.appendChild(frag);
  }
  // Renders all rows; above CHUNK_AFTER lines the rest is added in idle-sized chunks.
  function renderCode(lines) {
    const wrap = h('div', 'cv-lines');
    wrap.style.setProperty('--gw', `calc(${String(lines.length).length}ch + 1.4rem)`);
    setView(wrap);
    const seq = renderSeq;
    if (lines.length <= CHUNK_AFTER) { renderRows(wrap, lines, 0, lines.length); return Promise.resolve(true); }
    renderRows(wrap, lines, 0, CHUNK_LINES);
    return new Promise((resolve) => {
      let at = CHUNK_LINES;
      (function step() {
        if (seq !== renderSeq) { resolve(false); return; }
        renderRows(wrap, lines, at, Math.min(lines.length, at + CHUNK_LINES));
        at += CHUNK_LINES;
        if (at >= lines.length) { resolve(true); applySel(); return; }
        setTimeout(step, 0);
      })();
    });
  }
  function rowsEl() { return el.view.querySelector('.cv-lines'); }
  function applySel() {
    const wrap = rowsEl();
    if (!wrap) return;
    wrap.querySelectorAll('.ln.is-sel').forEach((r) => r.classList.remove('is-sel'));
    if (!sel) return;
    const rows = wrap.children;
    for (let i = sel[0]; i <= sel[1] && i <= rows.length; i++) rows[i - 1].classList.add('is-sel');
  }
  function scrollToLine(n) {
    const wrap = rowsEl();
    if (!wrap || !wrap.children[n - 1]) return;
    const row = wrap.children[n - 1];
    el.view.scrollTop = Math.max(0, row.offsetTop - el.view.clientHeight / 3);
  }

  function renderMarkdownView() {
    const box = h('div', 'cv-md');
    const lines = file.text.replace(/\t/g, '    ').split('\n');
    mdBlocks(lines, 0, lines.length, box, { repo: cur, path: file.path });
    setView(box);
  }
  function renderTextView() {
    if (file.lang === 'markdown' && mdPreview) { renderMarkdownView(); return Promise.resolve(true); }
    const p = renderCode(file.lines);
    applySel();
    return p;
  }

  function showImage(st, path, seq) {
    const media = h('div', 'cv-media');
    const checker = h('div', 'cv-checker');
    const meta = h('p', 'cv-media-meta');
    showMessage({ loading: true, title: 'Loading image\u2026' });
    const img = new Image();
    img.alt = 'Preview of ' + path;
    img.decoding = 'async';
    let fallback = false;
    img.addEventListener('load', () => {
      if (seq !== openSeq) return;
      img.width = img.naturalWidth || 1;
      img.height = img.naturalHeight || 1;
      if (img.naturalWidth && img.naturalWidth <= 64) img.classList.add('is-small');
      checker.appendChild(img);
      const dims = img.naturalWidth ? `${img.naturalWidth} \u00d7 ${img.naturalHeight} px` : 'Vector image';
      meta.appendChild(h('b', 'cv-dims', dims));
      meta.appendChild(h('span', null, fmtBytes(file.size)));
      meta.appendChild(h('span', null, extOf(path).toUpperCase()));
      media.appendChild(checker);
      media.appendChild(meta);
      setView(media);
      file.source = fallback ? 'jsdelivr' : 'github';
      file.dims = dims;
      updateStatus();
    });
    img.addEventListener('error', () => {
      if (seq !== openSeq) return;
      if (!fallback) { fallback = true; img.src = cdnUrl(st.cfg, path); return; }
      showMessage({ title: 'Image could not be loaded', text: 'Open it on GitHub instead.', actions: [extLink(blobUrl(st.cfg, path), 'Open on GitHub')] });
    });
    img.src = rawUrl(st.cfg, path);
  }

  /* Open a file of the current repository. opts: { sel, updateHash, scroll } */
  async function openFile(path, opts) {
    opts = opts || {};
    const st = cur;
    if (!st || st.status !== 'ready') return;
    const entry = st.byPath.get(path);
    if (entry === undefined) {
      showMessage({ tag: '404 \u00b7 file', title: 'File not found', text: `${path} is not in ${st.cfg.repo} on ${st.cfg.branch}.` });
      return;
    }
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    const signal = ctrl.signal;
    const seq = ++openSeq;
    st.active = path;
    sel = opts.sel || null;
    anchor = sel ? sel[0] : null;
    file = { path, size: entry, kind: kindOf(path), lang: langOf(path), text: null, lines: null, source: '', enc: '', eol: '' };
    addTab(st, path);
    renderTabs();
    revealInTree(st, path);
    markActiveInTree(st);
    renderCrumbs();
    el.select.value = path;
    updateLinks();
    updateStatus();
    if (opts.updateHash) setHash();

    const actions = () => [extLink(blobUrl(st.cfg, path), 'Open on GitHub'), extLink(rawUrl(st.cfg, path), 'Raw file')];
    if (file.kind === 'image') { showImage(st, path, seq); return; }
    if (file.kind === 'binary') {
      showMessage({ tag: 'Binary', title: 'Binary file, not shown', text: `${basename(path)} (${fmtBytes(entry)}) is not a text file.`, actions: actions() });
      return;
    }
    if (entry > MAX_PREVIEW) {
      showMessage({ tag: fmtBytes(entry), title: 'Too large to preview', text: 'Files over 1 MB are not loaded here. Open it on GitHub.', actions: actions() });
      return;
    }
    showMessage({ loading: true, title: 'Loading ' + basename(path) + '\u2026' });
    let got;
    try { got = await fetchBytes(st, path, signal); } catch (e) {
      if (seq !== openSeq || (e && e.name === 'AbortError')) return;
      showMessage({ title: 'Could not load this file', text: 'GitHub and jsDelivr did not answer. Try again later or open it on GitHub.', actions: actions() });
      return;
    }
    if (seq !== openSeq) return;
    if (file.size < 0) file.size = got.bytes.length;
    file.source = got.source;
    file.bytes = got.bytes;
    const dec = got.bytes.length > MAX_PREVIEW ? null : decodeText(got.bytes);
    if (!dec) {
      file.kind = got.bytes.length > MAX_PREVIEW ? 'text' : 'binary';
      showMessage({ title: got.bytes.length > MAX_PREVIEW ? 'Too large to preview' : 'Binary file, not shown', text: 'Open it on GitHub instead.', actions: actions() });
      updateStatus();
      return;
    }
    file.text = dec.text;
    file.enc = dec.enc;
    file.eol = dec.eol;
    file.lines = toLines(tokenize(file.lang, dec.text), dec.text);
    if (sel) sel = [Math.min(sel[0], file.lines.length), Math.min(sel[1], file.lines.length)];
    updateLinks();
    updateStatus();
    const done = renderTextView();
    if (sel) scrollToLine(sel[0]);
    await done;
    if (seq === openSeq && sel) { applySel(); if (opts.scroll) scrollToLine(sel[0]); }
  }

  function openDefault(st) {
    const paths = st.files.map((f) => f[0]);
    const pick = paths.find((p) => p.toLowerCase() === 'readme.md') || paths.find((p) => p === 'main.py') ||
      paths.filter((p) => kindOf(p) === 'text').sort()[0] || paths[0];
    if (pick) openFile(pick, {});
    else showMessage({ title: 'Empty repository', text: 'There are no files on this branch yet.' });
  }

  /* ---------- Repositories ---------- */
  async function loadRepo(st) {
    st.status = 'loading';
    const r = await loadTree(st.cfg);
    if (r.missing) { st.status = 'missing'; return; }
    if (r.error) { st.status = 'error'; st.error = r.error; return; }
    st.files = r.files;
    st.byPath = new Map(r.files);
    st.root = buildTree(r.files);
    st.treeSource = r.source;
    st.expanded = new Map(lsGet('exp:' + st.cfg.id) || []);
    st.status = 'ready';
    loadCommit(st.cfg, !!r.api).then((info) => {
      st.commit = info;
      if (cur === st) showCommit(st);
    });
  }

  function showClosed(st) {
    el.body.classList.add('is-closed');
    el.side.hidden = true;
    el.main.hidden = true;
    el.closed.hidden = false;
    const c = st.cfg;
    if (st.status === 'missing') {
      el.closedTag.textContent = `404 \u00b7 ${c.owner}/${c.repo}`;
      el.closedTitle.textContent = 'Not published yet';
      el.closedText.textContent = `The ${c.name} repository is not on GitHub yet. Its files will appear here as soon as it is published.`;
      el.closedLink.href = `${GH}/${c.owner}`;
      el.closedLink.lastChild.textContent = `${c.owner} on GitHub`;
      el.retry.hidden = true;
    } else {
      el.closedTag.textContent = 'Offline \u00b7 ' + `${c.owner}/${c.repo}`;
      el.closedTitle.textContent = 'Could not load the file list';
      el.closedText.textContent = st.error + ' Try again in a moment, or browse the code on GitHub.';
      el.closedLink.href = repoUrl(c);
      el.closedLink.lastChild.textContent = 'Open on GitHub';
      el.retry.hidden = false;
    }
  }
  function showOpen() {
    el.body.classList.remove('is-closed');
    el.side.hidden = false;
    el.main.hidden = false;
    el.closed.hidden = true;
  }

  async function selectRepo(st, opts) {
    opts = opts || {};
    started = true;
    cur = st;
    file = null;
    sel = null;
    if (ctrl) ctrl.abort();
    openSeq++;
    markRepoButtons();
    el.repoPath.textContent = `${st.cfg.owner}/${st.cfg.repo}`;
    if (el.repoLink) el.repoLink.href = repoUrl(st.cfg);
    el.branch.textContent = st.cfg.branch;
    el.filter.value = '';
    showOpen();
    if (st.status !== 'ready') {
      clear(el.tree);
      clear(el.tabs);
      clear(el.select);
      el.treeCount.textContent = '';
      renderCrumbs();
      updateLinks();
      showStats(st);
      showMessage({ loading: true, title: 'Loading file list\u2026', text: `${st.cfg.owner}/${st.cfg.repo} \u00b7 ${st.cfg.branch}` });
      updateStatus();
      el.stSource.textContent = 'Loading\u2026';
      if (!st.loading) st.loading = loadRepo(st);
      await st.loading;
      if (st.status === 'error') st.loading = null;
      if (cur !== st) return;
    }
    showStats(st);
    if (st.status !== 'ready') { showClosed(st); updateStatus(); return; }
    renderTree(st);
    fillSelect(st);
    el.treeCount.textContent = `${fmtInt(st.files.length)} files \u00b7 ${st.treeSource === 'jsdelivr' ? 'jsDelivr' : st.treeSource === 'cache' ? 'cached' : 'GitHub'}`;
    renderTabs();
    renderCrumbs();
    updateLinks();
    updateStatus();
    if (opts.path !== undefined) return;
    if (st.active) openFile(st.active, {});
    else openDefault(st);
  }

  /* ---------- Deep links: #code/{repoId}/{path}[:L{a}-L{b}] ---------- */
  function parseHash(hash) {
    if (!hash || hash.indexOf('#code/') !== 0) return null;
    let rest = hash.slice(6);
    let range = null;
    const m = /:L(\d+)(?:-L(\d+))?$/.exec(rest);
    if (m) {
      const a = Math.max(1, parseInt(m[1], 10));
      const b = Math.max(1, m[2] ? parseInt(m[2], 10) : a);
      range = [Math.min(a, b), Math.max(a, b)];
      rest = rest.slice(0, m.index);
    }
    const dec = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
    const slash = rest.indexOf('/');
    const id = dec(slash < 0 ? rest : rest.slice(0, slash));
    const path = slash < 0 ? '' : rest.slice(slash + 1).split('/').map(dec).join('/');
    return { id, path, sel: range };
  }
  function hashNow() {
    if (!cur) return '';
    return '#code/' + encodeURIComponent(cur.cfg.id) + (cur.active ? '/' + encPath(cur.active) + (sel ? ':L' + sel[0] + (sel[1] !== sel[0] ? '-L' + sel[1] : '') : '') : '');
  }
  function setHash() {
    const want = hashNow();
    if (!want || location.hash === want) return;
    try { history.replaceState(history.state, '', want); } catch (e) { location.hash = want; }
  }
  async function openFromHash() {
    const p = parseHash(location.hash);
    if (!p) return false;
    const st = repos.get(p.id);
    if (!st) return false;
    if (p.path && cur === st && st.active === p.path && file && file.lines) {
      sel = p.sel;
      anchor = sel ? sel[0] : null;
      applySel();
      updateLinks();
      updateStatus();
      section.scrollIntoView({ block: 'start', behavior: REDUCED ? 'auto' : 'smooth' });
      if (sel) scrollToLine(sel[0]);
      return true;
    }
    await selectRepo(st, p.path ? { path: p.path } : {});
    section.scrollIntoView({ block: 'start', behavior: 'auto' });
    if (cur !== st || st.status !== 'ready' || !p.path) return true;
    await openFile(p.path, { sel: p.sel, scroll: true });
    return true;
  }

  /* ---------- Quick open (Ctrl/Cmd+P) ---------- */
  let qoResults = [];
  let qoIndex = 0;
  let qoOpener = null;
  function fuzzy(q, path) {
    const s = path.toLowerCase();
    const ns = s.lastIndexOf('/') + 1;
    if (!q) return { score: -path.length, hits: [] };
    let i = s.indexOf(q, ns);
    if (i >= 0) return { score: 1000 - (i - ns) * 2 - path.length * 0.1, hits: [[i, i + q.length]] };
    i = s.indexOf(q);
    if (i >= 0) return { score: 600 - i - path.length * 0.1, hits: [[i, i + q.length]] };
    const hits = [];
    let pos = 0;
    let gaps = 0;
    for (const ch of q) {
      const j = s.indexOf(ch, pos);
      if (j < 0) return null;
      if (hits.length && hits[hits.length - 1][1] === j) hits[hits.length - 1][1] = j + 1;
      else { if (hits.length) gaps += j - pos; hits.push([j, j + 1]); }
      pos = j + 1;
    }
    return { score: 300 - gaps * 3 - hits.length * 5 + (hits[0][0] >= ns ? 50 : 0) - path.length * 0.1, hits };
  }
  function markedText(text, offset, hits) {
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const [a0, b0] of hits) {
      const a = Math.max(0, a0 - offset);
      const b = Math.min(text.length, b0 - offset);
      if (b <= a || a < at) continue;
      if (a > at) frag.appendChild(document.createTextNode(text.slice(at, a)));
      frag.appendChild(h('mark', null, text.slice(a, b)));
      at = b;
    }
    if (at < text.length) frag.appendChild(document.createTextNode(text.slice(at)));
    return frag;
  }
  function renderQuick() {
    const q = el.quickInput.value.trim().toLowerCase();
    qoResults = [];
    for (const [path] of cur.files) {
      const r = fuzzy(q, path);
      if (r) qoResults.push({ path, score: r.score, hits: r.hits });
    }
    qoResults.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    qoResults = qoResults.slice(0, 50);
    qoIndex = 0;
    clear(el.quickList);
    if (!qoResults.length) {
      const li = h('li', 'cv-qo-none', 'No matching files');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-disabled', 'true');
      el.quickList.appendChild(li);
      el.quickInput.removeAttribute('aria-activedescendant');
      return;
    }
    qoResults.forEach((r, i) => {
      const li = h('li');
      li.id = 'cvqo-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('data-index', String(i));
      const ic = iconFor(r.path);
      li.appendChild(icon(ic[0], 'fi ' + ic[1]));
      const name = basename(r.path);
      const ns = r.path.length - name.length;
      const nm = h('span');
      nm.appendChild(markedText(name, ns, r.hits));
      li.appendChild(nm);
      li.appendChild(h('span', 'cv-qo-path', dirname(r.path)));
      el.quickList.appendChild(li);
    });
    markQuick();
  }
  function markQuick() {
    Array.prototype.forEach.call(el.quickList.children, (li, i) => li.setAttribute('aria-selected', i === qoIndex ? 'true' : 'false'));
    const act = $('cvqo-' + qoIndex);
    if (act) { el.quickInput.setAttribute('aria-activedescendant', act.id); act.scrollIntoView({ block: 'nearest' }); }
  }
  function openQuick() {
    if (!cur || cur.status !== 'ready') return;
    qoOpener = document.activeElement;
    el.quick.hidden = false;
    el.quickInput.value = '';
    renderQuick();
    el.quickInput.focus();
  }
  function closeQuick(restore) {
    if (el.quick.hidden) return;
    el.quick.hidden = true;
    if (restore !== false && qoOpener && typeof qoOpener.focus === 'function' && document.contains(qoOpener)) qoOpener.focus();
    qoOpener = null;
  }
  function pickQuick(i) {
    const r = qoResults[i];
    if (!r) return;
    closeQuick(false);
    openFile(r.path, { updateHash: true }).then(() => { if (cur.nodes && cur.nodes.get(r.path)) focusNode(cur.nodes.get(r.path).btn); });
    el.view.focus({ preventScroll: true });
  }

  /* ---------- Copy / download ---------- */
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(() => true, () => legacyCopy(text));
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
  let copyTimer = null;
  function onCopy() {
    if (!file || typeof file.text !== 'string') return;
    let text = file.text;
    if (sel && file.lines) text = text.split('\n').slice(sel[0] - 1, sel[1]).join('\n');
    copyText(text).then((ok) => {
      clearTimeout(copyTimer);
      el.copyLabel.textContent = ok ? 'Copied' : 'Copy failed';
      el.copy.classList.toggle('is-done', ok);
      announce(ok ? (sel ? `Copied lines ${sel[0]} to ${sel[1]}` : 'Copied file contents') : 'Copy failed');
      copyTimer = setTimeout(() => { el.copyLabel.textContent = 'Copy'; el.copy.classList.remove('is-done'); }, 1600);
    });
  }
  async function onDownload() {
    const st = cur;
    if (!st || !file) return;
    const f = file;
    if (f.size > MAX_PREVIEW) { window.open(rawUrl(st.cfg, f.path), '_blank', 'noopener'); return; }
    let bytes = f.bytes;
    if (!bytes) {
      try { bytes = (await fetchBytes(st, f.path)).bytes; } catch (e) { window.open(rawUrl(st.cfg, f.path), '_blank', 'noopener'); return; }
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = basename(f.path);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    announce('Downloading ' + basename(f.path));
  }

  /* ---------- Events ---------- */
  function userOpen(path) { openFile(path, { updateHash: true }); }

  el.repos.addEventListener('click', (e) => {
    const b = e.target.closest('[data-repo]');
    if (!b) return;
    const st = repos.get(b.getAttribute('data-repo'));
    if (!st || st === cur) return;
    if (location.hash.indexOf('#code/') === 0) {
      try { history.replaceState(history.state, '', '#code/' + encodeURIComponent(st.cfg.id)); } catch (err) { /* ignore */ }
    }
    selectRepo(st).then(() => { if (cur === st && st.active && location.hash.indexOf('#code/') === 0) setHash(); });
  });

  el.tree.addEventListener('click', (e) => {
    const b = e.target.closest('.cv-node');
    if (!b || !cur) return;
    const path = b.getAttribute('data-path');
    focusNode(b);
    if (b.getAttribute('data-kind') === 'dir') setExpanded(cur, path, b.getAttribute('aria-expanded') !== 'true');
    else userOpen(path);
  });
  el.tree.addEventListener('keydown', onTreeKey);
  el.filter.addEventListener('input', applyFilter);
  el.filter.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { const v = visibleNodes(); if (v.length) { e.preventDefault(); focusNode(v[0]); } }
    if (e.key === 'Escape' && el.filter.value) { el.filter.value = ''; applyFilter(); }
  });
  el.select.addEventListener('change', () => { if (el.select.value) userOpen(el.select.value); });

  el.tabs.addEventListener('click', (e) => {
    const c = e.target.closest('[data-close]');
    if (c) { closeTab(c.getAttribute('data-close')); return; }
    const t = e.target.closest('.cv-tab-open');
    if (t && cur && t.getAttribute('data-path') !== cur.active) userOpen(t.getAttribute('data-path'));
  });
  el.tabs.addEventListener('auxclick', (e) => {
    const t = e.target.closest('.cv-tab');
    if (e.button === 1 && t) { e.preventDefault(); closeTab(t.querySelector('.cv-tab-open').getAttribute('data-path')); }
  });

  el.crumbs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-crumb]');
    if (!b || !cur) return;
    const p = b.getAttribute('data-crumb');
    if (!p) { el.tree.scrollTop = 0; const first = el.tree.querySelector('.cv-node'); if (first && first.getClientRects().length) focusNode(first); return; }
    revealInTree(cur, p + '/x');
    setExpanded(cur, p, true);
    const n = cur.nodes.get(p);
    if (n && n.btn.getClientRects().length) { focusNode(n.btn); n.btn.scrollIntoView({ block: 'nearest' }); }
  });

  // Line numbers: click selects a line, shift-click extends to a range.
  el.view.addEventListener('mousedown', (e) => { if (e.shiftKey && e.target.closest('.ln-n')) e.preventDefault(); });
  el.view.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-cv-path]');
    if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); userOpen(a.getAttribute('data-cv-path')); return; }
    const n = e.target.closest('.ln-n');
    if (!n || !file || !file.lines) return;
    const line = parseInt(n.textContent, 10);
    if (e.shiftKey && anchor) sel = [Math.min(anchor, line), Math.max(anchor, line)];
    else if (sel && sel[0] === line && sel[1] === line) { sel = null; anchor = null; }
    else { sel = [line, line]; anchor = line; }
    applySel();
    updateLinks();
    updateStatus();
    setHash();
  });

  el.wrap.addEventListener('click', () => {
    const on = !root.classList.contains('is-wrap');
    root.classList.toggle('is-wrap', on);
    el.wrap.setAttribute('aria-pressed', on ? 'true' : 'false');
    lsSet('wrap', on);
  });
  el.preview.addEventListener('click', () => {
    mdPreview = !mdPreview;
    lsSet('mdPreview', mdPreview);
    updateLinks();
    if (file && typeof file.text === 'string') renderTextView();
  });
  el.copy.addEventListener('click', onCopy);
  el.download.addEventListener('click', onDownload);
  [el.raw, el.github].forEach((a) => a.addEventListener('click', (e) => { if (a.getAttribute('aria-disabled') === 'true') e.preventDefault(); }));
  el.retry.addEventListener('click', () => { if (cur) { cur.status = 'idle'; cur.loading = null; selectRepo(cur); } });

  el.quickBtn.addEventListener('click', openQuick);
  el.quickInput.addEventListener('input', renderQuick);
  el.quickInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (qoResults.length) { qoIndex = (qoIndex + 1) % qoResults.length; markQuick(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (qoResults.length) { qoIndex = (qoIndex - 1 + qoResults.length) % qoResults.length; markQuick(); } }
    else if (e.key === 'Enter') { e.preventDefault(); pickQuick(qoIndex); }
    else if (e.key === 'Escape') { e.preventDefault(); closeQuick(); }
    else if (e.key === 'Tab') { e.preventDefault(); }
  });
  el.quickList.addEventListener('click', (e) => {
    const li = e.target.closest('[data-index]');
    if (li) pickQuick(parseInt(li.getAttribute('data-index'), 10));
  });
  el.quick.addEventListener('mousedown', (e) => { if (e.target === el.quick) { e.preventDefault(); closeQuick(); } });

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (e.key !== 'p' && e.key !== 'P')) return;
    if (root.hidden || !cur || cur.status !== 'ready') return;
    const r = root.getBoundingClientRect();
    const inView = r.top < window.innerHeight * 0.6 && r.bottom > window.innerHeight * 0.4;
    if (root.contains(document.activeElement) || inView) { e.preventDefault(); openQuick(); }
  });
  window.addEventListener('hashchange', () => { if (parseHash(location.hash)) openFromHash(); });

  /* ---------- Init: build the shell now, load data when the section is near ---------- */
  root.hidden = false;
  buildRepoButtons();
  if (/Mac|iPhone|iPad/.test(navigator.platform || '')) el.quickKbd.textContent = '\u2318 P';
  if (lsGet('wrap')) { root.classList.add('is-wrap'); el.wrap.setAttribute('aria-pressed', 'true'); }
  mdPreview = !!lsGet('mdPreview');
  el.stBranch.textContent = SOURCE_REPOS[0].branch;
  showMessage({ title: 'Source viewer', text: 'Files load from GitHub when this section comes into view.' });
  updateLinks();

  function start() {
    if (started) return;
    selectRepo(repos.get(SOURCE_REPOS[0].id));
  }
  const deep = parseHash(location.hash);
  if (deep && repos.has(deep.id)) {
    openFromHash();
  } else if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) { io.disconnect(); start(); }
    }, { rootMargin: '600px 0px' });
    io.observe(section);
  } else {
    start();
  }
})();
