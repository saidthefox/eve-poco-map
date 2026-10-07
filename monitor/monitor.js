// ============================================================
// EVE Monitor Dashboard — Multi-Corp
// ============================================================

const NGAI_TAHU = 98671032;
const CHERRY = 98646674;
const QUARTER_MACHINES = 98762603;
const KIWIS = 98269900;

const state = {
  activeTab: {
    fuel: NGAI_TAHU,
    wallet: NGAI_TAHU,
    income: NGAI_TAHU,
    journal: NGAI_TAHU,
  },
  incomeDays: {
    [NGAI_TAHU]: 30,
    [KIWIS]: 30,
  },
  cherryDays: 30,
  qmDays: 30,
  summaries: null,
  lastStructures: [],
  lastWalletData: [],
  journalEntries: [],
  journalTotal: 0,
  journalPage: 1,
  journalHasMore: false,
  journalLoading: false,
  journalSort: { dir: 'asc' },
  journalFilter: null,
};

// ============================================================
// Helpers
// ============================================================

function formatIsk(amount) {
  if (amount == null) return '—';
  const abs = Math.abs(amount);
  if (abs >= 1e9) return (amount / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return (amount / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return (amount / 1e3).toFixed(0) + 'K';
  return amount.toFixed(0);
}

function formatIskFull(amount) {
  if (amount == null) return '—';
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ISK';
}

function formatCountdown(dateStr) {
  if (!dateStr) return { text: 'Unknown', cls: 'fuel-unknown' };
  const diff = new Date(dateStr) - Date.now();
  if (diff <= 0) return { text: 'EXPIRED', cls: 'fuel-red' };

  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));

  let cls = 'fuel-green';
  if (days < 3) cls = 'fuel-red';
  else if (days < 7) cls = 'fuel-yellow';

  if (days > 0) return { text: `${days}d ${hours}h`, cls };
  return { text: `${hours}h`, cls };
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${month}-${day} ${hours}:${mins}`;
}

function humanizeRefType(refType) {
  return (refType || 'unknown')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (res.status === 401) {
    window.location.href = '/';
    throw new Error('Not authenticated');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// ============================================================
// War status
// ============================================================

async function loadWars() {
  const el = document.getElementById('war-status');
  try {
    const data = await fetchJson('/api/monitor/wars');
    if (data.at_war) {
      el.className = 'status-bar at-war';
      const warDescs = data.wars.map(w => {
        const isAggressor = w.our_role === 'aggressor';
        const enemyCorp     = isAggressor ? w.defender_name     : w.aggressor_name;
        const enemyAlliance = isAggressor ? w.defender_alliance : w.aggressor_alliance;
        const enemyLabel = enemyAlliance ? `${enemyCorp} (${enemyAlliance})` : enemyCorp;
        return `<strong>${w.corp_name}</strong> vs ${enemyLabel} <em>${w.our_role}</em>`;
      }).join(' &middot; ');
      el.innerHTML = `<span class="war-label">AT WAR</span><span class="war-detail">${warDescs}</span>`;
    } else {
      el.className = 'status-bar no-war';
      el.innerHTML = '<span style="color:#5a6">No active wars</span>';
    }
  } catch (e) {
    el.className = 'status-bar';
    el.innerHTML = '<span style="color:#555">War status unavailable</span>';
  }
}

// ============================================================
// Render functions — pure rendering from state, no API calls
// ============================================================

function renderIncome(corpId) {
  const el = document.getElementById('ngai-income-content');
  const days = state.incomeDays[corpId] || 30;
  const key = `${corpId}:${days}`;
  const data = state.summaries && state.summaries.income[key];

  if (!data) {
    el.innerHTML = '<div class="loading">No data</div>';
    return;
  }

  let html = '';

  // Daily-average header: selected period on the left (changes), all-time on the right (steady)
  const allTime = state.summaries.income[`${corpId}:0`];
  const allTimeAvg = allTime ? allTime.avg_daily_income : 0;
  const periodAvg = data.avg_daily_income || 0;
  const periodLbl = data.days > 0 ? `${data.days}d` : 'all';
  html += '<div class="fuel-summary">';
  html += `<span class="fuel-summary-total">${formatIsk(periodAvg)}/day (${periodLbl})</span>`;
  html += `<span class="fuel-summary-cost">${formatIsk(allTimeAvg)}/day all-time</span>`;
  html += '</div>';

  html += '<div class="income-section-label">Income</div>';
  for (const item of data.income.slice(0, 15)) {
    html += `<div class="income-row">
      <span class="income-type">${humanizeRefType(item.ref_type)}</span>
      <span class="income-amount income-positive">+${formatIsk(item.total)}</span>
    </div>`;
  }
  html += `<div class="income-row income-total">
    <span class="income-type">Total Income</span>
    <span class="income-amount income-positive">+${formatIsk(data.total_income)}</span>
  </div>`;

  html += '<div class="income-section-label" style="margin-top:14px">Expenses</div>';
  for (const item of data.expenses.slice(0, 15)) {
    html += `<div class="income-row">
      <span class="income-type">${humanizeRefType(item.ref_type)}</span>
      <span class="income-amount income-negative">-${formatIsk(item.total)}</span>
    </div>`;
  }
  html += `<div class="income-row income-total">
    <span class="income-type">Total Expenses</span>
    <span class="income-amount income-negative">-${formatIsk(data.total_expenses)}</span>
  </div>`;

  const net = data.total_income - data.total_expenses;
  const netCls = net >= 0 ? 'income-positive' : 'income-negative';
  const netSign = net >= 0 ? '+' : '-';
  html += `<div class="income-row income-total">
    <span class="income-type">Net</span>
    <span class="income-amount ${netCls}">${netSign}${formatIsk(Math.abs(net))}</span>
  </div>`;

  const periodLabel = data.days > 0 ? `${data.days} days` : 'all time';
  html += `<div style="color:#444;font-size:0.7rem;margin-top:8px">${data.entry_count} entries over ${periodLabel}</div>`;
  el.innerHTML = html;
}

function renderPocoIncome(corpId, elId, days) {
  const el = document.getElementById(elId);
  const incomeEl = el.querySelector('.poco-income-section');
  if (!incomeEl) return;

  const key = `${corpId}:${days}`;
  const data = state.summaries && state.summaries.poco[key];

  if (!data) {
    incomeEl.innerHTML = '<div class="loading">No data</div>';
    return;
  }

  let html = '';

  // Daily-average header: selected period on the left (changes), all-time on the right (steady)
  const allTime = state.summaries.poco[`${corpId}:0`];
  const allTimeAvg = allTime ? allTime.avg_daily_income : 0;
  const periodAvg = data.avg_daily_income || 0;
  const periodLbl = days > 0 ? `${days}d` : 'all';
  html += '<div class="fuel-summary">';
  html += `<span class="fuel-summary-total">${formatIsk(periodAvg)}/day (${periodLbl})</span>`;
  html += `<span class="fuel-summary-cost">${formatIsk(allTimeAvg)}/day all-time</span>`;
  html += '</div>';

  const periodLabel = days > 0 ? `${days}d` : 'all time';
  html += `<div class="poco-section-label">${data.poco_count} POCOs &middot; ${periodLabel} &middot; ${formatIsk(data.total_income)} total</div>`;

  if (data.planets.length > 0) {
    html += '<div class="poco-planet-list">';
    for (const p of data.planets) {
      html += `<div class="poco-planet-row">
        <span class="poco-planet-name">${p.planet}</span>
        <span class="poco-planet-amount">${formatIsk(p.total)}</span>
      </div>`;
    }
    html += '</div>';
  } else {
    html += '<div style="color:#555;font-size:0.78rem">No POCO income in this period</div>';
  }

  html += `<div style="color:#444;font-size:0.68rem;margin-top:4px">${data.total_transactions} transactions</div>`;
  incomeEl.innerHTML = html;
}

// ============================================================
// POCO tile setup
// ============================================================

function initPocoTile(elId, walletData, corpId, stateKey) {
  const el = document.getElementById(elId);
  const wallet = Array.isArray(walletData) ? walletData.find(c => c.corporation_id === corpId) : null;
  const activeDays = state[stateKey];

  let html = '<div class="poco-tile">';

  // Wallet section
  html += '<div class="poco-wallet-section">';
  if (wallet) {
    html += `<div class="poco-wallet-total">${formatIskFull(wallet.total)}</div>`;
  } else {
    html += '<div style="color:#555;font-size:0.8rem">No wallet data</div>';
  }
  html += '</div>';

  // Day selector
  html += '<div class="income-controls">';
  for (const d of [7, 30, 180, 365, 0]) {
    const label = d === 0 ? 'All' : `${d}d`;
    const cls = d === activeDays ? 'income-days-btn active' : 'income-days-btn';
    html += `<button class="${cls}" data-days="${d}">${label}</button>`;
  }
  html += '</div>';

  // POCO income section
  html += '<div class="poco-income-section"><div class="loading">Loading...</div></div>';

  html += '</div>';
  el.innerHTML = html;

  // Bind day buttons — pure client-side switching
  el.querySelectorAll('.income-days-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const days = parseInt(btn.dataset.days);
      state[stateKey] = days;
      el.querySelectorAll('.income-days-btn').forEach(b =>
        b.classList.toggle('active', parseInt(b.dataset.days) === days)
      );
      renderPocoIncome(corpId, elId, days);
    });
  });
}

// ============================================================
// Data loaders — fetch from server
// ============================================================

function renderStructures(corpId) {
  const el = document.getElementById('ngai-fuel-content');
  const structures = state.lastStructures.filter(s => s.corporation_id === corpId);

  if (structures.length === 0) {
    el.innerHTML = '<div class="loading">No structures</div>';
    return;
  }

  // Aggregate fuel totals
  let totalFuelPerDay = 0;
  const byService = {};
  const unmappedServices = {};
  for (const s of structures) {
    if (!s.fuel) continue;
    totalFuelPerDay += s.fuel.fuel_per_day;
    for (const svc of s.fuel.service_breakdown) {
      if (!byService[svc.name]) {
        byService[svc.name] = { count: 0, fuel_per_hour: 0 };
      }
      byService[svc.name].count += 1;
      byService[svc.name].fuel_per_hour += svc.actual_fuel_per_hour;
    }
    for (const name of s.fuel.unmapped_online_services || []) {
      unmappedServices[name] = (unmappedServices[name] || 0) + 1;
    }
  }
  const totalIskPerDay = totalFuelPerDay * 18000;
  const totalIskPerMonth = totalIskPerDay * 30;

  // Fuel summary header
  let html = '<div class="fuel-summary">';
  html += `<span class="fuel-summary-total">${totalFuelPerDay.toLocaleString()} blocks/day</span>`;
  html += `<span class="fuel-summary-cost">${formatIsk(totalIskPerDay)}/day &middot; ${formatIsk(totalIskPerMonth)}/mo</span>`;
  html += '</div>';

  // Service breakdown bar
  const serviceList = Object.entries(byService)
    .sort((a, b) => b[1].fuel_per_hour - a[1].fuel_per_hour);
  html += '<div class="fuel-service-breakdown">';
  for (const [name, info] of serviceList) {
    const dailyFuel = info.fuel_per_hour * 24;
    html += `<span class="fuel-svc-chip">${name} <em>×${info.count}</em> ${dailyFuel}/d</span>`;
  }
  for (const [name, count] of Object.entries(unmappedServices).sort()) {
    html += `<span class="fuel-svc-chip fuel-svc-unmapped">Unmapped: ${name} <em>×${count}</em></span>`;
  }
  html += '</div>';

  // Structure table
  html += '<div class="panel-scroll"><table class="fuel-table"><thead><tr>';
  html += '<th>Structure</th><th>Fuel</th><th>Blocks/d</th><th>ISK/mo</th>';
  html += '</tr></thead><tbody>';
  for (const s of structures) {
    const fuel = formatCountdown(s.fuel_expires);
    const fuelInfo = s.fuel || {};
    const services = s.services.map(svc => svc.name).join(', ');
    html += `<tr>
      <td>
        <div class="structure-name">${s.name}</div>
        <div class="structure-system">${s.system_name} &middot; ${s.type_name}</div>
        ${services ? `<div class="structure-services">${services}</div>` : ''}
      </td>
      <td class="${fuel.cls}">${fuel.text}</td>
      <td style="color:#c0c0c0;font-family:'Courier New',monospace;font-size:0.78rem">${fuelInfo.fuel_per_day || 0}</td>
      <td style="color:#888;font-family:'Courier New',monospace;font-size:0.78rem">${formatIsk(fuelInfo.isk_per_month || 0)}</td>
    </tr>`;
  }
  html += '</tbody></table></div>';
  el.innerHTML = html;
}

async function loadStructures() {
  try {
    const allStructures = await fetchJson('/api/monitor/structures');
    state.lastStructures = allStructures;
    renderStructures(state.activeTab.fuel);
  } catch (e) {
    document.getElementById('ngai-fuel-content').innerHTML = `<div class="error-msg">${e.message}</div>`;
  }
}

function renderWallet(walletData, corpId) {
  const el = document.getElementById('ngai-wallet-content');
  const corp = Array.isArray(walletData) ? walletData.find(c => c.corporation_id === corpId) : null;
  if (!corp) {
    el.innerHTML = '<div class="loading">No wallet data</div>';
    return;
  }
  let html = `<div class="wallet-total">${formatIskFull(corp.total)}</div>`;
  html += '<div class="wallet-divisions">';
  const activeDivisions = (corp.divisions || []).filter(d => d.balance > 0);
  for (const d of activeDivisions) {
    html += `<div class="wallet-division">
      <span class="wallet-division-name">Division ${d.division}</span>
      <span class="wallet-division-amount">${formatIsk(d.balance)}</span>
    </div>`;
  }
  html += '</div>';
  el.innerHTML = html;
}

async function loadWallets() {
  try {
    const corpsWallet = await fetchJson('/api/monitor/wallet/balance');
    state.lastWalletData = corpsWallet;
    renderWallet(corpsWallet, state.activeTab.wallet);
    return corpsWallet;
  } catch (e) {
    document.getElementById('ngai-wallet-content').innerHTML = `<div class="error-msg">${e.message}</div>`;
    return [];
  }
}

async function loadSummaries() {
  try {
    state.summaries = await fetchJson('/api/monitor/all-summaries');
  } catch (e) {
    console.error('Failed to load summaries:', e.message);
  }
}

function renderJournal() {
  const el = document.getElementById('ngai-journal-content');
  const entries = state.journalEntries;
  if (!entries || entries.length === 0) return;

  const savedScroll = el.scrollTop;

  const allTypes = [...new Set(entries.map(e => e.ref_type || 'unknown'))].sort();

  const filtered = state.journalFilter
    ? entries.filter(e => (e.ref_type || 'unknown') === state.journalFilter)
    : entries;
  const sorted = [...filtered].sort((a, b) => {
    const cmp = (a.ref_type || '').localeCompare(b.ref_type || '');
    return state.journalSort.dir === 'asc' ? cmp : -cmp;
  });

  // Filter chips (sticky)
  let html = '<div class="journal-filter-bar">';
  html += `<button class="journal-filter-chip${!state.journalFilter ? ' active' : ''}" data-type="">All</button>`;
  for (const type of allTypes) {
    const active = state.journalFilter === type ? ' active' : '';
    html += `<button class="journal-filter-chip${active}" data-type="${type}">${humanizeRefType(type)}</button>`;
  }
  html += '</div>';

  // Table
  const arrow = state.journalSort.dir === 'asc' ? ' ↑' : ' ↓';
  html += '<table class="journal-table"><thead><tr>';
  html += '<th>Date</th>';
  html += `<th><span id="journal-type-sort" style="cursor:pointer;user-select:none">Type${arrow}</span></th>`;
  html += '<th>Amount</th><th>Balance</th>';
  html += '</tr></thead><tbody>';

  for (const e of sorted) {
    const amtCls = (e.amount || 0) >= 0 ? 'journal-positive' : 'journal-negative';
    const sign = (e.amount || 0) >= 0 ? '+' : '';
    html += `<tr>
      <td class="journal-date">${formatDate(e.date)}</td>
      <td class="journal-type">${humanizeRefType(e.ref_type)}</td>
      <td class="journal-amount ${amtCls}">${sign}${formatIsk(e.amount)}</td>
      <td class="journal-amount" style="color:#666">${formatIsk(e.balance)}</td>
    </tr>`;
  }

  html += '</tbody></table>';

  // Footer
  const shownCount = sorted.length;
  const loadedCount = entries.length;
  const totalCount = state.journalTotal;
  let footerText = state.journalFilter
    ? `${shownCount} matching · ${loadedCount} loaded of ${totalCount}`
    : `${loadedCount} of ${totalCount} loaded`;
  if (state.journalLoading) {
    footerText = 'Loading more...';
  } else if (state.journalHasMore) {
    footerText += ' · scroll for more';
  }
  html += `<div class="journal-footer">${footerText}</div>`;

  el.innerHTML = html;
  el.scrollTop = savedScroll;

  el.querySelectorAll('.journal-filter-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      state.journalFilter = btn.dataset.type || null;
      renderJournal();
    });
  });

  document.getElementById('journal-type-sort').addEventListener('click', () => {
    state.journalSort.dir = state.journalSort.dir === 'asc' ? 'desc' : 'asc';
    renderJournal();
  });
}

async function loadJournal(corpId) {
  corpId = corpId || NGAI_TAHU;
  const el = document.getElementById('ngai-journal-content');
  el.innerHTML = '<div class="loading">Loading...</div>';
  state.journalEntries = [];
  state.journalPage = 1;
  state.journalFilter = null;
  try {
    const data = await fetchJson(
      `/api/monitor/wallet/journal?division=1&page=1&limit=100&corp=${corpId}`
    );
    state.journalEntries = data.entries || [];
    state.journalTotal = data.total;
    state.journalHasMore = state.journalEntries.length < data.total;

    if (state.journalEntries.length === 0) {
      el.innerHTML = '<div class="loading">No journal entries</div>';
      return;
    }
    renderJournal();
  } catch (e) {
    el.innerHTML = `<div class="error-msg">${e.message}</div>`;
  }
}

async function loadMoreJournal() {
  if (state.journalLoading || !state.journalHasMore) return;
  state.journalLoading = true;
  renderJournal();
  try {
    const corpId = state.activeTab.journal;
    const data = await fetchJson(
      `/api/monitor/wallet/journal?division=1&page=${state.journalPage + 1}&limit=100&corp=${corpId}`
    );
    state.journalEntries = state.journalEntries.concat(data.entries || []);
    state.journalPage++;
    state.journalHasMore = state.journalEntries.length < data.total;
  } catch (e) {
    console.error('Failed to load more journal entries:', e.message);
  } finally {
    state.journalLoading = false;
    renderJournal();
  }
}

// ============================================================
// Controls — pure client-side re-render, no API calls
// ============================================================

function setIncomeDays(days) {
  const corpId = state.activeTab.income;
  state.incomeDays[corpId] = days;
  document.querySelectorAll('#ngai-income-controls .income-days-btn').forEach(btn => {
    btn.classList.toggle('active', parseInt(btn.dataset.days) === days);
  });
  renderIncome(corpId);
}

function switchTab(panel, corpId) {
  state.activeTab[panel] = corpId;
  document.querySelectorAll(`#${panel}-tabs .panel-tab`).forEach(btn => {
    btn.classList.toggle('active', parseInt(btn.dataset.corp) === corpId);
  });
  if (panel === 'fuel') {
    renderStructures(corpId);
  } else if (panel === 'wallet') {
    renderWallet(state.lastWalletData, corpId);
  } else if (panel === 'income') {
    const days = state.incomeDays[corpId] || 30;
    document.querySelectorAll('#ngai-income-controls .income-days-btn').forEach(btn => {
      btn.classList.toggle('active', parseInt(btn.dataset.days) === days);
    });
    renderIncome(corpId);
  } else if (panel === 'journal') {
    state.journalFilter = null;
    loadJournal(corpId);
  }
}

