const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');

const DATA_DIR = path.join(__dirname, 'data');
const TIMERS_FILE = path.join(DATA_DIR, 'timers.json');
const BOARD_MSG_FILE = path.join(DATA_DIR, 'timer-board-message.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadTimers() {
  ensureDataDir();
  if (!fs.existsSync(TIMERS_FILE)) return [];
  return JSON.parse(fs.readFileSync(TIMERS_FILE, 'utf8'));
}

function saveTimers(timers) {
  ensureDataDir();
  fs.writeFileSync(TIMERS_FILE, JSON.stringify(timers, null, 2));
}

const norm = v => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();

function addTimer({ structure, system, type, expires, notes, addedBy, notif_id }) {
  const timers = loadTimers();
  // The same timer may arrive twice: read off the screen by the HUD, from a notification, and pasted
  // by a pilot. One structure, one time (within 3 minutes): keep the first, say nothing.
  const end = new Date(expires).getTime();
  const same = timers.find(t => norm(t.structure) === norm(structure) && norm(t.system) === norm(system)
    && Math.abs(new Date(t.expires).getTime() - end) <= 3 * 60 * 1000);
  if (same) {
    if (notif_id && !same.notif_id) { same.notif_id = String(notif_id); saveTimers(timers); }
    return same.id;
  }
  const id = timers.length > 0 ? Math.max(...timers.map(t => t.id)) + 1 : 1;
  timers.push({
    id, structure, system, type, expires,
    notes: notes || '',
    addedBy: addedBy || 'Unknown',
    createdAt: new Date().toISOString(),
    notif_id: notif_id ? String(notif_id) : null,
  });
  saveTimers(timers);
  return id;
}

// Check if a timer already exists for a given notification ID (prevents duplicates)
function hasTimerForNotif(notif_id) {
  if (!notif_id) return false;
  const timers = loadTimers();
  return timers.some(t => t.notif_id === String(notif_id));
}

function removeTimer(id) {
  const timers = loadTimers();
  const idx = timers.findIndex(t => t.id === id);
  if (idx === -1) return false;
  timers.splice(idx, 1);
  saveTimers(timers);
  return true;
}

// Icons and colors by timer type
const TYPE_ICON  = { shield: '🟡', armor: '🟠', hull: '🔴', poco: '🪐', other: '⚪' };
const TYPE_LABEL = { shield: 'SHIELD', armor: 'ARMOR', hull: 'HULL', poco: 'POCO RF', other: 'OTHER' };

function urgencyIcon(msLeft) {
  if (msLeft < 0) return '✅'; // expired/past
  if (msLeft < 60 * 60 * 1000) return '🚨';
  if (msLeft < 6 * 60 * 60 * 1000) return '🔴';
  if (msLeft < 24 * 60 * 60 * 1000) return '🟠';
  return '🟡';
}

function formatCountdown(ms) {
  if (ms <= 0) return 'EXPIRED';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return `${h}h ${m}m`;
}

