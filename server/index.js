const express = require('express');
const session = require('express-session');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const crypto = require('crypto');

const corpToken = require('./corp-token');
const dataCache = require('./data-cache');
const { calculateStructureFuel, FUEL_BLOCK_PRICE } = require('./fuel-calculator');

const app = express();
const PORT = process.env.PORT || 3001;
// Monitored corporations
const CORP_NAMES = {
  98671032: 'Ngai Tahu',
  98646674: 'Cherry.',
  98762603: 'QUARTER MACHINES',
  98269900: 'Kiwis in Space',
};
const MONITORED_CORP_IDS = Object.keys(CORP_NAMES).map(Number);

// Trust proxy (behind nginx + cloudflare)
app.set('trust proxy', 1);

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Session middleware
app.use(session({
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: {
    // TLS is terminated at Cloudflare; nginx→Express is plain HTTP
    // so secure must be false or the cookie won't be set
    secure: false,
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 1 week
    sameSite: 'lax'
  }
}));

// EVE SSO configuration
const EVE_SSO = {
  authorizeUrl: 'https://login.eveonline.com/v2/oauth/authorize',
  tokenUrl: 'https://login.eveonline.com/v2/oauth/token',
  clientId: process.env.ESI_CLIENT_ID,
  secretKey: process.env.ESI_SECRET_KEY,
  callbackUrl: process.env.ESI_CALLBACK_URL || 'https://eve.saidthefox.com/auth/callback',
};

// Allowed corporation IDs — empty array means allow all authenticated characters
const ALLOWED_CORP_IDS = process.env.ALLOWED_CORP_IDS
  ? process.env.ALLOWED_CORP_IDS.split(',').map(Number)
  : [];

// Allowed character IDs — specific characters allowed regardless of corp
const ALLOWED_CHAR_IDS = process.env.ALLOWED_CHAR_IDS
  ? process.env.ALLOWED_CHAR_IDS.split(',').map(Number)
  : [];

// ESI base URL
const ESI_BASE = 'https://esi.evetech.net/latest';

// Data directory for cached universe data
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ============================================================
// Auth middleware
// ============================================================
function requireAuth(req, res, next) {
  if (req.session && req.session.character) {
    return next();
  }
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  res.redirect('/');
}

// ============================================================
// Auth routes (unprotected)
// ============================================================

// Landing page — login or dashboard
app.get('/', (req, res) => {
  if (req.session && req.session.character) {
    return res.send(dashboardPage(req.session.character));
  }
  res.send(loginPage());
});

// Initiate EVE SSO login
app.get('/auth/login', (req, res) => {
  if (!EVE_SSO.clientId) {
    return res.status(500).send('EVE SSO not configured. Set ESI_CLIENT_ID and ESI_SECRET_KEY.');
  }
  const state = crypto.randomBytes(16).toString('hex');
  req.session.oauthState = state;
  // Explicitly save session before redirecting — otherwise the redirect
  // can fire before the session store finishes writing, and the callback
  // arrives with no oauthState in the session.
  req.session.save((err) => {
    if (err) {
      console.error('Session save error:', err);
      return res.status(500).send('Failed to initiate login');
    }
    const params = new URLSearchParams({
      response_type: 'code',
      redirect_uri: EVE_SSO.callbackUrl,
      client_id: EVE_SSO.clientId,
      scope: '',
      state: state,
    });
    res.redirect(`${EVE_SSO.authorizeUrl}?${params}`);
  });
});

// OAuth callback
app.get('/auth/callback', async (req, res) => {
  try {
    if (req.query.state !== req.session.oauthState) {
      return res.status(403).send('Invalid OAuth state — try logging in again.');
    }
    delete req.session.oauthState;

    // Exchange authorization code for token
    const tokenResponse = await axios.post(
      EVE_SSO.tokenUrl,
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: req.query.code,
      }).toString(),
      {
        auth: {
          username: EVE_SSO.clientId,
          password: EVE_SSO.secretKey,
        },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }
    );

    // Decode JWT payload to get character info
    const accessToken = tokenResponse.data.access_token;
    const jwtPayload = JSON.parse(
      Buffer.from(accessToken.split('.')[1], 'base64').toString()
    );
    const characterId = parseInt(jwtPayload.sub.split(':')[2], 10);
    const characterName = jwtPayload.name;

    // Check access: allowed character IDs bypass corp check; otherwise check corp
    const hasRestrictions = ALLOWED_CORP_IDS.length > 0 || ALLOWED_CHAR_IDS.length > 0;
    if (hasRestrictions) {
      if (ALLOWED_CHAR_IDS.includes(characterId)) {
        // Character explicitly allowed — skip corp lookup
      } else if (ALLOWED_CORP_IDS.length > 0) {
        const charInfo = await axios.get(`${ESI_BASE}/characters/${characterId}/`);
        const corpId = charInfo.data.corporation_id;
        if (!ALLOWED_CORP_IDS.includes(corpId)) {
          return res.send(accessDeniedPage(characterName, corpId));
        }
      } else {
        // Char IDs set but this char isn't in it, and no corp IDs set — deny
        return res.send(accessDeniedPage(characterName, 0));
      }
    }

    req.session.character = {
      id: characterId,
      name: characterName,
    };

    res.redirect('/');
  } catch (error) {
    console.error('EVE SSO callback error:', error.message);
    res.status(500).send('Authentication failed. Please try again.');
  }
});

