require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const { Client, GatewayIntentBits, Collection, Partials } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { startPolling } = require('./poller');
const { updateBoard, addTimer } = require('./timer-board');
const { parseTimerText } = require('./parser');

const client = new Client({ 
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

// Load slash commands
client.commands = new Collection();
const cmdFiles = fs.readdirSync(path.join(__dirname, 'commands')).filter(f => f.endsWith('.js'));
for (const file of cmdFiles) {
  const cmd = require(`./commands/${file}`);
  client.commands.set(cmd.data.name, cmd);
  console.log(`[bot] loaded command: ${cmd.data.name}`);
}

client.once('ready', async () => {
  console.log(`[bot] logged in as ${client.user.tag}`);

  // Render initial timer board
  await updateBoard(client).catch(err => console.error('[bot] timer board init error:', err));

  // Start background polling
  startPolling(client);
});

client.on('messageCreate', async message => {
  if (message.author.bot) return;
  const pasteChannelId = process.env.PASTE_CHANNEL_ID || process.env.TIMER_CHANNEL_ID;
  if (!pasteChannelId || message.channelId !== pasteChannelId) return;

  const parsed = parseTimerText(message.content);
  if (!parsed) return;

  if (parsed.isPoco) {
    addTimer({
      structure: parsed.structure,
      system: parsed.system,
      corpName: parsed.corpName,
      type: 'poco',
      expires: parsed.expires,
      addedBy: message.author.username
    });
    // Add the POCO custom emoji instead of a green check mark to increment the existing counter
    await message.react('1405280029017112606').catch(() => {});
    await updateBoard(client).catch(() => {});
  } else {
    // Non-POCO paste: auto-add as 'other' (no reaction prompts)
    addTimer({
      structure: parsed.structure,
      system: parsed.system,
      corpName: parsed.corpName,
      type: 'other',
      expires: parsed.expires,
      addedBy: message.author.username
    });
    await updateBoard(client).catch(() => {});
  }
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const cmd = client.commands.get(interaction.commandName);
  if (!cmd) return;

  try {
    await cmd.execute(interaction);
  } catch (err) {
    console.error(`[bot] error in /${interaction.commandName}:`, err);
    const msg = { content: '❌ Something went wrong.', ephemeral: true };
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(msg).catch(() => {});
    } else {
      await interaction.reply(msg).catch(() => {});
    }
  }
});

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error('[bot] DISCORD_TOKEN is not set. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

client.login(token);
