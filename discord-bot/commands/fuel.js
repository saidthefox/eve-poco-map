const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getCachedStructures } = require('../esi');

function formatCountdown(ms) {
  if (ms <= 0) return '**EXPIRED**';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return `${h}h ${m}m`;
}

function fuelIcon(ms) {
  if (ms <= 0) return '⬛';
  if (ms < 24 * 3600000) return '🔴';
  if (ms < 3 * 24 * 3600000) return '🟠';
  if (ms < 7 * 24 * 3600000) return '🟡';
  return '🟢';
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('fuel')
    .setDescription('Show fuel status for all monitored structures'),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const structures = getCachedStructures();
    const now = Date.now();

    if (!structures.length) {
      return interaction.editReply('No structure data cached yet. The server may still be loading.');
    }

    // Sort: least fuel first
    const sorted = [...structures]
      .filter(s => s.fuel_expires)
      .sort((a, b) => new Date(a.fuel_expires) - new Date(b.fuel_expires));

    const noFuel = structures.filter(s => !s.fuel_expires);

    const lines = [];
    for (const s of sorted) {
      const exp = new Date(s.fuel_expires).getTime();
      const left = exp - now;
      const icon = fuelIcon(left);
      const countdown = formatCountdown(left);
      const expStr = new Date(s.fuel_expires).toISOString().replace('T', ' ').slice(0, 16);
      lines.push(`${icon} **${s.name || `ID ${s.structure_id}`}**\n  Expires ${expStr} EVE — ${countdown}`);
    }

    for (const s of noFuel) {
      lines.push(`⬛ **${s.name || `ID ${s.structure_id}`}** — no fuel data`);
    }

    // Pack lines into chunks under Discord's 4096-char embed description limit.
    // Each chunk is sent as its own message (editReply + followUps) so we also
    // stay under the 6000-char per-message embed cap as the structure list grows.
    const chunks = [];
    let current = '';
    for (const line of lines) {
      if (current && current.length + line.length + 2 > 4000) {
        chunks.push(current);
        current = '';
      }
      current += (current ? '\n\n' : '') + line;
    }
    if (current) chunks.push(current);
    if (chunks.length === 0) chunks.push('*No structures with fuel data.*');

    for (let i = 0; i < chunks.length; i++) {
      const embed = new EmbedBuilder()
        .setColor(0x2c2f33)
        .setDescription(chunks[i])
        .setTimestamp();
      if (i === 0) embed.setTitle('⛽ Structure Fuel Status');
      if (i === chunks.length - 1) {
        embed.setFooter({ text: 'Data from cache — refreshed every 5 min by server' });
      }
      if (i === 0) await interaction.editReply({ embeds: [embed] });
      else await interaction.followUp({ embeds: [embed], ephemeral: true });
    }
  },
};