// Logout
app.get('/auth/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

// Who-am-I endpoint for the frontend
app.get('/auth/me', (req, res) => {
  if (req.session && req.session.character) {
    return res.json(req.session.character);
  }
  res.status(401).json({ error: 'Not authenticated' });
});

// ============================================================
// Admin routes — corp data authorization (requires login)
// ============================================================
app.use('/admin', requireAuth);

// Initiate corp data authorization (separate EVE app with corp scopes)
app.get('/admin/authorize-corp', (req, res) => {
  const clientId = process.env.CORP_ESI_CLIENT_ID;
  if (!clientId) {
    return res.status(500).send('Corp ESI app not configured. Set CORP_ESI_CLIENT_ID and CORP_ESI_SECRET_KEY.');
  }
  const state = crypto.randomBytes(16).toString('hex');
  req.session.corpOauthState = state;
  req.session.save((err) => {
    if (err) {
      console.error('Session save error:', err);
      return res.status(500).send('Failed to initiate corp authorization');
    }
    const scopes = [
      'esi-wallet.read_corporation_wallets.v1',
      'esi-corporations.read_structures.v1',
      'esi-industry.read_corporation_mining.v1',
      'esi-mail.read_mail.v1',
      'esi-characters.read_notifications.v1',
      'esi-markets.read_corporation_orders.v1',
      'esi-markets.structure_markets.v1',
      'esi-universe.read_structures.v1',
      'esi-assets.read_corporation_assets.v1',
      'esi-industry.read_corporation_jobs.v1',
      'esi-contracts.read_corporation_contracts.v1',
      'esi-corporations.read_divisions.v1',
    ].join(' ');
    const params = new URLSearchParams({
      response_type: 'code',
      redirect_uri: 'https://eve.saidthefox.com/admin/authorize-corp/callback',
      client_id: clientId,
      scope: scopes,
      state: state,
    });
    res.redirect(`https://login.eveonline.com/v2/oauth/authorize?${params}`);
  });
});

// Corp authorization callback
app.get('/admin/authorize-corp/callback', async (req, res) => {
  try {
    if (req.query.state !== req.session.corpOauthState) {
      return res.status(403).send('Invalid OAuth state — try again.');
    }
    delete req.session.corpOauthState;

    const clientId = process.env.CORP_ESI_CLIENT_ID;
    const secretKey = process.env.CORP_ESI_SECRET_KEY;

    const tokenResponse = await axios.post(
      'https://login.eveonline.com/v2/oauth/token',
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: req.query.code,
      }).toString(),
      {
        auth: { username: clientId, password: secretKey },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }
    );

    const accessToken = tokenResponse.data.access_token;
    const jwtPayload = JSON.parse(
      Buffer.from(accessToken.split('.')[1], 'base64').toString()
    );
    const characterId = parseInt(jwtPayload.sub.split(':')[2], 10);
    const characterName = jwtPayload.name;

    // Look up character's corporation
    const charInfo = await axios.get(`${ESI_BASE}/characters/${characterId}/`);
    const corpId = charInfo.data.corporation_id;

    corpToken.saveToken({
      refresh_token: tokenResponse.data.refresh_token,
      character_id: characterId,
      character_name: characterName,
      corporation_id: corpId,
      authorized_at: new Date().toISOString(),
    });

    const corpName = CORP_NAMES[corpId] || `Corp ${corpId}`;
    console.log(`Corp token authorized: ${characterName} (${corpName}, ${corpId})`);
    res.send(`<html><body style="background:#0a0a0f;color:#c0c0c0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
      <div style="text-align:center">
        <p>Corp data authorized as <strong>${characterName}</strong></p>
        <p style="color:#888;margin-top:8px">${corpName} (${corpId})</p>
        <p style="color:#555;margin-top:16px;font-size:0.85rem">${corpToken.getAuthorizedCorps().length} of ${MONITORED_CORP_IDS.length} corps authorized</p>
        <p style="margin-top:16px"><a href="/admin/authorize-corp" style="color:#4a7;margin-right:16px">Authorize another corp</a><a href="/" style="color:#4a7">Back to dashboard</a></p>
      </div>
    </body></html>`);
  } catch (error) {
    console.error('Corp auth callback error:', error.message);
    res.status(500).send('Corp authorization failed. Please try again.');
  }
});

// Corp auth status
app.get('/admin/corp-status', (req, res) => {
  const allInfo = corpToken.getAllCorpInfo();
  res.json({
    authorized_corps: allInfo.map(c => ({
      ...c,
      corp_name: CORP_NAMES[c.corporation_id] || `Corp ${c.corporation_id}`,
    })),
    monitored_corps: MONITORED_CORP_IDS.map(id => ({
      corporation_id: id,
      corp_name: CORP_NAMES[id],
      authorized: corpToken.isAuthorized(id),
    })),
  });
});

// ============================================================
// Protected routes — everything below requires auth
// ============================================================
app.use('/api', requireAuth);
app.use('/map', requireAuth);
app.use('/monitor', requireAuth);

// ============================================================
// Helpers
// ============================================================
function loadCachedData(filename) {
  const filepath = path.join(DATA_DIR, filename);
  if (fs.existsSync(filepath)) {
    return JSON.parse(fs.readFileSync(filepath, 'utf8'));
  }
  return null;
}

function saveCachedData(filename, data) {
  const filepath = path.join(DATA_DIR, filename);
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2));
}

async function fetchWithRetry(url, retries = 3, delay = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await axios.get(url);
      return response.data;
    } catch (error) {
      if (i === retries - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
    }
  }
}

// Regions on the map: every region with high-sec space, plus Curse (NPC null), where QUARTER MACHINES
// has held offices since November 2026.
const EMPIRE_REGION_IDS = [
  10000001, 10000002, 10000016, 10000020, 10000028, 10000030,
  10000032, 10000033, 10000036, 10000037, 10000038, 10000042,
  10000043, 10000044, 10000048, 10000049, 10000052, 10000054,
  10000064, 10000065, 10000067, 10000068, 10000069,
  10000012, // Curse (NPC null)
];

// ============================================================
// API endpoints
// ============================================================

