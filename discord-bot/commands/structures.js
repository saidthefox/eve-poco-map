const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getCachedStructures } = require('../esi');

const STATE_ICON = {
  online: '🟢',
  anchoring: '🟡',
  unanchoring: '🟠',
  armor_reinforce: '🔴',
  hull_reinforce: '💥',
};

function stateLabel(state) {
  const icons = { ...STATE_ICON };
  return (icons[state] || '⚪') + ' ' + (state || 'unknown').replace(/_/g, ' ');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('structures')
    .setDescription('Show state of all monitored structures'),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const structures = getCachedStructures();

    if (!structures.length) {
      return interaction.editReply('No structure data cached yet.');
    }

    const lines = [];
    for (const s of structures) {
      const state = stateLabel(s.state);
      const services = s.services
        ? s.services.filter(sv => sv.state === 'online').map(sv => sv.name).join(', ')
        : '';
      lines.push(
        `**${s.name || `ID ${s.structure_id}`}** — ${state}` +
        (services ? `\n  Services: ${services}` : '')
      );
    }

    const embed = new EmbedBuilder()
      .setTitle('🏗️ Structure Status')
      .setColor(0x2c2f33)
      .setDescription(lines.join('\n\n'))
      .setTimestamp()
      .setFooter({ text: 'Data from cache — refreshed every 5 min by server' });

    await interaction.editReply({ embeds: [embed] });
  },
};