// ============================================================
// Init + refresh
// ============================================================

async function loadAllPanels() {
  // Fetch summaries first (instant from server memory cache)
  await loadSummaries();

  // Render income panels immediately from cached summaries
  renderIncome(state.activeTab.income);

  // Fetch live data (structures, wallets, wars, journal) in waves
  loadWars();
  loadStructures();

  const walletData = await loadWallets();

  // Init POCO tiles with wallet + render income from summaries
  initPocoTile('cherry-content', walletData, CHERRY, 'cherryDays');
  initPocoTile('qm-content', walletData, QUARTER_MACHINES, 'qmDays');
  renderPocoIncome(CHERRY, 'cherry-content', state.cherryDays);
  renderPocoIncome(QUARTER_MACHINES, 'qm-content', state.qmDays);

  // Journal (reads from disk cache, no ESI)
  loadJournal(state.activeTab.journal);
}

document.addEventListener('DOMContentLoaded', () => {
  loadAllPanels();

  // Income day buttons — client-side only
  document.querySelectorAll('#ngai-income-controls .income-days-btn').forEach(btn => {
    btn.addEventListener('click', () => setIncomeDays(parseInt(btn.dataset.days)));
  });

  // Tab buttons — delegate via data-panel on the container
  document.querySelectorAll('.panel-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      const panel = btn.closest('.panel-tabs').dataset.panel;
      const corpId = parseInt(btn.dataset.corp);
      switchTab(panel, corpId);
    });
  });

  // Journal infinite scroll
  document.getElementById('ngai-journal-content').addEventListener('scroll', function () {
    if (this.scrollTop + this.clientHeight >= this.scrollHeight - 80) {
      loadMoreJournal();
    }
  });

  // Export button
  const exportBtn = document.getElementById('export-btn');
  exportBtn.addEventListener('click', async () => {
    exportBtn.disabled = true;
    exportBtn.textContent = 'Exporting...';
    try {
      const corpId = state.activeTab.journal;
      const res = await fetch(`/api/monitor/export?corp=${corpId}`);
      if (res.status === 429) {
        const body = await res.json();
        alert(body.error);
        exportBtn.disabled = false;
        exportBtn.textContent = 'Export';
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : 'eve-journal.csv';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      exportBtn.textContent = 'Exported';
      setTimeout(() => { exportBtn.textContent = 'Export'; exportBtn.disabled = false; }, 3000);
    } catch (e) {
      alert('Export failed: ' + e.message);
      exportBtn.disabled = false;
      exportBtn.textContent = 'Export';
    }
  });

  // Refresh every 60s
  setInterval(async () => {
    await loadStructures();
    const walletData = await loadWallets();
    await loadSummaries();
    renderIncome(state.activeTab.income);
    initPocoTile('cherry-content', walletData, CHERRY, 'cherryDays');
    initPocoTile('qm-content', walletData, QUARTER_MACHINES, 'qmDays');
    renderPocoIncome(CHERRY, 'cherry-content', state.cherryDays);
    renderPocoIncome(QUARTER_MACHINES, 'qm-content', state.qmDays);
    loadJournal(state.activeTab.journal);
  }, 60000);
});