app.get('/api/regions', async (req, res) => {
  try {
    let regions = loadCachedData('regions.json');

    if (!regions) {
      console.log('Fetching regions from ESI...');
      const regionIds = await fetchWithRetry(`${ESI_BASE}/universe/regions/`);

      regions = [];
      for (const regionId of regionIds) {
        try {
          const regionData = await fetchWithRetry(`${ESI_BASE}/universe/regions/${regionId}/`);
          regions.push(regionData);
          console.log(`Fetched region: ${regionData.name}`);
        } catch (err) {
          console.error(`Failed to fetch region ${regionId}:`, err.message);
        }
      }

      saveCachedData('regions.json', regions);
    }

    const empireOnly = req.query.empire === 'true';
    if (empireOnly) {
      regions = regions.filter(r => EMPIRE_REGION_IDS.includes(r.region_id));
    }

    res.json(regions);
  } catch (error) {
    console.error('Error fetching regions:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/constellations/:id', async (req, res) => {
  try {
    const data = await fetchWithRetry(`${ESI_BASE}/universe/constellations/${req.params.id}/`);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/systems/:id', async (req, res) => {
  try {
    const data = await fetchWithRetry(`${ESI_BASE}/universe/systems/${req.params.id}/`);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/stargates/:id', async (req, res) => {
  try {
    const data = await fetchWithRetry(`${ESI_BASE}/universe/stargates/${req.params.id}/`);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/universe/empire', async (req, res) => {
  try {
    let universeData = loadCachedData('empire_universe.json');

    if (universeData) {
      console.log('Returning cached empire universe data');
      return res.json(universeData);
    }

    console.log('Building empire universe data... This may take a few minutes.');

    let regions = loadCachedData('regions.json');
    if (!regions) {
      console.log('Fetching all regions...');
      const regionIds = await fetchWithRetry(`${ESI_BASE}/universe/regions/`);
      regions = [];
      for (const regionId of regionIds) {
        try {
          const regionData = await fetchWithRetry(`${ESI_BASE}/universe/regions/${regionId}/`);
          regions.push(regionData);
        } catch (err) {
          console.error(`Failed to fetch region ${regionId}`);
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      saveCachedData('regions.json', regions);
    }

    const empireRegions = regions.filter(r => EMPIRE_REGION_IDS.includes(r.region_id));
    console.log(`Processing ${empireRegions.length} empire regions...`);

    const systems = {};
    const connections = new Set();

    for (const region of empireRegions) {
      console.log(`Processing region: ${region.name}`);

      for (const constellationId of region.constellations || []) {
        try {
          const constellation = await fetchWithRetry(`${ESI_BASE}/universe/constellations/${constellationId}/`);

          for (const systemId of constellation.systems || []) {
            try {
              const system = await fetchWithRetry(`${ESI_BASE}/universe/systems/${systemId}/`);

              systems[systemId] = {
                id: systemId,
                name: system.name,
                region_id: region.region_id,
                region_name: region.name,
                constellation_id: constellationId,
                constellation_name: constellation.name,
                security_status: system.security_status,
                position: system.position,
                stargates: system.stargates || [],
                planets: system.planets ? system.planets.length : 0,
              };

              for (const stargateId of system.stargates || []) {
                try {
                  const stargate = await fetchWithRetry(`${ESI_BASE}/universe/stargates/${stargateId}/`);
                  const destSystemId = stargate.destination.system_id;
                  const connKey = [systemId, destSystemId].sort().join('-');
                  connections.add(connKey);
                } catch (err) {
                  // Ignore stargate errors
                }
              }
            } catch (err) {
              console.error(`Failed to fetch system ${systemId}`);
            }

            await new Promise(resolve => setTimeout(resolve, 30));
          }
        } catch (err) {
          console.error(`Failed to fetch constellation ${constellationId}`);
        }
      }
    }

    universeData = {
      regions: empireRegions.map(r => ({
        id: r.region_id,
        name: r.name,
        constellations: r.constellations,
      })),
      systems: systems,
      connections: Array.from(connections).map(c => {
        const [from, to] = c.split('-').map(Number);
        return { from, to };
      }),
      fetchedAt: new Date().toISOString(),
    };

    saveCachedData('empire_universe.json', universeData);
    console.log('Empire universe data cached successfully!');

    res.json(universeData);
  } catch (error) {
    console.error('Error building universe data:', error);
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/poco', (req, res) => {
  try {
    const pocoData = req.body;
    saveCachedData('poco_data.json', pocoData);
    res.json({ success: true, count: Object.keys(pocoData).length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Helper: transform raw customs_offices array into { systemId: [poco, ...] }
function transformPocoRaw(rawPocoData, systemNameToId) {
  if (!rawPocoData.customs_offices || !Array.isArray(rawPocoData.customs_offices)) {
    return rawPocoData;
  }
  const out = {};
  rawPocoData.customs_offices.forEach(poco => {
    const systemId = systemNameToId[poco.system];
    if (systemId) {
      if (!out[systemId]) out[systemId] = [];
      out[systemId].push({
        planet_name: poco.location,
        owner: poco.corp,
        planet: poco.planet,
        first_seen: poco.first_seen,
        last_seen: poco.last_seen,
      });
    }
  });
  return out;
}

// Serve the snapshot (old) POCO data
app.get('/api/poco/snapshot', (req, res) => {
  try {
    const rawSnapshot = loadCachedData('poco_data_snapshot_2026-01-10.json');
    if (!rawSnapshot) return res.json({});

    const universeData = loadCachedData('empire_universe.json');
    if (!universeData || !universeData.systems) return res.json({});

    const systemNameToId = {};
    Object.entries(universeData.systems).forEach(([id, system]) => {
      systemNameToId[system.name] = id;
    });

    res.json(transformPocoRaw(rawSnapshot, systemNameToId));
  } catch (error) {
    console.error('Error loading POCO snapshot:', error);
    res.status(500).json({ error: error.message });
  }
});

// Compute diff between snapshot and current POCO data.
// Returns { systemId: { added: [...], removed: [...], changed: [...], unchanged: [...] } }
// Only systems with at least one change are included.
app.get('/api/poco/diff', (req, res) => {
  try {
    const universeData = loadCachedData('empire_universe.json');
    if (!universeData || !universeData.systems) return res.json({});

    const systemNameToId = {};
    Object.entries(universeData.systems).forEach(([id, system]) => {
      systemNameToId[system.name] = id;
    });

    const rawCurrent  = loadCachedData('poco_data.json') || {};
    const rawSnapshot = loadCachedData('poco_data_snapshot_2026-01-10.json') || {};

    const current  = transformPocoRaw(rawCurrent,  systemNameToId);
    const snapshot = transformPocoRaw(rawSnapshot, systemNameToId);

    const allSystemIds = new Set([...Object.keys(current), ...Object.keys(snapshot)]);
    const diff = {};

    for (const sysId of allSystemIds) {
      const cur  = current[sysId]  || [];
      const snap = snapshot[sysId] || [];

      // Key POCOs by planet label for comparison
      const curByPlanet  = Object.fromEntries(cur.map(p  => [p.planet, p]));
      const snapByPlanet = Object.fromEntries(snap.map(p => [p.planet, p]));
      const allPlanets   = new Set([...Object.keys(curByPlanet), ...Object.keys(snapByPlanet)]);

      const added = [], removed = [], changed = [], unchanged = [];

      for (const planet of allPlanets) {
        const c = curByPlanet[planet];
        const s = snapByPlanet[planet];
        if (c && !s) {
          added.push(c);
        } else if (!c && s) {
          removed.push(s);
        } else if (c && s && c.owner !== s.owner) {
          changed.push({ planet, old_owner: s.owner, new_owner: c.owner, ...c });
        } else if (c && s) {
          unchanged.push(c);
        }
      }

      if (added.length || removed.length || changed.length) {
        diff[sysId] = { added, removed, changed, unchanged };
      }
    }

    res.json(diff);
  } catch (error) {
    console.error('Error computing POCO diff:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/poco', (req, res) => {
  try {
    const rawPocoData = loadCachedData('poco_data.json') || {};

    if (rawPocoData.customs_offices && Array.isArray(rawPocoData.customs_offices)) {
      const universeData = loadCachedData('empire_universe.json');
      if (!universeData || !universeData.systems) {
        console.log('Warning: Universe data not loaded, cannot transform POCO data');
        return res.json({});
      }
      const systemNameToId = {};
      Object.entries(universeData.systems).forEach(([id, system]) => {
        systemNameToId[system.name] = id;
      });
      return res.json(transformPocoRaw(rawPocoData, systemNameToId));
    }

    res.json(rawPocoData);
  } catch (error) {
    console.error('Error loading POCO data:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// Monitor API endpoints — use corp token for ESI calls
// ============================================================

// Helper: fetch journal entries from ESI for a specific corp and merge into cache
async function fetchAndCacheJournal(corpId, division) {
  const cacheKey = `${corpId}_${division}`;
  let newEntries = [];
  for (let p = 1; p <= 10; p++) {
    try {
      const entries = await corpToken.esiGet(
        `/corporations/${corpId}/wallets/${division}/journal/`,
        corpId,
        { page: p }
      );
      if (!Array.isArray(entries) || entries.length === 0) break;
      newEntries = newEntries.concat(entries);
    } catch (e) {
      break;
    }
  }
  return dataCache.mergeJournal(cacheKey, newEntries);
}

// ============================================================
// Pre-computed summary cache
// ============================================================

const TIME_RANGES = [7, 30, 180, 365, 0]; // 0 = all time

const summaryCache = {
  lastUpdated: null,
  income: {},   // keyed by "corpId:days"
  poco: {},     // keyed by "corpId:days"
};

// Compute the effective period length (in days) for a filtered journal slice.
// For `days > 0`, uses the requested window clamped to available data span.
// For `days = 0` (all time), uses the span from oldest entry to now.
// Journal is sorted newest-first, so filtered[last] is the oldest entry.
function computePeriodDays(filtered, days) {
  if (filtered.length === 0) return Math.max(1, days || 1);
  const now = Date.now();
  const oldest = new Date(filtered[filtered.length - 1].date).getTime();
  const spanDays = (now - oldest) / (1000 * 60 * 60 * 24);
  if (days > 0) return Math.max(1, Math.min(days, spanDays));
  return Math.max(1, spanDays);
}

function computeIncomeSummary(journalEntries, corpId, days) {
  const cutoff = days > 0 ? new Date(Date.now() - days * 24 * 60 * 60 * 1000) : null;
  const filtered = cutoff ? journalEntries.filter(e => new Date(e.date) >= cutoff) : journalEntries;

  const income = {};
  const expenses = {};
  for (const entry of filtered) {
    const type = entry.ref_type || 'unknown';
    const amount = entry.amount || 0;
    if (amount > 0) {
      income[type] = (income[type] || 0) + amount;
    } else if (amount < 0) {
      expenses[type] = (expenses[type] || 0) + Math.abs(amount);
    }
  }

  const sortObj = (obj) => Object.entries(obj)
    .sort((a, b) => b[1] - a[1])
    .map(([type, total]) => ({ ref_type: type, total }));

  const totalIncome = Object.values(income).reduce((a, b) => a + b, 0);
  const totalExpenses = Object.values(expenses).reduce((a, b) => a + b, 0);
  const periodDays = computePeriodDays(filtered, days);

  return {
    days,
    division: 1,
    corps: [CORP_NAMES[corpId] || `Corp ${corpId}`],
    total_income: totalIncome,
    total_expenses: totalExpenses,
    income: sortObj(income),
    expenses: sortObj(expenses),
    entry_count: filtered.length,
    period_days: periodDays,
    avg_daily_income: totalIncome / periodDays,
    avg_daily_expenses: totalExpenses / periodDays,
    avg_daily_net: (totalIncome - totalExpenses) / periodDays,
  };
}

function computePocoSummary(journalEntries, corpId, days) {
  const cutoff = days > 0 ? new Date(Date.now() - days * 24 * 60 * 60 * 1000) : null;
  const filtered = cutoff ? journalEntries.filter(e => new Date(e.date) >= cutoff) : journalEntries;

  const pocoTypes = new Set(['planetary_export_tax', 'planetary_import_tax']);
  const pocoEntries = filtered.filter(e => pocoTypes.has(e.ref_type));

  const byPlanet = {};
  for (const entry of pocoEntries) {
    const reason = entry.reason || '';
    const match = reason.match(/(?:Export|Import) Duty for (.+)/);
    const planet = match ? match[1] : 'Unknown';

    if (!byPlanet[planet]) {
      byPlanet[planet] = { planet, export_tax: 0, import_tax: 0, total: 0, count: 0 };
    }
    const amt = entry.amount || 0;
    byPlanet[planet].total += amt;
    byPlanet[planet].count += 1;
    if (entry.ref_type === 'planetary_export_tax') {
      byPlanet[planet].export_tax += amt;
    } else {
      byPlanet[planet].import_tax += amt;
    }
  }

  const planets = Object.values(byPlanet).sort((a, b) => b.total - a.total);
  const grandTotal = planets.reduce((sum, p) => sum + p.total, 0);
  const periodDays = computePeriodDays(filtered, days);

  return {
    corporation_id: corpId,
    days,
    poco_count: planets.length,
    total_income: grandTotal,
    total_transactions: pocoEntries.length,
    planets,
    period_days: periodDays,
    avg_daily_income: grandTotal / periodDays,
  };
}

function precomputeSummaries() {
  const authorizedCorps = corpToken.getAuthorizedCorps();
  for (const corpId of authorizedCorps) {
    const cacheKey = `${corpId}_1`;
    const journal = dataCache.loadJournal(cacheKey);
    for (const days of TIME_RANGES) {
      summaryCache.income[`${corpId}:${days}`] = computeIncomeSummary(journal, corpId, days);
      summaryCache.poco[`${corpId}:${days}`] = computePocoSummary(journal, corpId, days);
    }
  }
  summaryCache.lastUpdated = new Date().toISOString();
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function backgroundRefresh() {
  const start = Date.now();
  const authorizedCorps = corpToken.getAuthorizedCorps();
  if (authorizedCorps.length === 0) {
    console.log('[bg] No authorized corps, skipping refresh');
    return;
  }

  console.log(`[bg] Refreshing journals for ${authorizedCorps.length} corps...`);
  for (const corpId of authorizedCorps) {
    try {
      await fetchAndCacheJournal(corpId, 1);
      console.log(`[bg] Fetched journal for corp ${corpId}`);
    } catch (e) {
      console.error(`[bg] Error fetching journal for corp ${corpId}:`, e.message);
    }
    if (corpId !== authorizedCorps[authorizedCorps.length - 1]) {
      await delay(1000);
    }
  }

  // Refresh the structures/fuel cache too — this is what the Discord bot reads
  // for fuel status, so it must be kept fresh independently of the monitor page.
  try {
    const structures = await refreshStructuresCache();
    console.log(`[bg] Refreshed structures cache (${structures.length} structures)`);
  } catch (e) {
    console.error('[bg] Error refreshing structures cache:', e.message);
  }

  // Moon mining (hourly; ESI caches these for an hour): extraction schedules and each refinery's
  // mining ledger, for poco-intel / the Wendy Lu desk. Added 2026-10-06.
  if (Date.now() - lastMiningRefresh > 55 * 60 * 1000) {
    lastMiningRefresh = Date.now();
    try {
      const n = await refreshMiningCache();
      console.log(`[bg] Refreshed mining cache (${n} observers)`);
    } catch (e) {
      console.error('[bg] Error refreshing mining cache:', e.message);
    }
  }

  // Corp management data (every 15 min; assets hourly): orders, fills, contracts, jobs, wallets and the
  // books of the corp's own market structures, for poco-intel / the Wendy Lu desk. Added 2026-11-02.
  if (Date.now() - lastCorpDataRefresh > 14 * 60 * 1000) {
    lastCorpDataRefresh = Date.now();
    try {
      const n = await refreshCorpDataCache();
      console.log(`[bg] Refreshed corp data cache (${n} corps)`);
    } catch (e) {
      console.error('[bg] Error refreshing corp data cache:', e.message);
    }
  }

  precomputeSummaries();
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`[bg] Refresh complete in ${elapsed}s — ${Object.keys(summaryCache.income).length} summaries cached`);
}

let lastMiningRefresh = 0;

// Moon extraction schedules and per-refinery mining ledgers (last 45 days) for every authorized corp whose
// login carries esi-industry.read_corporation_mining.v1. Writes mining_<corpId>.json next to the other caches.
async function refreshMiningCache() {
  let observersSeen = 0;
  const since = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
  for (const corpId of corpToken.getAuthorizedCorps()) {
    let extractions = [], observers = [];
    try {
      extractions = await corpToken.esiGet(`/corporation/${corpId}/mining/extractions/`, corpId) || [];
      const list = await corpToken.esiGet(`/corporation/${corpId}/mining/observers/`, corpId) || [];
      for (const o of list) {
        const entries = [];
        for (let p = 1; p <= 20; p++) {
          let page;
          try { page = await corpToken.esiGet(`/corporation/${corpId}/mining/observers/${o.observer_id}/`, corpId, { page: p }); }
          catch (e) { break; }  // past the last page ESI answers with an error
          if (!Array.isArray(page) || page.length === 0) break;
          entries.push(...page.filter(e => (e.last_updated || '') >= since));
          if (page.length < 1000) break;
        }
        observers.push({ ...o, entries });
        observersSeen++;
      }
    } catch (e) {
      console.error(`[bg] mining cache for corp ${corpId}: ${e.message}`);
      continue;  // no mining permission for this corp's login, or ESI trouble
    }
    saveCachedData(`mining_${corpId}.json`, { fetched_at: new Date().toISOString(), corp_id: corpId, extractions, observers });
  }
  return observersSeen;
}

let lastCorpDataRefresh = 0;
let lastAssetsRefresh = 0;

// Written whole to a temp file and renamed, so poco-intel never reads half a file.
function saveCachedDataAtomic(filename, data) {
  const filepath = path.join(DATA_DIR, filename);
  fs.writeFileSync(`${filepath}.tmp`, JSON.stringify(data));
  fs.renameSync(`${filepath}.tmp`, filepath);
}

// Every page of a paginated corp ESI route (ESI answers an error past the last page).
async function esiGetAllPages(esiPath, corpId, maxPages = 50) {
  const out = [];
  for (let p = 1; p <= maxPages; p++) {
    let page;
    try { page = await corpToken.esiGet(esiPath, corpId, { page: p }); }
    catch (e) { if (p === 1) throw e; break; }
    if (!Array.isArray(page) || page.length === 0) break;
    out.push(...page);
  }
  return out;
}

// ESI status of a failed call, so a login without a scope or role is told apart from ESI trouble.
function esiStatus(e) {
  return e && e.response ? e.response.status : null;
}

// Per corp, whatever its login's scopes and the character's roles allow (logins made before 2026-10-24 only
// read wallets, structures and mining, so their sections come back null with the reason):
//   orders_<corp>.json        open orders + 90-day order history
//   transactions_<corp>.json  market fills in every wallet division, merged by transaction_id, kept 365 days
//   contracts_<corp>.json     contracts (items for those still open), industry jobs, wallets + division names
//   assets_<corp>.json        every corp asset (hourly)
//   market_<structure>.json   the full order book of each of the corp's structures with a Market service online
async function refreshCorpDataCache() {
  const doAssets = Date.now() - lastAssetsRefresh > 55 * 60 * 1000;
  if (doAssets) lastAssetsRefresh = Date.now();
  const structures = (dataCache.loadStructures() || {}).data || [];
  let corps = 0;
  for (const corpId of corpToken.getAuthorizedCorps()) {
    const fetched_at = new Date().toISOString();
    const errors = {};
    let lastStatus = null;
    const get = async (key, fn) => {
      lastStatus = null;
      try { return await fn(); }
      catch (e) { lastStatus = esiStatus(e); errors[key] = lastStatus ? `ESI ${lastStatus}` : e.message; return null; }
    };

    const open = await get('orders', () => esiGetAllPages(`/corporations/${corpId}/orders/`, corpId));
    // A login from before 2026-10-24 has no market scope (nor the other new ones): skip it quietly.
    if (open === null && (lastStatus === 401 || lastStatus === 403)) continue;
    const history = await get('orders_history', () => esiGetAllPages(`/corporations/${corpId}/orders/history/`, corpId));
    saveCachedDataAtomic(`orders_${corpId}.json`, { fetched_at, corp_id: corpId, open, history, errors });

    const division = await get('divisions', () => corpToken.esiGet(`/corporations/${corpId}/divisions/`, corpId));
    const wallets = await get('wallets', () => corpToken.esiGet(`/corporations/${corpId}/wallets/`, corpId));

    // Fills: one page holds a division's last 30 days (up to 2,500); older fills live on only in this file.
    const txFile = `transactions_${corpId}.json`;
    const prior = loadCachedData(txFile) || { transactions: [] };
    const byId = new Map(prior.transactions.map(t => [t.transaction_id, t]));
    for (const w of wallets || [{ division: 1 }]) {
      const rows = await get(`transactions_${w.division}`,
        () => corpToken.esiGet(`/corporations/${corpId}/wallets/${w.division}/transactions/`, corpId));
      for (const t of rows || []) byId.set(t.transaction_id, { ...t, wallet_division: w.division });
    }
    const keepSince = new Date(Date.now() - 365 * 86400000).toISOString();
    const transactions = [...byId.values()].filter(t => t.date >= keepSince).sort((a, b) => (a.date < b.date ? 1 : -1));
    saveCachedDataAtomic(txFile, { fetched_at, corp_id: corpId, transactions, errors });

    const contracts = await get('contracts', () => esiGetAllPages(`/corporations/${corpId}/contracts/`, corpId, 10));
    for (const c of contracts || []) {
      if (c.status === 'outstanding' || c.status === 'in_progress') {
        c.items = await get(`contract_items_${c.contract_id}`,
          () => corpToken.esiGet(`/corporations/${corpId}/contracts/${c.contract_id}/items/`, corpId));
      }
    }
    const jobs = await get('industry_jobs', () => corpToken.esiGet(`/corporations/${corpId}/industry/jobs/`, corpId, { include_completed: true }));
    saveCachedDataAtomic(`contracts_${corpId}.json`, { fetched_at, corp_id: corpId, contracts, industry_jobs: jobs, wallets, divisions: division, errors });

    if (doAssets) {
      const assets = await get('assets', () => esiGetAllPages(`/corporations/${corpId}/assets/`, corpId, 100));
      if (assets) saveCachedDataAtomic(`assets_${corpId}.json`, { fetched_at, corp_id: corpId, assets });
    }

    for (const s of structures) {
      if (s.corporation_id !== corpId) continue;
      if (!(s.services || []).some(v => v.name === 'Market' && v.state === 'online')) continue;
      const book = await get(`market_${s.structure_id}`, () => esiGetAllPages(`/markets/structures/${s.structure_id}/`, corpId));
      if (book) {
        saveCachedDataAtomic(`market_${s.structure_id}.json`,
          { fetched_at, structure_id: s.structure_id, name: s.name, corp_id: corpId, orders: book });
      }
    }

    if (MAIL_CORPS.includes(corpId)) await refreshMailCache(corpId, get, fetched_at, errors);

    if (Object.keys(errors).length) console.error(`[bg] corp data for ${corpId}: ${JSON.stringify(errors)}`);
    corps++;
  }
  return corps;
}

// EVE mail of the login's own character, read-only (reading through ESI does not mark a mail read). Only the
// logins listed here: SamFox asked on 2026-11-02 for Wendy Lu's inbox (Ngai Tahu); the other corp logins are
// other characters whose mail nobody asked to have read.
const MAIL_CORPS = [98671032];

// mail_<corp>.json: every mail of the last 180 days the character sent or received (ESI lists the newest 50 per
// call, all labels), merged by mail_id; each body is fetched once. Labels and mailing-list names alongside.
async function refreshMailCache(corpId, get, fetched_at, errors) {
  const info = corpToken.getCorpInfo(corpId) || {};
  const charId = info.character_id;
  if (!charId) return;
  const file = `mail_${corpId}.json`;
  const heads = await get('mail', () => corpToken.esiGet(`/characters/${charId}/mail/`, corpId));
  const prior = loadCachedData(file) || { mails: [] };
  if (heads === null) {
    saveCachedDataAtomic(file, { ...prior, fetched_at, character_id: charId, character_name: info.character_name,
                                 errors: { mail: errors.mail } });
    return;
  }
  const byId = new Map((prior.mails || []).map(m => [m.mail_id, m]));
  let bodies = 0;
  for (const h of heads) {
    const old = byId.get(h.mail_id);
    const m = { ...(old || {}), ...h };
    if (m.body === undefined && bodies < 50) {
      const full = await get(`mail_${h.mail_id}`, () => corpToken.esiGet(`/characters/${charId}/mail/${h.mail_id}/`, corpId));
      if (full) { m.body = full.body || ''; bodies++; }
    }
    byId.set(h.mail_id, m);
  }
  const labels = await get('mail_labels', () => corpToken.esiGet(`/characters/${charId}/mail/labels/`, corpId));
  const lists = await get('mail_lists', () => corpToken.esiGet(`/characters/${charId}/mail/lists/`, corpId));
  const keepSince = new Date(Date.now() - 180 * 86400000).toISOString();
  const mails = [...byId.values()].filter(m => m.timestamp >= keepSince).sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  const mailErrors = Object.fromEntries(Object.entries(errors).filter(([k]) => k.startsWith('mail')));
  saveCachedDataAtomic(file, { fetched_at, character_id: charId, character_name: info.character_name, mails,
                               labels, lists, errors: mailErrors });
}

// Fetch + enrich structures for all authorized corps, then persist the cache.
// Used both by the /api/monitor/structures route and the background refresh
// loop, so the fuel cache the Discord bot reads stays fresh without anyone
// having to open the monitor page.
async function refreshStructuresCache() {
  const authorizedCorps = corpToken.getAuthorizedCorps();
  if (authorizedCorps.length === 0) {
    const err = new Error('No corps authorized. Visit /admin/authorize-corp first.');
    err.code = 'NO_CORPS';
    throw err;
  }

  let allStructures = [];
  for (const corpId of authorizedCorps) {
    try {
      const structures = await corpToken.esiGet(`/corporations/${corpId}/structures/`, corpId);
      if (!Array.isArray(structures)) continue;

      const corpName = CORP_NAMES[corpId] || `Corp ${corpId}`;
      const enriched = await Promise.all(structures.map(async (s) => {
        let systemName = `System ${s.system_id}`;
        try {
          const system = await fetchWithRetry(`${ESI_BASE}/universe/systems/${s.system_id}/`);
          systemName = system.name;
        } catch (e) { /* ignore */ }

        let typeName = `Type ${s.type_id}`;
        try {
          const type = await fetchWithRetry(`${ESI_BASE}/universe/types/${s.type_id}/`);
          typeName = type.name;
        } catch (e) { /* ignore */ }

        const fuelCalc = calculateStructureFuel(s.type_id, s.services || []);
        return {
          structure_id: s.structure_id,
          name: s.name || 'Unknown Structure',
          corporation_id: corpId,
          corp_name: corpName,
          system_id: s.system_id,
          system_name: systemName,
          type_id: s.type_id,
          type_name: typeName,
          state: s.state,
          fuel_expires: s.fuel_expires || null,
          services: s.services || [],
          reinforce_hour: s.reinforce_hour,
          // Reinforcement / anchoring timers straight from ESI: when the current state began and ends
          // (e.g. armor_reinforce ends = the moment it comes out). Dropped before 2026-11-22.
          state_timer_start: s.state_timer_start || null,
          state_timer_end: s.state_timer_end || null,
          unanchors_at: s.unanchors_at || null,
          fuel: fuelCalc,
        };
      }));
      allStructures = allStructures.concat(enriched);
    } catch (e) {
      console.error(`Error fetching structures for corp ${corpId}:`, e.message);
    }
  }

  // Sort by fuel expiry (soonest first, null last)
  allStructures.sort((a, b) => {
    if (!a.fuel_expires && !b.fuel_expires) return 0;
    if (!a.fuel_expires) return 1;
    if (!b.fuel_expires) return -1;
    return new Date(a.fuel_expires) - new Date(b.fuel_expires);
  });

  dataCache.saveStructures(allStructures);
  return allStructures;
}

// Structures with fuel status — all authorized corps
app.get('/api/monitor/structures', async (req, res) => {
  try {
    const allStructures = await refreshStructuresCache();
    res.json(allStructures);
  } catch (error) {
    if (error.code === 'NO_CORPS') {
      return res.status(503).json({ error: error.message });
    }
    console.error('Error fetching structures:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Wallet balances — all authorized corps
app.get('/api/monitor/wallet/balance', async (req, res) => {
  try {
    const authorizedCorps = corpToken.getAuthorizedCorps();
    if (authorizedCorps.length === 0) {
      return res.status(503).json({ error: 'No corps authorized.' });
    }

    const result = [];
    for (const corpId of authorizedCorps) {
      try {
        const wallets = await corpToken.esiGet(`/corporations/${corpId}/wallets/`, corpId);
        if (!Array.isArray(wallets)) continue;
        const corpName = CORP_NAMES[corpId] || `Corp ${corpId}`;
        const total = wallets.reduce((sum, w) => sum + (w.balance || 0), 0);
        result.push({
          corporation_id: corpId,
          corp_name: corpName,
          total,
          divisions: wallets,
        });

        // Cache per-corp
        dataCache.saveWalletBalance(corpId, wallets);
        dataCache.appendWalletHistory(corpId, wallets);
      } catch (e) {
        console.error(`Error fetching wallet for corp ${corpId}:`, e.message);
      }
    }

    res.json(result);
  } catch (error) {
    console.error('Error fetching wallet balance:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Wallet journal — reads from disk cache (no ESI call, background loop keeps it fresh)
app.get('/api/monitor/wallet/journal', async (req, res) => {
  try {
    const corpId = parseInt(req.query.corp, 10) || corpToken.getAuthorizedCorps()[0];
    if (!corpId || !corpToken.isAuthorized(corpId)) {
      return res.status(503).json({ error: 'Corp not authorized.' });
    }
    const division = parseInt(req.query.division, 10) || 1;
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 50;

    const cacheKey = `${corpId}_${division}`;
    const allCached = dataCache.loadJournal(cacheKey);

    const offset = (page - 1) * limit;
    const pageEntries = allCached.slice(offset, offset + limit);

    res.json({
      corporation_id: corpId,
      corp_name: CORP_NAMES[corpId] || `Corp ${corpId}`,
      entries: pageEntries,
      total: allCached.length,
      page,
      limit,
    });
  } catch (error) {
    console.error('Error fetching wallet journal:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Income summary — serves from pre-computed cache, falls back to disk
app.get('/api/monitor/wallet/income-summary', async (req, res) => {
  try {
    const corpId = req.query.corp ? parseInt(req.query.corp, 10) : corpToken.getAuthorizedCorps()[0];
    const days = parseInt(req.query.days, 10) || 30;

    if (!corpId) return res.status(503).json({ error: 'No corps authorized.' });

    const key = `${corpId}:${days}`;
    if (summaryCache.income[key]) {
      return res.json(summaryCache.income[key]);
    }

    // Fallback: compute from disk cache (no ESI call)
    const cacheKey = `${corpId}_1`;
    const journal = dataCache.loadJournal(cacheKey);
    res.json(computeIncomeSummary(journal, corpId, days));
  } catch (error) {
    console.error('Error building income summary:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// POCO income — serves from pre-computed cache, falls back to disk
app.get('/api/monitor/wallet/poco-income', async (req, res) => {
  try {
    const corpId = parseInt(req.query.corp, 10);
    const days = parseInt(req.query.days, 10) || 30;

    if (!corpId) return res.status(400).json({ error: 'corp parameter required' });

    const key = `${corpId}:${days}`;
    if (summaryCache.poco[key]) {
      return res.json(summaryCache.poco[key]);
    }

    // Fallback: compute from disk cache (no ESI call)
    const cacheKey = `${corpId}_1`;
    const journal = dataCache.loadJournal(cacheKey);
    res.json(computePocoSummary(journal, corpId, days));
  } catch (error) {
    console.error('Error building POCO income:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Fuel summary — aggregate fuel usage across all structures for a corp
app.get('/api/monitor/fuel-summary', async (req, res) => {
  try {
    const corpId = parseInt(req.query.corp, 10) || 98671032;
    const cached = dataCache.loadStructures();
    const allStructures = (cached && cached.data) || [];
    const structures = allStructures.filter(s => s.corporation_id === corpId && s.fuel);

    // Per-service aggregation
    const byService = {};
    let totalFuelPerHour = 0;

    for (const s of structures) {
      if (!s.fuel || !s.fuel.service_breakdown) continue;
      totalFuelPerHour += s.fuel.fuel_per_hour;
      for (const svc of s.fuel.service_breakdown) {
        if (!byService[svc.name]) {
          byService[svc.name] = { name: svc.name, count: 0, fuel_per_hour: 0, bonused_count: 0 };
        }
        byService[svc.name].count += 1;
        byService[svc.name].fuel_per_hour += svc.actual_fuel_per_hour;
        if (svc.bonused) byService[svc.name].bonused_count += 1;
      }
    }

    const services = Object.values(byService).sort((a, b) => b.fuel_per_hour - a.fuel_per_hour);
    const fuelPerDay = totalFuelPerHour * 24;
    const fuelPerMonth = fuelPerDay * 30;

    res.json({
      corporation_id: corpId,
      structure_count: structures.length,
      total_fuel_per_hour: totalFuelPerHour,
      total_fuel_per_day: fuelPerDay,
      total_fuel_per_month: fuelPerMonth,
      total_isk_per_day: fuelPerDay * FUEL_BLOCK_PRICE,
      total_isk_per_month: fuelPerMonth * FUEL_BLOCK_PRICE,
      fuel_block_price: FUEL_BLOCK_PRICE,
      services,
    });
  } catch (error) {
    console.error('Error building fuel summary:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Bulk summaries — all pre-computed income + POCO data in one call
app.get('/api/monitor/all-summaries', (req, res) => {
  // If cache is empty, compute from disk on the fly
  if (!summaryCache.lastUpdated) {
    precomputeSummaries();
  }
  res.json(summaryCache);
});

// War detection — checks all monitored corps
app.get('/api/monitor/wars', async (req, res) => {
  try {
    const warIds = await fetchWithRetry(`${ESI_BASE}/wars/`);
    const activeWars = [];

    const checkIds = warIds.slice(0, 50);
    for (const warId of checkIds) {
      try {
        const war = await fetchWithRetry(`${ESI_BASE}/wars/${warId}/`);
        if (war.finished) continue;

        for (const corpId of MONITORED_CORP_IDS) {
          const corpName = CORP_NAMES[corpId];
          const involvesThis =
            (war.aggressor && war.aggressor.corporation_id === corpId) ||
            (war.defender && war.defender.corporation_id === corpId) ||
            (war.allies && war.allies.some(a => a.corporation_id === corpId));

          if (involvesThis) {
            activeWars.push({
              war_id: war.id,
              corporation_id: corpId,
              corp_name: corpName,
              declared: war.declared,
              started: war.started,
              mutual: war.mutual,
              aggressor: war.aggressor,
              defender: war.defender,
              allies: war.allies || [],
              our_role: war.aggressor && war.aggressor.corporation_id === corpId
                ? 'aggressor'
                : war.defender && war.defender.corporation_id === corpId
                  ? 'defender'
                  : 'ally',
            });
          }
        }
      } catch (e) { /* ignore */ }
    }

    // Bulk-resolve all enemy corp/alliance names in one ESI call
    if (activeWars.length > 0) {
      const idsToResolve = new Set();
      for (const w of activeWars) {
        if (w.aggressor?.corporation_id) idsToResolve.add(w.aggressor.corporation_id);
        if (w.aggressor?.alliance_id)    idsToResolve.add(w.aggressor.alliance_id);
        if (w.defender?.corporation_id)  idsToResolve.add(w.defender.corporation_id);
        if (w.defender?.alliance_id)     idsToResolve.add(w.defender.alliance_id);
      }
      const namesMap = {};
      try {
        const namesRes = await axios.post(`${ESI_BASE}/universe/names/`, [...idsToResolve]);
        for (const n of namesRes.data) namesMap[n.id] = n.name;
      } catch (e) { /* name resolution best-effort */ }

      for (const w of activeWars) {
        const agCorp = w.aggressor?.corporation_id;
        const agAlli = w.aggressor?.alliance_id;
        const dfCorp = w.defender?.corporation_id;
        const dfAlli = w.defender?.alliance_id;
        w.aggressor_name = namesMap[agCorp] || (agCorp ? `Corp ${agCorp}` : 'Unknown');
        w.aggressor_alliance = agAlli ? (namesMap[agAlli] || `Alliance ${agAlli}`) : null;
        w.defender_name = namesMap[dfCorp] || (dfCorp ? `Corp ${dfCorp}` : 'Unknown');
        w.defender_alliance = dfAlli ? (namesMap[dfAlli] || `Alliance ${dfAlli}`) : null;
      }
    }

    res.json({ at_war: activeWars.length > 0, wars: activeWars });
  } catch (error) {
    console.error('Error checking wars:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Moon extractions — all authorized corps
app.get('/api/monitor/extractions', async (req, res) => {
  try {
    const authorizedCorps = corpToken.getAuthorizedCorps();
    let allExtractions = [];
    for (const corpId of authorizedCorps) {
      try {
        const extractions = await corpToken.esiGet(`/corporation/${corpId}/mining/extractions/`, corpId);
        if (Array.isArray(extractions)) {
          allExtractions = allExtractions.concat(
            extractions.map(e => ({ ...e, corporation_id: corpId, corp_name: CORP_NAMES[corpId] }))
          );
        }
      } catch (e) { /* ignore */ }
    }
    res.json(allExtractions);
  } catch (error) {
    console.error('Error fetching extractions:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// Serve React app at /map
// ============================================================
if (process.env.NODE_ENV === 'production') {
  const clientBuild = path.join(__dirname, '../client/build');
  app.use('/map', express.static(clientBuild));
  app.get('/map/*', (req, res) => {
    res.sendFile(path.join(clientBuild, 'index.html'));
  });
}

// ============================================================
// Export endpoint — journal CSV for a corp, rate limited to 1/24h per corp
// ============================================================

const EXPORT_RATE_FILE = path.join(DATA_DIR, 'last_export.json');
const EXPORT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

app.get('/api/monitor/export', (req, res) => {
  const corpId = parseInt(req.query.corp, 10) || corpToken.getAuthorizedCorps()[0];
  if (!corpId || !corpToken.isAuthorized(corpId)) {
    return res.status(503).json({ error: 'Corp not authorized.' });
  }

  // Rate limit per corp
  let rateData = {};
  try {
    if (fs.existsSync(EXPORT_RATE_FILE)) rateData = JSON.parse(fs.readFileSync(EXPORT_RATE_FILE, 'utf8'));
  } catch (e) {}

  const lastExport = rateData[corpId];
  if (lastExport) {
    const elapsed = Date.now() - new Date(lastExport).getTime();
    if (elapsed < EXPORT_COOLDOWN_MS) {
      const remaining = Math.ceil((EXPORT_COOLDOWN_MS - elapsed) / (1000 * 60 * 60));
      return res.status(429).json({ error: `Export available in ${remaining}h` });
    }
  }

  try {
    const entries = dataCache.loadJournal(`${corpId}_1`);
    const header = 'date,ref_type,amount,balance,reason\n';
    const rows = entries.map(e => {
      const reason = (e.reason || '').replace(/"/g, '""');
      return `"${e.date || ''}","${e.ref_type || ''}",${e.amount != null ? e.amount : ''},${e.balance != null ? e.balance : ''},"${reason}"`;
    });
    const csv = header + rows.join('\n');

    rateData[corpId] = new Date().toISOString();
    fs.writeFileSync(EXPORT_RATE_FILE, JSON.stringify(rateData, null, 2));

    const corpName = (CORP_NAMES[corpId] || `corp-${corpId}`).toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    const filename = `eve-journal-${corpName}-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  } catch (error) {
    console.error('Export error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// Monitor dashboard (static files)
// ============================================================
app.use('/monitor', express.static(path.join(__dirname, '../monitor')));

// ============================================================
// HTML pages
// ============================================================
function loginPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>eve.saidthefox.com</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', -apple-system, sans-serif;
      background: #0a0a0f;
      color: #c0c0c0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .container { text-align: center; padding: 2rem; }
    .ascii {
      font-family: 'Courier New', Courier, monospace;
      white-space: pre;
      line-height: 1.15;
      color: #555;
      font-size: min(3.8vw, 18px);
      margin-bottom: 0.4em;
      display: inline-block;
      text-align: left;
    }
    .domain {
      font-family: 'Courier New', Courier, monospace;
      color: #444;
      font-size: min(2.2vw, 11px);
      letter-spacing: 0.15em;
      margin-bottom: 3rem;
    }
    .login-btn {
      display: inline-block;
      padding: 12px 28px;
      background: #1a1a2e;
      border: 1px solid #333;
      color: #e0e0e0;
      text-decoration: none;
      font-size: 1rem;
      border-radius: 4px;
      transition: all 0.2s;
    }
    .login-btn:hover {
      background: #252540;
      border-color: #4a7;
      color: #fff;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="ascii"></div>
    <div class="domain">eve.saidthefox.com</div>
    <a href="/auth/login" class="login-btn">Log in with EVE Online</a>
  </div>
</body>
</html>`;
}

function dashboardPage(character) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>eve.saidthefox.com</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', -apple-system, sans-serif;
      background: #0a0a0f;
      color: #c0c0c0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .container { text-align: center; max-width: 400px; padding: 2rem; }
    .char-name { color: #e0e0e0; font-size: 0.9rem; margin-bottom: 2rem; }
    .services { display: flex; flex-direction: column; gap: 12px; margin-bottom: 2rem; }
    .service-link {
      display: block;
      padding: 14px 24px;
      background: #1a1a2e;
      border: 1px solid #333;
      color: #e0e0e0;
      text-decoration: none;
      font-size: 1rem;
      border-radius: 4px;
      transition: all 0.2s;
    }
    .service-link:hover {
      background: #252540;
      border-color: #4a7;
      color: #fff;
    }
    .service-link .label { font-size: 0.75rem; color: #666; margin-top: 4px; }
    .service-link.disabled {
      opacity: 0.4;
      pointer-events: none;
    }
    .logout { color: #555; font-size: 0.8rem; text-decoration: none; }
    .logout:hover { color: #888; }
  </style>
</head>
<body>
  <div class="container">
    <p class="char-name">${character.name}</p>
    <div class="services">
      <a href="/map" class="service-link">
        POCO Map
        <div class="label">Customs office tracker</div>
      </a>
      <a href="/monitor" class="service-link">
        Monitor
        <div class="label">Corp dashboard</div>
      </a>
    </div>
    <a href="/auth/logout" class="logout">Log out</a>
  </div>
</body>
</html>`;
}

function accessDeniedPage(characterName, corpId) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Access Denied — EVE Tools</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', -apple-system, sans-serif;
      background: #0a0a0f;
      color: #c0c0c0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .container { text-align: center; max-width: 500px; padding: 2rem; }
    h1 { color: #c44; font-size: 1.5rem; margin-bottom: 1rem; }
    p { margin-bottom: 0.8rem; color: #888; }
    .char-name { color: #e0e0e0; }
    .corp-id { font-family: monospace; color: #666; font-size: 0.85rem; }
    a { color: #4a7; }
  </style>
</head>
<body>
  <div class="container">
    <h1>Access Denied</h1>
    <p>Logged in as <span class="char-name">${characterName}</span></p>
    <p>Your corporation is not authorized to access these tools.</p>
    <p class="corp-id">Corporation ID: ${corpId}</p>
    <p><a href="/auth/logout">Log out and try a different character</a></p>
  </div>
</body>
</html>`;
}

// ============================================================
// Start server
// ============================================================
app.listen(PORT, () => {
  console.log(`EVE Tools server running on port ${PORT}`);
  console.log(`Landing: http://localhost:${PORT}/`);
  console.log(`Map:     http://localhost:${PORT}/map`);
  console.log(`Monitor: http://localhost:${PORT}/monitor`);
  if (ALLOWED_CORP_IDS.length > 0) {
    console.log(`Corp restriction: ${ALLOWED_CORP_IDS.join(', ')}`);
  } else {
    console.log('Corp restriction: disabled (all authenticated characters allowed)');
  }

  // Pre-compute summaries from existing disk cache immediately (instant, no ESI)
  precomputeSummaries();

  // Background ESI refresh — fetch fresh journal data every 5 minutes
  setTimeout(() => {
    backgroundRefresh().catch(e => console.error('[bg] Error:', e.message));
  }, 5000); // first ESI fetch 5s after startup

  setInterval(() => {
    backgroundRefresh().catch(e => console.error('[bg] Error:', e.message));
  }, 5 * 60 * 1000);
});
