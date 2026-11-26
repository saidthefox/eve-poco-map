const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const { fetchNotifications, fetchStructures, fetchStructureName, getCachedStructures, getStructureMap, getAuthorizedCorps, parseNotifText, resolveName } = require('./esi');
const { loadTimers, addTimer, removeTimer, hasTimerForNotif, buildBoardEmbed, updateBoard } = require('./timer-board');

const SEEN_FILE = path.join(__dirname, 'data', 'seen-notifications.json');
const TIMER_PINGED_FILE = path.join(__dirname, 'data', 'timer-pinged.json');
const DATA_DIR = path.join(__dirname, 'data');

// Notification types that trigger structure attack alerts
const STRUCTURE_ATTACK_TYPES = new Set([
  'StructureUnderAttack',
  'StructureLostShields',
  'StructureLostArmor',
  'StructureDestroyed',
]);

// Notification types that trigger POCO alerts
const POCO_ATTACK_TYPES = new Set([
  'OrbitalAttacked',
  'OrbitalReinforced',
]);

const FUEL_ALERT_TYPES = new Set([
  'StructureFuelAlert',
]);

// Corp names (keep in sync with server/index.js)
const CORP_NAMES = {
  98671032: 'Ngai Tahu',
  98646674: 'Cherry.',
  98762603: 'QUARTER MACHINES',
  98269900: 'Kiwis in Space',
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadSeen() {
  ensureDataDir();
  if (!fs.existsSync(SEEN_FILE)) return {};
  try { return JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')); }
  catch { return {}; }
}

function saveSeen(seen) {
  fs.writeFileSync(SEEN_FILE, JSON.stringify(seen, null, 2));
}

function loadTimerPinged() {
  ensureDataDir();
  if (!fs.existsSync(TIMER_PINGED_FILE)) return {};
  try { return JSON.parse(fs.readFileSync(TIMER_PINGED_FILE, 'utf8')); }
  catch { return {}; }
}

function saveTimerPinged(pinged) {
  fs.writeFileSync(TIMER_PINGED_FILE, JSON.stringify(pinged, null, 2));
}

function pingMention() {
  const roleId = process.env.PING_ROLE_ID;
  return roleId ? `<@&${roleId}>` : '';
}

// ----------------------------------------------------------------
// EVE FILETIME → JS Date
// EVE stores reinforce exit times as Windows FILETIME:
// 100-nanosecond intervals since 1601-01-01 UTC.
// ----------------------------------------------------------------
function eveFiletimeToDate(val) {
  if (!val) return null;
  try {
    // Handle floats like 131234567890000000.0
    const ft = BigInt(String(val).trim().split('.')[0]);
    const EPOCH_DIFF = 116444736000000000n; // 100ns intervals between 1601 and 1970
    const unixMs = (ft - EPOCH_DIFF) / 10000n;
    const d = new Date(Number(unixMs));
    return isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------
// Auto-add a POCO reinforce timer from a notification.
// Called both during live polling and during the 48h backfill.
// ----------------------------------------------------------------
async function addPocoTimerFromNotif(notif, data, corpId, corpName, client) {
  const nid = String(notif.notification_id);
  if (hasTimerForNotif(nid)) return; // already have a timer for this notification

  const exitTime = eveFiletimeToDate(data.reinforceExitTime);
  if (!exitTime) {
    console.warn(`[poller] OrbitalReinforced notif ${nid}: could not parse reinforceExitTime "${data.reinforceExitTime}"`);
    return;
  }

  // Skip if the reinforce window expired more than 24h ago
  if (exitTime.getTime() < Date.now() - 24 * 60 * 60 * 1000) return;

  const systemId = data.solarSystemID || data.solarsystemID;
  const planetId  = data.planetID;

  const [systemName, planetName] = await Promise.all([
    systemId ? resolveName('system', systemId) : null,
    planetId ? resolveName('planet', planetId) : null,
  ]);

  const structure = planetName
    ? `${planetName} POCO`
    : (planetId ? `Planet ${planetId} POCO` : 'Unknown POCO');
  const system = systemName || (systemId ? String(systemId) : 'Unknown');
  const expiresIso = exitTime.toISOString();

  // Content-based dedup: skip if a timer already exists for this exact structure+system+expires
  const existing = loadTimers().find(t =>
    t.structure === structure && t.system === system && t.expires === expiresIso
  );
  if (existing) return;

  addTimer({
    structure,
    system,
    type: 'poco',
    expires: expiresIso,
    notes: `Auto from ${corpName} reinforcement notification`,
    addedBy: 'BotBot (auto)',
    notif_id: nid,
  });

  console.log(`[poller] Auto-added POCO timer: ${structure} in ${system} — exits reinforce ${expiresIso}`);
  if (client) await updateBoard(client).catch(() => {});
}

// ----------------------------------------------------------------
// Backfill: seed the timer board from the last 48h of notifications.
// Runs once at startup so any reinforcements since the bot was last
// deployed are picked up automatically.
// ----------------------------------------------------------------
async function backfillPocoTimers(client) {
  const corps = getAuthorizedCorps();
  const now = Date.now();
  const LOOKBACK_MS = 48 * 60 * 60 * 1000;
  let added = 0;

  for (const corpId of corps) {
    const corpName = CORP_NAMES[corpId] || `Corp ${corpId}`;
    let notifs;
    try {
      notifs = await fetchNotifications(corpId);
    } catch (e) {
      console.error(`[backfill] failed to fetch notifications for ${corpName}:`, e.message);
      continue;
    }

    const recent = notifs.filter(n =>
      n.type === 'OrbitalReinforced' &&
      (now - new Date(n.timestamp).getTime()) <= LOOKBACK_MS
    );

    for (const notif of recent) {
      const prevCount = loadTimers().length;
      await addPocoTimerFromNotif(notif, parseNotifText(notif.text), corpId, corpName, null);
      if (loadTimers().length > prevCount) added++;
    }
  }

  if (added > 0) {
    console.log(`[backfill] seeded ${added} POCO timer(s) from recent notifications`);
    await updateBoard(client).catch(() => {});
  } else {
    console.log('[backfill] no new POCO timers to seed from recent notifications');
  }
}

async function getAlertChannel(client) {
  const id = process.env.ALERT_CHANNEL_ID;
  if (!id) return null;
  return client.channels.fetch(id).catch(() => null);
}

async function getFuelChannel(client) {
  const id = process.env.FUEL_CHANNEL_ID || process.env.ALERT_CHANNEL_ID;
  if (!id) return null;
  return client.channels.fetch(id).catch(() => null);
}

// ----------------------------------------------------------------
// Notification polling
// ----------------------------------------------------------------
async function pollNotifications(client) {
  const corps = getAuthorizedCorps();
  const seen = loadSeen();
  const structureMap = getStructureMap();
  const [alertChannel, fuelChannel] = await Promise.all([
    getAlertChannel(client),
    getFuelChannel(client),
  ]);
  let seenDirty = false;

  for (const corpId of corps) {
    const corpName = CORP_NAMES[corpId] || `Corp ${corpId}`;
    let notifs;
    try {
      notifs = await fetchNotifications(corpId);
    } catch (err) {
      console.error(`[poller] failed to fetch notifications for ${corpName}:`, err.message);
      continue;
    }

    if (!seen[corpId]) seen[corpId] = [];
    const seenSet = new Set(seen[corpId]);

    for (const notif of notifs) {
      const nid = String(notif.notification_id);
      if (seenSet.has(nid)) continue;
      seenSet.add(nid);
      seenDirty = true;

      const data = parseNotifText(notif.text);
      const ts = new Date(notif.timestamp);

      if (STRUCTURE_ATTACK_TYPES.has(notif.type)) {
        if (alertChannel) {
          await sendStructureAlert(alertChannel, notif.type, data, corpName, ts, structureMap, corpId);
        }
      } else if (POCO_ATTACK_TYPES.has(notif.type)) {
        if (alertChannel) {
          await sendPocoAlert(alertChannel, notif.type, data, corpName, ts);
        }
        // OrbitalReinforced → auto-create a timer board entry
        if (notif.type === 'OrbitalReinforced') {
          await addPocoTimerFromNotif(notif, data, corpId, corpName, client);
        }
      } else if (FUEL_ALERT_TYPES.has(notif.type)) {
        if (fuelChannel) {
          await sendFuelNotifAlert(fuelChannel, data, corpName, ts, structureMap, corpId);
        }
      }
    }

    seen[corpId] = [...seenSet];
    // Keep only last 1000 seen IDs per corp to avoid unbounded growth
    if (seen[corpId].length > 1000) seen[corpId] = seen[corpId].slice(-1000);
  }

  if (seenDirty) saveSeen(seen);
}

async function sendStructureAlert(channel, type, data, corpName, ts, structureMap, corpId) {
  const structId = data.structureID;
  const struct = structId ? structureMap[structId] : null;
  let structName = struct ? struct.name : null;
  if (!structName && structId) {
    structName = await fetchStructureName(structId, corpId);
  }
  structName = structName || 'Unknown Structure';

  const systemId = data.solarsystemID;
  const [systemName, charName, corpName2, allianceName] = await Promise.all([
    systemId ? resolveName('system', systemId) : null,
    data.charID ? resolveName('character', data.charID) : null,
    data.corpID ? resolveName('corporation', data.corpID) : null,
    data.allianceID && data.allianceID !== '0' ? resolveName('alliance', data.allianceID) : null,
  ]);

  const titles = {
    StructureUnderAttack: '🚨 Structure Under Attack',
    StructureLostShields: '🛡️ Structure Lost Shields (Shield RF)',
    StructureLostArmor: '⚔️ Structure Lost Armor (Armor RF)',
    StructureDestroyed: '💥 Structure Destroyed',
  };

  const colors = {
    StructureUnderAttack: 0xff4444,
    StructureLostShields: 0xffaa00,
    StructureLostArmor: 0xff6600,
    StructureDestroyed: 0x990000,
  };

  const embed = new EmbedBuilder()
    .setTitle(titles[type] || '⚠️ Structure Alert')
    .setColor(colors[type] || 0xff4444)
    .setTimestamp(ts)
    .addFields(
      { name: 'Structure', value: structName, inline: true },
      { name: 'Corp', value: corpName, inline: true },
      { name: 'System', value: systemName || 'Unknown System', inline: true },
    );

  const attackerParts = [charName, corpName2, allianceName].filter(Boolean);
  if (attackerParts.length) {
    embed.addFields({ name: 'Attacker', value: attackerParts.join(' / ') });
  }

  if (data.shieldRatio !== undefined) {
    const sh = Math.round(Number(data.shieldRatio) * 100);
    const ar = Math.round(Number(data.armorRatio) * 100);
    const hu = Math.round(Number(data.hullRatio) * 100);
    embed.addFields({ name: 'HP', value: `Shield ${sh}% | Armor ${ar}% | Hull ${hu}%` });
  }

  const ping = pingMention();
  await channel.send({ content: ping || undefined, embeds: [embed] });
}

async function sendPocoAlert(channel, type, data, corpName, ts) {
  const systemId = data.solarSystemID || data.solarsystemID;
  const planetId = data.planetID;
  const aggressorCharId = data.aggressorID;
  const aggressorCorpId = data.aggressorCorpID;
  const aggressorAllianceId = data.aggressorAllianceID && data.aggressorAllianceID !== '0' ? data.aggressorAllianceID : null;

  const [systemName, planetName, charName, aCorpName, allianceName] = await Promise.all([
    systemId ? resolveName('system', systemId) : null,
    planetId ? resolveName('planet', planetId) : null,
    aggressorCharId ? resolveName('character', aggressorCharId) : null,
    aggressorCorpId ? resolveName('corporation', aggressorCorpId) : null,
    aggressorAllianceId ? resolveName('alliance', aggressorAllianceId) : null,
  ]);

  const titles = {
    OrbitalAttacked: '🚨 POCO Under Attack',
    OrbitalReinforced: '⚠️ POCO Reinforced',
  };

  const embed = new EmbedBuilder()
    .setTitle(titles[type] || '⚠️ POCO Alert')
    .setColor(type === 'OrbitalAttacked' ? 0xff4444 : 0xffaa00)
    .setTimestamp(ts)
    .addFields({ name: 'Corp', value: corpName, inline: true });

  if (systemId) embed.addFields({ name: 'System', value: systemName || 'Unknown System', inline: true });
  if (planetId) embed.addFields({ name: 'Planet', value: planetName || 'Unknown Planet', inline: true });

  const attackerParts = [charName, aCorpName, allianceName].filter(Boolean);
  if (attackerParts.length) embed.addFields({ name: 'Attacker', value: attackerParts.join(' / ') });

  if (data.shieldLevel !== undefined) {
    embed.addFields({ name: 'Shield', value: `${Math.round(Number(data.shieldLevel) * 100)}%`, inline: true });
  }

  const ping = pingMention();
  await channel.send({ content: ping || undefined, embeds: [embed] });
}

async function sendFuelNotifAlert(channel, data, corpName, ts, structureMap, corpId) {
  const structId = data.structureID;
  const struct = structId ? structureMap[structId] : null;
  let structName = struct ? struct.name : null;
  if (!structName && structId) {
    structName = await fetchStructureName(structId, corpId);
  }
  structName = structName || 'Unknown Structure';

  const embed = new EmbedBuilder()
    .setTitle('⛽ Structure Fuel Alert (24h Warning)')
    .setColor(0xff6600)
    .setTimestamp(ts)
    .addFields(
      { name: 'Structure', value: structName, inline: true },
      { name: 'Corp', value: corpName, inline: true },
    );

  const ping = pingMention();
  await channel.send({ content: ping || undefined, embeds: [embed] });
}

// ----------------------------------------------------------------
// Direct fuel check — catches anything under 24h that may have been missed
// ----------------------------------------------------------------
async function pollFuel(client) {
  const channel = await getFuelChannel(client);
  if (!channel) return;

  const structures = getCachedStructures();
  const now = Date.now();
  const threshold = 24 * 60 * 60 * 1000;

  // Load seen fuel alerts to avoid repeat pings (keyed by structure_id)
  const fuelSeen = loadFuelSeen();
  let dirty = false;

  for (const s of structures) {
    if (!s.fuel_expires) continue;
    const exp = new Date(s.fuel_expires).getTime();
    const left = exp - now;
    if (left <= 0 || left > threshold) {
      // Reset if back above threshold (refueled)
      if (fuelSeen[s.structure_id]) { delete fuelSeen[s.structure_id]; dirty = true; }
      continue;
    }

    if (fuelSeen[s.structure_id]) continue; // already alerted
    fuelSeen[s.structure_id] = true;
    dirty = true;

    const h = Math.floor(left / 3600000);
    const m = Math.floor((left % 3600000) / 60000);
    const embed = new EmbedBuilder()
      .setTitle('⛽ Low Fuel — Under 24 Hours')
      .setColor(0xff4444)
      .setTimestamp()
      .addFields(
        { name: 'Structure', value: s.name || `ID ${s.structure_id}`, inline: true },
        { name: 'Fuel Expires', value: new Date(s.fuel_expires).toISOString().replace('T', ' ').slice(0, 16) + ' EVE', inline: true },
        { name: 'Time Left', value: `${h}h ${m}m`, inline: true },
      );

    const ping = pingMention();
    await channel.send({ content: ping || undefined, embeds: [embed] });
  }

  if (dirty) saveFuelSeen(fuelSeen);
}

const FUEL_SEEN_FILE = path.join(__dirname, 'data', 'fuel-seen.json');
function loadFuelSeen() {
  if (!fs.existsSync(FUEL_SEEN_FILE)) return {};
  try { return JSON.parse(fs.readFileSync(FUEL_SEEN_FILE, 'utf8')); }
  catch { return {}; }
}
function saveFuelSeen(data) {
  fs.writeFileSync(FUEL_SEEN_FILE, JSON.stringify(data, null, 2));
}

// ----------------------------------------------------------------
// Upwell timers from the structure list (added 2026-11-22). ESI's corp structure list carries the
// exact end of the current state (state_timer_end), so every watched corp's reinforced structure
// gets a board entry without waiting on notifications, which fail often and only ever made POCO
// timers. eve-tools refreshes the list every 5 minutes.
// ----------------------------------------------------------------
const STATE_TIMER_TYPE = { shield_reinforce: 'shield', armor_reinforce: 'armor', hull_reinforce: 'hull' };

function syncStructureTimers() {
  let added = 0;
  const now = Date.now();
  for (const s of getCachedStructures()) {
    const type = STATE_TIMER_TYPE[s.state];
    if (!type || !s.state_timer_end) continue;
    const end = new Date(s.state_timer_end);
    if (isNaN(end) || end.getTime() < now) continue;
    const key = `state:${s.structure_id}:${s.state_timer_end}`;
    if (hasTimerForNotif(key)) continue;
    const expires = end.toISOString();
    const structure = s.name || `Structure ${s.structure_id}`;
    const system = s.system_name || String(s.system_id);
    // Someone may already have typed this exact timer in by hand.
    if (loadTimers().some(t => t.structure === structure && t.system === system && t.expires === expires)) continue;
    const corpName = s.corp_name || CORP_NAMES[s.corporation_id] || `Corp ${s.corporation_id}`;
    addTimer({
      structure, system, type, expires,
      notes: `${corpName}'s own ${s.type_name || 'structure'} (${s.state.replace('_', ' ')}); exact EVE timer`,
      addedBy: 'BotBot (auto)',
      notif_id: key,
    });
    console.log(`[poller] Auto-added ${type} timer: ${structure} in ${system} — ${expires}`);
    added++;
  }
  return added;
}

// ----------------------------------------------------------------
// Timers read off the screen by the Fox HUD (added 2026-11-24). When a pilot running the HUD selects
// a reinforced customs office, the HUD reads "Reinforced until <time>" from the Selected Item window
// and poco-intel lists it at /api/hud/timers. Those go on the board with nobody typing them in.
// A timer someone already entered for the same structure (within 3 minutes) is left alone.
// ----------------------------------------------------------------
const HUD_TIMERS_URL = process.env.HUD_TIMERS_URL || 'http://192.168.1.197:8094/api/hud/timers';

async function syncHudTimers() {
  const res = await fetch(HUD_TIMERS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`poco-intel answered ${res.status}`);
  let added = 0;
  const now = Date.now();
  for (const t of await res.json()) {
    const end = new Date(t.ends);
    if (!t.structure || !t.system || isNaN(end) || end.getTime() < now) continue;
    const key = `hud:${t.structure}:${t.ends}`;
    // A read the HUD has since dropped (the structure was looked at again and the time differs).
    for (const old of t.replaces || []) {
      const gone = loadTimers().find(x => x.notif_id === `hud:${t.structure}:${old}`);
      if (gone && removeTimer(gone.id)) {
        console.log(`[poller] Removed HUD timer the HUD dropped: ${t.structure} — ${old}`);
        added++;
      }
    }
    if (hasTimerForNotif(key)) continue;
    if (loadTimers().some(x => x.structure === t.structure && x.system === t.system
        && Math.abs(new Date(x.expires).getTime() - end.getTime()) <= 3 * 60 * 1000)) continue;
    addTimer({
      structure: t.structure, system: t.system, type: t.type || 'poco', expires: end.toISOString(),
      notes: `Read off the screen by ${t.seen_by || 'the HUD'}; exact EVE timer`
        + (t.unsettled ? ' (two reads disagree: select it in space again to settle)' : ''),
      addedBy: 'Fox HUD (auto)',
      notif_id: key,
    });
    console.log(`[poller] Auto-added HUD timer: ${t.structure} in ${t.system} — ${end.toISOString()}`);
    added++;
  }
  return added;
}

// ----------------------------------------------------------------
// Timer threshold pings — 1hr and 15min warnings
// ----------------------------------------------------------------
async function pollTimers(client) {
  const channel = await getAlertChannel(client);
  if (!channel) return;

  try { syncStructureTimers(); } catch (e) { console.error('[poller] structure timer sync error:', e.message); }
  try {
    if (await syncHudTimers()) await updateBoard(client).catch(() => {});
  } catch (e) { console.error('[poller] HUD timer sync error:', e.message); }

  const timers = loadTimers();
  const pinged = loadTimerPinged();
  const now = Date.now();
  let dirty = false;

  for (const t of timers) {
    const exp = new Date(t.expires).getTime();
    const left = exp - now;

    if (left <= 0) continue;

    // 1-hour warning
    if (left <= 60 * 60 * 1000 && !pinged[`${t.id}_1h`]) {
      pinged[`${t.id}_1h`] = true;
      dirty = true;
      await sendTimerWarning(channel, t, left, '1 Hour');
    }
  }

  // Clean up pinged entries for removed timers
  const activeIds = new Set(timers.map(t => t.id));
  for (const key of Object.keys(pinged)) {
    const id = parseInt(key.split('_')[0]);
    if (!activeIds.has(id)) { delete pinged[key]; dirty = true; }
  }

  if (dirty) saveTimerPinged(pinged);

  // Keep board fresh with accurate countdowns, and recreate if deleted
  await updateBoard(client).catch(() => {});
}

async function sendTimerWarning(channel, timer, msLeft, label) {
  const TYPE_ICON = { shield: '🟡', armor: '🟠', hull: '🔴', other: '⚪' };
  const h = Math.floor(msLeft / 3600000);
  const m = Math.floor((msLeft % 3600000) / 60000);

  const embed = new EmbedBuilder()
    .setTitle(`⏰ Timer Warning — ${label} Remaining`)
    .setColor(label === '15 Minutes' ? 0xff0000 : 0xff8800)
    .setTimestamp()
    .addFields(
      { name: 'Structure', value: timer.structure, inline: true },
      { name: 'System', value: timer.system, inline: true },
      { name: 'Type', value: `${TYPE_ICON[timer.type] || '⚪'} ${timer.type.toUpperCase()}`, inline: true },
      { name: 'Time Left', value: `${h}h ${m}m`, inline: true },
      { name: 'Expires', value: new Date(timer.expires).toISOString().replace('T', ' ').slice(0, 16) + ' EVE', inline: true },
    );
  if (timer.notes) embed.addFields({ name: 'Notes', value: timer.notes });

  const ping = pingMention();
  await channel.send({ content: ping || undefined, embeds: [embed] });
}

// ----------------------------------------------------------------
// Start all polling loops
// ----------------------------------------------------------------
function startPolling(client) {
  // ESI char-notification group is rate-limited ~15 req / 15 min per character.
  // At 60s (15/15min) the startup backfill burst tips us over and we stay
  // penalized (429 spam). 90s = 10 req/15min leaves headroom for the burst.
  // The endpoint is also cached 600s server-side, so polling faster than this
  // only lowers worst-case detection lag — it doesn't surface fresher data.
  const NOTIF_INTERVAL = 90 * 1000;       // 90 seconds
  const TIMER_INTERVAL = 2 * 60 * 1000;   // 2 minutes

  const runNotifs = () => pollNotifications(client).catch(err => console.error('[poller] notification error:', err));
  const runFuel = () => pollFuel(client).catch(err => console.error('[poller] fuel error:', err));
  const runTimers = () => pollTimers(client).catch(err => console.error('[poller] timer error:', err));

  // Initial run with short delay to let Discord client settle
  setTimeout(async () => {
    // Seed timer board from any recent POCO reinforcements before the first poll
    await backfillPocoTimers(client).catch(err => console.error('[backfill] error:', err.message));
    runNotifs();
    runFuel();
    runTimers();
  }, 10_000);

  setInterval(runNotifs, NOTIF_INTERVAL);
  setInterval(runFuel, NOTIF_INTERVAL);
  setInterval(runTimers, TIMER_INTERVAL);

  console.log('[poller] started — notifications/fuel every 90s, timer warnings every 2m');
}

module.exports = { startPolling };
