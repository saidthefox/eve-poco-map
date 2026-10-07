const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { addTimer, removeTimer, loadTimers, buildBoardEmbed, updateBoard } = require('../timer-board');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('timer')
    .setDescription('Manage the corp timer board')
    .addSubcommand(sub =>
      sub.setName('add')
        .setDescription('Add a new structure timer')
        .addStringOption(o => o.setName('structure').setDescription('Structure name').setRequired(true))
        .addStringOption(o => o.setName('system').setDescription('Solar system name').setRequired(true))
        .addStringOption(o => o.setName('type').setDescription('Timer type').setRequired(true)
          .addChoices(
            { name: '🟡 Shield', value: 'shield' },
            { name: '🟠 Armor', value: 'armor' },
            { name: '🔴 Hull', value: 'hull' },
            { name: '🪐 POCO RF', value: 'poco' },
            { name: '⚪ Other', value: 'other' },
          ))
        .addStringOption(o => o.setName('expires').setDescription('Expiry time in EVE (UTC): YYYY-MM-DD HH:MM').setRequired(true))
        .addStringOption(o => o.setName('notes').setDescription('Optional notes').setRequired(false))
    )
    .addSubcommand(sub =>
      sub.setName('remove')
        .setDescription('Remove a timer by ID')
        .addIntegerOption(o => o.setName('id').setDescription('Timer ID (shown on the board)').setRequired(true))
    )
    .addSubcommand(sub =>
      sub.setName('list')
        .setDescription('Show current timers (private)')
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'add') {
      const structure = interaction.options.getString('structure');
      const system = interaction.options.getString('system');
      const type = interaction.options.getString('type');
      const expiresRaw = interaction.options.getString('expires');
      const notes = interaction.options.getString('notes') || '';
      const addedBy = interaction.user.username;

      // Parse the expires string as UTC
      const expires = new Date(expiresRaw.trim().replace(' ', 'T') + ':00Z');
      if (isNaN(expires.getTime())) {
        return interaction.reply({ content: '❌ Invalid date format. Use `YYYY-MM-DD HH:MM` (EVE time = UTC).', ephemeral: true });
      }

      const id = addTimer({ structure, system, type, expires: expires.toISOString(), notes, addedBy });
      await interaction.reply({ content: `✅ Timer added (ID: \`${id}\`). Updating board…`, ephemeral: true });
      await updateBoard(interaction.client);

    } else if (sub === 'remove') {
      const id = interaction.options.getInteger('id');
      const ok = removeTimer(id);
      if (!ok) return interaction.reply({ content: `❌ No timer with ID \`${id}\`.`, ephemeral: true });
      await interaction.reply({ content: `✅ Timer \`${id}\` removed. Updating board…`, ephemeral: true });
      await updateBoard(interaction.client);

    } else if (sub === 'list') {
      const embed = await buildBoardEmbed(interaction.client);
      await interaction.reply({ embeds: [embed], ephemeral: true });
    }
  },
};
