// Token Launch Radar — the dashboard page. It reads window.RADAR (data.js, written beside
// dashboard/ by main.ts from the same board that board.json carries) and renders the ranked
// board, its filters, a per-protocol detail drawer with the model's own arithmetic and the
// protocol's farm plan, and a Live view of the protocols whose token already trades — the
// peer set the model prices from. No network: every byte it shows arrived in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var state = { q: '', category: 'all', chain: 'all', watchOnly: false, tab: 'pre', sort: 'rank', dir: 1, selected: null };

  var usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFmt.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return Math.max(0, Math.round(days)) + ' days';
  }
  function fmtMult(n) { return '×' + Number(n).toFixed(3); }

  // The model, recomputed in the page from the row's own snapshot figures: the number it
  // produces is the number board.json carries, so the page and the board visibly agree.
  function impliedOf(row) {
    var m = row.model;
    return Math.max(1, Math.round(row.tvl_usd * m.peer_multiple * m.growth_multiplier * m.maturity_multiplier * m.breadth_multiplier));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  var categories = [];
  var chains = [];
  DATA.rows.forEach(function (r) {
    if (r.category && categories.indexOf(r.category) < 0) categories.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  categories.sort(); chains.sort();

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.watchOnly && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort, dir = state.dir;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'name') { va = a.name.toLowerCase(); vb = b.name.toLowerCase(); return (va < vb ? -1 : va > vb ? 1 : 0) * dir; }
      va = key === 'rank' ? a.rank : key === 'tvl' ? a.tvl_usd : key === 'growth' ? (a.change_7d || 0) : key === 'age' ? (a.age_days || 0) : a.implied_value_usd;
      vb = key === 'rank' ? b.rank : key === 'tvl' ? b.tvl_usd : key === 'growth' ? (b.change_7d || 0) : key === 'age' ? (b.age_days || 0) : b.implied_value_usd;
      return (vb - va) * (key === 'rank' ? -dir : dir) || a.rank - b.rank;
    });
    return rows;
  }

  var maxImplied = DATA.rows.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 1);
  var totalImplied = DATA.rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);

  function statCard(k, v, s) {
    return el('div', { 'class': 'stat' },
      el('div', { 'class': 'k', text: k }),
      el('div', { 'class': 'v', text: v }),
      el('div', { 'class': 's', text: s }));
  }

  function header() {
    return el('header', { 'class': 'hero' },
      el('span', { 'class': 'eyebrow' }, el('span', { 'class': 'dot' }), 'Token launch radar · model ' + DATA.model_version),
      el('h1', { text: 'Protocols that have not launched a token yet, ranked by what the launch would be worth.' }),
      el('p', { 'class': 'lede' },
        'Every protocol below records no token in the sealed DefiLlama snapshot of ' + DATA.as_of + '. ' +
        'Each is priced the way the market already prices live tokens of the same kind: its TVL times the ' +
        'median market-cap/TVL of its live peers, adjusted for its seven-day momentum, how long it has run ' +
        'with no token, and its chain reach. '),
      el('div', { 'class': 'stats' },
        statCard('Protocols scanned', String(DATA.protocols_size), 'every DefiLlama protocol at $5M+ TVL'),
        statCard('On the board', String(DATA.board_size), DATA.watchlist_size + ' watchlist · ' + DATA.early_size + ' early finds below the floor'),
        statCard('Combined implied value', fmtUsd(totalImplied), 'the whole pre-token universe, one model'),
        statCard('Live peers pricing it', String(DATA.peer_sample), 'median peer multiple ' + fmtMult(DATA.peer_global_median))));
  }

  function selectField(label, options, value, onchange) {
    var sel = el('select', { onchange: function (e) { onchange(e.target.value); } });
    options.forEach(function (o) {
      var opt = el('option', { value: o.v, text: o.t });
      if (o.v === value) opt.setAttribute('selected', '');
      sel.appendChild(opt);
    });
    return el('label', { 'class': 'fld' }, el('span', { 'class': 'lab', text: label }), sel);
  }

  function controls() {
    var search = el('input', { type: 'search', placeholder: 'Search name, slug or category…', value: state.q, 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; renderTable(); });
    var tabs = el('div', { 'class': 'tabs', role: 'group', 'aria-label': 'Board view' },
      el('button', { type: 'button', 'aria-pressed': state.tab === 'pre' ? 'true' : 'false', onclick: function () { state.tab = 'pre'; render(); }, text: 'Pre-token board' }),
      el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', onclick: function () { state.tab = 'live'; render(); }, text: 'Live tokens (the peers)' }));
    var watch = el('input', { type: 'checkbox', onchange: function (e) { state.watchOnly = e.target.checked; renderTable(); } });
    if (state.watchOnly) watch.setAttribute('checked', '');
    return el('section', { 'class': 'panel' },
      el('div', { 'class': 'controls' },
        tabs,
        el('label', { 'class': 'fld grow' }, el('span', { 'class': 'lab', text: 'Search' }), search),
        selectField('Category', [{ v: 'all', t: 'All categories' }].concat(categories.map(function (c) { return { v: c, t: c }; })), state.category, function (v) { state.category = v; renderTable(); }),
        selectField('Chain', [{ v: 'all', t: 'All chains' }].concat(chains.map(function (c) { return { v: c, t: c }; })), state.chain, function (v) { state.chain = v; renderTable(); }),
        el('label', { 'class': 'toggle' }, watch, 'Watchlist only')));
  }

  var tableHost = el('div');
  var countHost = el('div');

  function th(label, key, numeric) {
    var attrs = { 'class': (numeric ? 'num ' : '') + (key ? 'sortable' : ''), text: label };
    var node = el('th', attrs);
    if (key) {
      if (state.sort === key) node.appendChild(el('span', { 'class': 'arr', text: state.dir === 1 ? '▲' : '▼' }));
      node.addEventListener('click', function () {
        if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = 1; }
        renderTable();
      });
    }
    return node;
  }

  function boardTable() {
    var rows = visibleRows();
    countHost.textContent = rows.length + ' of ' + DATA.board_size + ' pre-token protocols shown · click a row for its detail and farm plan · click a column to sort';
    if (rows.length === 0) return el('div', { 'class': 'empty', text: 'No protocol matches those filters. Loosen the search or clear a filter.' });
    var head = el('tr', null,
      th('#', 'rank'), th('Protocol', 'name'), th('Category'), th('Chains'),
      th('TVL', 'tvl', true), th('7d', 'growth', true), th('Age', 'age', true), th('Peer ×', null, true), th('Implied value', 'implied', true));
    var body = el('tbody');
    rows.forEach(function (r) {
      var nameCell = el('td', null,
        el('span', { 'class': 'pname', text: r.name }),
        r.watchlist ? el('span', { 'class': 'watch', text: 'watchlist' }) : null,
        el('div', { 'class': 'pslug', text: r.slug }));
      var impliedCell = el('td', { 'class': 'num' },
        el('span', { 'class': 'implied', text: fmtUsd(r.implied_value_usd) }),
        el('div', { 'class': 'bar' }, el('i', { style: 'width:' + Math.max(2, Math.round(100 * r.implied_value_usd / maxImplied)) + '%' })));
      var tr = el('tr', { 'class': state.selected === r.slug ? 'selected' : '', onclick: function () { openDetail(r); } },
        el('td', { 'class': 'rank', text: String(r.rank) }),
        nameCell,
        el('td', null, el('span', { 'class': 'chip', text: r.category || 'Uncategorised' })),
        el('td', { text: r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') }),
        el('td', { 'class': 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { 'class': 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { 'class': 'num', text: fmtAge(r.age_days) }),
        el('td', { 'class': 'num', text: fmtMult(r.model.peer_multiple) }),
        impliedCell);
      body.appendChild(tr);
    });
    return el('div', { 'class': 'table-scroll' }, el('table', null, el('thead', null, head), body));
  }

  function liveTable() {
    countHost.textContent = DATA.live.length + ' live-token protocols, by market cap — these already trade, so the market sets their value; the board never ranks them, it learns from them';
    var head = el('tr', null, th('Protocol'), th('Symbol'), th('Category'), th('TVL', null, true), th('Market cap', null, true), th('Mcap / TVL', null, true), th('7d', null, true));
    var body = el('tbody');
    DATA.live.forEach(function (r) {
      body.appendChild(el('tr', null,
        el('td', null, el('span', { 'class': 'pname', text: r.name }), el('div', { 'class': 'pslug', text: r.slug })),
        el('td', null, el('span', { 'class': 'chip', text: r.symbol || '—' })),
        el('td', { text: r.category || 'Uncategorised' }),
        el('td', { 'class': 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { 'class': 'num implied', text: fmtUsd(r.mcap_usd) }),
        el('td', { 'class': 'num', text: r.mcap_usd && r.tvl_usd ? fmtMult(r.mcap_usd / r.tvl_usd) : 'n/a' }),
        el('td', { 'class': 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) })));
    });
    return el('div', { 'class': 'table-scroll' }, el('table', null, el('thead', null, head), body));
  }

  function renderTable() {
    tableHost.textContent = '';
    tableHost.appendChild(state.tab === 'pre' ? boardTable() : liveTable());
  }

  function closeDetail() {
    state.selected = null;
    var old = document.querySelector('.drawer-veil');
    if (old) old.remove();
    var d = document.querySelector('.drawer');
    if (d) d.remove();
    renderTable();
  }

  function openDetail(r) {
    closeDetail();
    state.selected = r.slug;
    renderTable();
    var m = r.model;
    var farm = el('ol', { 'class': 'farm' });
    r.farm_plan.forEach(function (s) {
      farm.appendChild(el('li', null, s.text,
        el('div', { 'class': 'meta' },
          el('span', { 'class': 'chip', text: 'Cost: ' + s.cost }),
          el('span', { 'class': 'chip', text: 'Time: ' + s.time }))));
    });
    function kv(k, v) { return el('div', { 'class': 'cell' }, el('div', { 'class': 'k', text: k }), el('div', { 'class': 'v', text: v })); }
    function mline(label, value, note) {
      return el('div', { 'class': 'model-line' },
        el('span', null, label, el('div', { 'class': 'model-note', text: note })),
        el('span', { 'class': 'mv', text: value }));
    }
    var drawer = el('aside', { 'class': 'drawer', 'aria-label': 'Protocol detail' },
      el('button', { 'class': 'closebtn', type: 'button', 'aria-label': 'Close detail', onclick: closeDetail, text: '✕' }),
      el('span', { 'class': 'eyebrow' }, 'Rank #' + r.rank + (r.watchlist ? ' · on the house watchlist' : ' · early find below the floor')),
      el('h2', { text: r.name }),
      el('div', { 'class': 'sub', text: r.slug + ' · ' + (r.category || 'Uncategorised') + ' · ' + (r.chains.join(', ') || 'no chains recorded') }),
      el('div', { 'class': 'kv' },
        kv('Implied value', fmtUsd(r.implied_value_usd)),
        kv('TVL', fmtUsd(r.tvl_usd)),
        kv('7-day TVL change', fmtPct(r.change_7d)),
        kv('Running since', r.listed_at || 'not recorded')),
      el('h3', { text: 'How this value is derived' }),
      mline('TVL (snapshot)', fmtUsd(r.tvl_usd), 'the protocol\u2019s own locked value, ' + DATA.as_of),
      mline('Peer multiple', fmtMult(m.peer_multiple), (r.category || 'its category') + ' median, ' + m.peer_sample + ' live peers, shrunk to the global median'),
      mline('Momentum', fmtMult(m.growth_multiplier), 'seven-day TVL change of ' + fmtPct(r.change_7d) + ', weighted 0.45 and clamped'),
      mline('Maturity', fmtMult(m.maturity_multiplier), fmtAge(r.age_days) + ' running with no token, capped at four years'),
      mline('Chain breadth', fmtMult(m.breadth_multiplier), r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ' of distribution'),
      mline('Implied value', fmtUsd(impliedOf(r)), 'recomputed here from the figures above — the same number board.json carries'),
      el('p', { 'class': 'model-note', text: 'This is the value a token would carry if it launched today and traded like its live peers. It is a pricing claim from the snapshot\u2019s own figures, not a prediction that a token will be issued.' }),
      el('h3', { text: 'Farm plan — what to do before any launch' }),
      farm,
      el('p', { 'class': 'model-note', text: 'Farming is a bet with real cost and smart-contract risk: the plan sizes it small, spreads it over weeks, and never pays anyone to claim.' }));
    document.body.appendChild(el('div', { 'class': 'drawer-veil', onclick: closeDetail }));
    document.body.appendChild(drawer);
  }

  function modelPanel() {
    var peers = el('tbody');
    DATA.peers.slice(0, 18).forEach(function (p) {
      peers.appendChild(el('tr', null,
        el('td', { text: p.category }),
        el('td', { 'class': 'num', text: String(p.peers) }),
        el('td', { 'class': 'num', text: fmtMult(p.median_ratio) }),
        el('td', { 'class': 'num', text: fmtMult(p.multiple_used) })));
    });
    return el('section', { 'class': 'panel' },
      el('h2', { 'class': 'sec', text: 'The model, in the open' }),
      el('div', { 'class': 'model-grid' },
        el('div', null,
          el('p', { 'class': 'body', text: 'No name is ever scored by hand. One function prices every protocol from the snapshot\u2019s own figures, and every multiplier a row received is printed in its detail view and stored in board.json.' }),
          el('div', { 'class': 'formula', text:
            'implied = TVL × peerMultiple(category) × growth × maturity × breadth\n' +
            'peerMultiple = median mcap/TVL of live peers in the category,\n' +
            '  winsorised to [0.01, 5], shrunk toward the global median\n' +
            '  (' + fmtMult(DATA.peer_global_median) + ' across ' + DATA.peer_sample + ' peers) by sample size\n' +
            'growth   = 1 + clamp(7d change, −50%, +100%) × 0.45\n' +
            'maturity = 0.70 + 0.45 × min(age, 4 yrs) / 4 yrs\n' +
            'breadth  = 1 + 0.04 × ln(1 + chains), capped ×1.12' }),
          el('p', { 'class': 'body', text: 'Protocols whose token already trades are never ranked: they are the peers. The house\u2019s product test is applied to every row, not just the watchlist: wrapped, staked, bridged and liquid-staking products of another protocol are excluded (WBTC is Bitcoin on Ethereum, not a launch), as are versioned pools and exchanges\u2019 own products. The house watchlist — $50M+ TVL, no token recorded, no parent product — is covered in full; the board then keeps going down to the snapshot\u2019s $5M floor, because a launch radar that only watches the biggest names finds nothing early.' })),
        el('div', null,
          el('h3', { 'class': 'lab', text: 'Peer multiples by category' }),
          el('div', { 'class': 'peers table-scroll' },
            el('table', null,
              el('thead', null, el('tr', null, th('Category'), th('Peers', null, true), th('Median', null, true), th('Used', null, true))),
              peers)))));
  }

  function render() {
    app.textContent = '';
    var wrap = el('div', { 'class': 'wrap' },
      header(),
      controls(),
      el('section', { 'class': 'panel' }, countHost, tableHost),
      modelPanel(),
      el('p', { 'class': 'foot', text: 'Source: ' + DATA.source + '. Snapshot as of ' + DATA.as_of + '; it does not move. An implied value is this entry\u2019s own claim about what a launch would be worth if the protocol\u2019s record stayed as it is — not a forecast, and not financial advice.' }));
    app.appendChild(wrap);
    app.setAttribute('aria-busy', 'false');
    renderTable();
  }

  render();
})();
