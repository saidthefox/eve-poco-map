const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadJson(filename) {
  const filepath = path.join(DATA_DIR, filename);
  if (fs.existsSync(filepath)) {
    return JSON.parse(fs.readFileSync(filepath, 'utf8'));
  }
  return null;
}

function saveJson(filename, data) {
  ensureDir();
  const filepath = path.join(DATA_DIR, filename);
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2));
}

// ============================================================
// Journal cache — accumulates entries over time, deduped by ID
// File: journal_division_N.json = array of journal entries
// ============================================================

function getJournalCacheFile(division) {
  return `journal_division_${division}.json`;
}

/**
 * Load cached journal entries for a division
 * @returns {Array} sorted by date descending
 */
function loadJournal(division) {
  return loadJson(getJournalCacheFile(division)) || [];
}

/**
 * Merge new entries into the journal cache.
 * Deduplicates by entry ID. Returns the full merged array.
 */
function mergeJournal(division, newEntries) {
  const existing = loadJournal(division);
  const byId = new Map();

  // Index existing entries
  for (const entry of existing) {
    byId.set(entry.id, entry);
  }

  // Merge new entries (overwrite if same ID, in case data updated)
  for (const entry of newEntries) {
    byId.set(entry.id, entry);
  }

  // Sort by date descending
  const merged = Array.from(byId.values())
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  saveJson(getJournalCacheFile(division), merged);
  return merged;
}

// ============================================================
// Structures cache — point-in-time snapshot
// ============================================================

function loadStructures() {
  return loadJson('structures_cache.json');
}

function saveStructures(structures) {
  saveJson('structures_cache.json', {
    data: structures,
    fetched_at: new Date().toISOString(),
  });
}

// ============================================================
// Wallet balance cache — point-in-time snapshot, per-corp
// ============================================================

function loadWalletBalance(corpId) {
  if (corpId) {
    return loadJson(`wallet_balance_${corpId}.json`);
  }
  return loadJson('wallet_balance_cache.json');
}

function saveWalletBalance(corpId, wallets) {
  saveJson(`wallet_balance_${corpId}.json`, {
    corporation_id: corpId,
    data: wallets,
    fetched_at: new Date().toISOString(),
  });
}

// ============================================================
// Wallet balance history — append snapshots over time, per-corp
// ============================================================

function appendWalletHistory(corpId, wallets) {
  const filename = `wallet_history_${corpId}.json`;
  const history = loadJson(filename) || [];
  history.push({
    timestamp: new Date().toISOString(),
    corporation_id: corpId,
    divisions: wallets.map(w => ({ division: w.division, balance: w.balance })),
    total: wallets.reduce((sum, w) => sum + (w.balance || 0), 0),
  });
  // Keep max 1 year of hourly snapshots (~8760 entries)
  if (history.length > 10000) {
    history.splice(0, history.length - 10000);
  }
  saveJson(filename, history);
}

module.exports = {
  loadJson,
  saveJson,
  loadJournal,
  mergeJournal,
  loadStructures,
  saveStructures,
  loadWalletBalance,
  saveWalletBalance,
  appendWalletHistory,
};