async function buildBoardEmbed(client) {
  const timers = loadTimers();
  const now = Date.now();

  // Sort: active timers soonest first, expired last
  const sorted = [...timers]
    .filter(t => {
      const aExp = new Date(t.expires).getTime();
      return (aExp - now) > -3 * 60 * 60 * 1000; // hide if > 3hrs expired
    })
    .sort((a, b) => {
      const aExp = new Date(a.expires).getTime();
      const bExp = new Date(b.expires).getTime();
      const aLeft = aExp - now;
      const bLeft = bExp - now;
      const aExpired = aLeft <= 0;
      const bExpired = bLeft <= 0;
      if (aExpired !== bExpired) return aExpired ? 1 : -1;
      return aLeft - bLeft;
    });

  const embed = new EmbedBuilder()
    .setTitle('📋  TIMER BOARD')
    .setColor(0x2c2f33)
    .setTimestamp()
    .setFooter({ text: 'All times in EVE (UTC) • Updated' });

  if (sorted.length === 0) {
    embed.setDescription('*No active timers.*');
    return embed;
  }

  // Fetch Timerbot designations from the old timerboard channel
  const designationMap = new Map();
  if (client) {
    try {
      // 1406271375114633359 is the old timerboard channel
      const oldChannel = await client.channels.fetch('1406271375114633359').catch(() => null);
      if (oldChannel) {
        const msgs = await oldChannel.messages.fetch({ limit: 15 });
        for (const m of msgs.values()) {
          if (m.author.username === 'Timerbot') {
            const mlines = m.content.split('\n');
            for (const l of mlines) {
              // format: <:hostile_timer:1410670371790782464><:Poco:1405280029017112606> : Customs Office (Ualkin III) [Heretic Army] -> ...
              const structMatch = l.match(/:\s*(Customs Office .*?|.*?)\s*(?:\[|\-\>)/);
              if (structMatch) {
                let name = structMatch[1].trim();
                if (name.includes('Customs Office')) {
                  const pMatch = name.match(/\((.*?)\)/);
                  if (pMatch) name = `${pMatch[1]} POCO`;
                }
                
                if (l.includes('<:hostile_timer:')) designationMap.set(name, '⛔');
                else if (l.includes('<:Friendly_timer:')) designationMap.set(name, '➕');
                else if (l.includes('⛔')) designationMap.set(name, '⛔');
                else if (l.includes('➕')) designationMap.set(name, '➕');
              }
            }
          }
        }
      }
    } catch (e) {
      console.error('[timer-board] Failed to fetch old timerboard:', e.message);
    }
  }

  const friendlyCorps = ['The Weak and the Scrawny', 'Cherry.', 'Ngai Tahu', 'Kiwis in Space'];

  const lines = [];
  for (const t of sorted) {
    const expiresMs = new Date(t.expires).getTime();
    const msLeft = expiresMs - now;
    const icon = TYPE_ICON[t.type] || TYPE_ICON.other;
    const label = TYPE_LABEL[t.type] || 'OTHER';
    const urg = urgencyIcon(msLeft);
    const countdown = formatCountdown(msLeft);
    const expiresStr = new Date(t.expires).toISOString().replace('T', ' ').slice(0, 16);

    // Determine designation
    let desigEmoji = '⚪'; // Neutral/Unknown
    if (t.corpName && friendlyCorps.includes(t.corpName)) {
      desigEmoji = '➕';
    } else if (designationMap.has(t.structure)) {
      desigEmoji = designationMap.get(t.structure);
    }

    lines.push(
      `${urg} ${desigEmoji} **[${label}]** ${t.structure} — \`${t.system}\``,
      `  Expires: **${expiresStr} EVE** (${countdown})`,
      t.notes ? `  Notes: *${t.notes}*` : null,
      `  Added by: ${t.addedBy}  •  ID: \`${t.id}\``,
      '─────────────────────────────────────────'
    );
  }

  let description = lines.filter(Boolean).join('\n');
  if (description.length > 4096) {
    description = description.slice(0, 4030) + '\n\n**... (Board truncated. Please remove old timers!)**';
  }
  embed.setDescription(description);
  return embed;
}

// Load/save board message ID
function loadBoardMessageId() {
  ensureDataDir();
  if (!fs.existsSync(BOARD_MSG_FILE)) return null;
  try { return JSON.parse(fs.readFileSync(BOARD_MSG_FILE, 'utf8')).messageId; }
  catch { return null; }
}

function saveBoardMessageId(messageId) {
  ensureDataDir();
  fs.writeFileSync(BOARD_MSG_FILE, JSON.stringify({ messageId }, null, 2));
}

// Post or update the timer board message in the configured channel
async function updateBoard(client) {
  const channelId = process.env.TIMER_CHANNEL_ID;
  if (!channelId) return;

  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel) return;

  const embed = await buildBoardEmbed(client);
  const savedId = loadBoardMessageId();

  if (savedId) {
    try {
      const msg = await channel.messages.fetch(savedId);
      await msg.edit({ embeds: [embed] });
      return;
    } catch {
      // Message was deleted — fall through to create new
    }
  }

  const msg = await channel.send({ embeds: [embed] });
  saveBoardMessageId(msg.id);
  try { await msg.pin(); } catch { /* pin may need Manage Messages perm */ }
}

module.exports = { loadTimers, addTimer, removeTimer, hasTimerForNotif, buildBoardEmbed, updateBoard };
