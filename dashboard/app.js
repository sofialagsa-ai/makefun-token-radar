// Token Launch Radar dashboard: renders window.RADAR (written by main.ts to
// /output/data.js) as a sortable, filterable board with a per-protocol detail
// view. No fetch, no network: everything on this page came with the page.
const R = window.RADAR;
const rows = R.rows;
const $ = (id) => document.getElementById(id);
const fmt$ = (n) => (n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : '$' + Math.round(n).toLocaleString('en-US'));
const pct = (v) => (v == null ? '—' : `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : ''}${Number(v).toFixed(1)}%</span>`);

$('kpis').innerHTML = [
  [rows.length, 'pre-token protocols ranked'],
  [R.watchlist_size, 'watchlist protocols covered'],
  [fmt$(rows.reduce((a, r) => a + r.implied_value_usd, 0)), 'total implied value'],
  [fmt$(rows[0].implied_value_usd), 'top implied value — ' + rows[0].name],
  [new Set(rows.map((r) => r.category)).size, 'categories covered'],
  [R.as_of, 'snapshot date'],
]
  .map(([v, l]) => `<div class="kpi"><b>${v}</b><small>${l}</small></div>`)
  .join('');

const movers = [...rows].filter((r) => r.change_7d_pct != null).sort((a, b) => b.change_7d_pct - a.change_7d_pct).slice(0, 6);
$('movers').innerHTML = movers
  .map((r) => `<div class="mover" data-slug="${r.slug}"><b>#${r.rank} ${r.name}</b>${pct(r.change_7d_pct)} 7d · TVL ${fmt$(r.tvl_usd)}<br><span class="mut">implied ${fmt$(r.implied_value_usd)}</span></div>`)
  .join('');
document.querySelectorAll('.mover').forEach((m) => (m.onclick = () => showDetail(m.dataset.slug)));

const catSel = $('cat');
[...new Set(rows.map((r) => r.category))].sort().forEach((c) => {
  const o = document.createElement('option');
  o.textContent = c;
  catSel.appendChild(o);
});

let sortK = 'rank';
let sortDir = 1;
function render() {
  const q = $('q').value.toLowerCase();
  const cat = catSel.value;
  const sig = $('sig').value;
  const min = +$('minTvl').value;
  const wlOnly = $('wlOnly').checked;
  const list = rows.filter(
    (r) =>
      (!q || (r.name + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().includes(q)) &&
      (!cat || r.category === cat) &&
      (!sig || r.launch_signal === sig) &&
      r.tvl_usd >= min &&
      (!wlOnly || r.on_watchlist),
  );
  list.sort((a, b) => {
    const x = a[sortK];
    const y = b[sortK];
    return (typeof x === 'string' ? x.localeCompare(y) : (x ?? 0) - (y ?? 0)) * sortDir;
  });
  $('tbody').innerHTML = list
    .map(
      (r) => `<tr class="row" data-slug="${r.slug}"><td>${r.rank}</td><td><b>${r.name}</b>${r.on_watchlist ? ' <span class="pill wl">watchlist</span>' : ''}</td><td>${r.category}</td><td class="num">${fmt$(r.tvl_usd)}</td><td class="num">${pct(r.change_7d_pct)}</td><td class="num">${r.chain_count}</td><td class="num"><b>${fmt$(r.implied_value_usd)}</b></td><td class="num">${r.radar_score}</td><td><span class="pill">${r.launch_signal}</span></td></tr>`,
    )
    .join('');
  $('count').textContent = list.length + ' protocols shown';
  document.querySelectorAll('tr.row').forEach((tr) => (tr.onclick = () => showDetail(tr.dataset.slug)));
}

function showDetail(slug) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  const d = $('detail');
  d.classList.add('open');
  const years = r.age_days >= 365 ? ` (${(r.age_days / 365).toFixed(1)} years)` : '';
  d.innerHTML = `<h2>#${r.rank} ${r.name} <span class="pill">${r.launch_signal}</span>${r.on_watchlist ? ' <span class="pill wl">watchlist</span>' : ''}</h2>
  <p>${r.category} · ${r.chain_count} chain(s): ${r.chains.join(', ') || '—'}<br>
  TVL <b>${fmt$(r.tvl_usd)}</b> · 7d ${r.change_7d_pct == null ? '—' : r.change_7d_pct.toFixed(1) + '%'} · tracked since ${r.listed_at || 'unknown'} · age ${r.age_days} days${years}<br>
  Implied launch value <b>${fmt$(r.implied_value_usd)}</b> (radar score ${r.radar_score})</p>
  <div class="factors">
    <div class="factor"><small>category multiple</small><b>×${r.category_multiple}</b></div>
    <div class="factor"><small>growth (7d)</small><b>×${r.growth_factor}</b></div>
    <div class="factor"><small>momentum (7d, capped)</small><b>×${r.momentum_factor}</b></div>
    <div class="factor"><small>breadth (chains)</small><b>×${r.breadth_factor}</b></div>
    <div class="factor"><small>maturity (age)</small><b>×${r.maturity_factor}</b></div>
  </div>
  <p class="mut">${r.note}</p>
  <h3>Farm plan</h3><ol>${r.farm_steps.map((s) => `<li>${s}</li>`).join('')}</ol>`;
  d.scrollIntoView({ behavior: 'smooth' });
}

document.querySelectorAll('th[data-k]').forEach((th) => {
  th.onclick = () => {
    const k = th.dataset.k;
    if (sortK === k) sortDir *= -1;
    else {
      sortK = k;
      sortDir = k === 'name' || k === 'category' ? 1 : -1;
    }
    render();
  };
});
['q', 'cat', 'sig', 'minTvl', 'wlOnly'].forEach((id) => $(id).addEventListener('input', render));
$('foot').textContent = `Data: ${R.source} · Model ${R.model.version}: ${R.model.formula} · Global median category multiple ×${R.model.global_median_multiple}. ${R.model.momentum_note} Renders offline from data.js — no network calls.`;
render();
