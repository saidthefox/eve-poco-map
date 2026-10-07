// Run once with: node deploy-commands.js
// Registers slash commands with Discord (guild-scoped = instant, global = up to 1hr delay)
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const { REST, Routes } = require('discord.js');
const fs = require('fs');
const path = require('path');

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !clientId) {
  console.error('DISCORD_TOKEN and DISCORD_CLIENT_ID must be set in .env');
  process.exit(1);
}

const commands = [];
const cmdFiles = fs.readdirSync(path.join(__dirname, 'commands')).filter(f => f.endsWith('.js'));
for (const file of cmdFiles) {
  const cmd = require(`./commands/${file}`);
  commands.push(cmd.data.toJSON());
}

const rest = new REST().setToken(token);

(async () => {
  console.log(`Registering ${commands.length} slash command(s)…`);

  if (guildId) {
    // Guild-scoped: instant
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: commands });
    console.log(`✅ Registered to guild ${guildId} (instant)`);
  } else {
    // Global: up to 1 hour to propagate
    await rest.put(Routes.applicationCommands(clientId), { body: commands });
    console.log('✅ Registered globally (may take up to 1 hour to appear)');
  }
})().catch(err => {
  console.error('Failed to register commands:', err);
  process.exit(1);
});
