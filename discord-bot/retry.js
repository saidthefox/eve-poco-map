require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const { Client, GatewayIntentBits } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { updateBoard, addTimer } = require('./timer-board');
const { parseTimerText } = require('./parser');

const DATA_DIR = path.join(__dirname, 'data');
const TIMERS_FILE = path.join(DATA_DIR, 'timers.json');

const client = new Client({ 
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMessageReactions] 
});

client.once('ready', async () => {
  console.log('[purge] connected');
  
  // 1. Remove Ualkin from backend
  let timers = [];
  if (fs.existsSync(TIMERS_FILE)) {
    timers = JSON.parse(fs.readFileSync(TIMERS_FILE, 'utf8'));
    const originalLength = timers.length;
    timers = timers.filter(t => t.system !== 'Ualkin');
    fs.writeFileSync(TIMERS_FILE, JSON.stringify(timers, null, 2));
    console.log(`[purge] Removed ${originalLength - timers.length} Ualkin timers from backend.`);
  }

  // 2. Fetch messages and remove reactions
  const channelId = process.env.PASTE_CHANNEL_ID || '1222680123556499576';
  const channel = await client.channels.fetch(channelId);
  const messages = await channel.messages.fetch({ limit: 100 });
  const sorted = Array.from(messages.values()).reverse();
  
  let addedCount = 0;
  
  for (const msg of sorted) {
    if (msg.author.bot) continue;
    const parsed = parseTimerText(msg.content);
    if (!parsed) continue;
    
    if (parsed.system === 'Ualkin') {
      const reaction = msg.reactions.cache.find(r => r.emoji.name === '✅');
      if (reaction) {
        await reaction.users.remove(client.user.id).catch(() => {});
        console.log(`[purge] Removed reaction from Ualkin timer message`);
      }
      
      const expiresTime = new Date(parsed.expires).getTime();
      if (expiresTime > Date.now()) {
        console.log(`[backfill] Re-adding future POCO: ${parsed.structure} in ${parsed.system} expires ${parsed.expires}`);
        addTimer({
          structure: parsed.structure,
          system: parsed.system,
          type: 'poco',
          expires: parsed.expires,
          addedBy: msg.author.username
        });
        await msg.react('✅').catch(() => {});
        addedCount++;
      }
    }
  }

  if (addedCount > 0) {
    console.log(`[backfill] Updating board...`);
    await updateBoard(client).catch(() => {});
  }
  
  console.log(`[done] Processed ${addedCount} Ualkin timers`);
  process.exit(0);
});

client.login(process.env.DISCORD_TOKEN);
