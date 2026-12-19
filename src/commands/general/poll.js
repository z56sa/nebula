const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const polls = new Map();

module.exports = {
  name: 'poll',
  description: __tr('إنشاء استطلاع رأي تفاعلي بنسب مئوية مباشرة'),
  data: new SlashCommandBuilder()
    .setName('poll')
    .setDescription(__tr('إنشاء استطلاع رأي تفاعلي بنسب مئوية مباشرة'))
    .addStringOption(o => o.setName('question').setDescription('سؤال الاستطلاع').setRequired(true))
    .addStringOption(o => o.setName('option1').setDescription('الخيار الأول').setRequired(true))
    .addStringOption(o => o.setName('option2').setDescription('الخيار الثاني').setRequired(true))
    .addStringOption(o => o.setName('option3').setDescription('الخيار الثالث').setRequired(false))
    .addStringOption(o => o.setName('option4').setDescription('الخيار الرابع').setRequired(false)),

  async execute(interaction) {
    const question = interaction.options.getString('question');
    const options = [
      interaction.options.getString('option1'),
      interaction.options.getString('option2'),
      interaction.options.getString('option3'),
      interaction.options.getString('option4')
    ].filter(Boolean);

    const state = { question, options, votes: new Map() };
    const buildEmbed = () => {
      const total = state.votes.size;
      const counts = options.map((_, i) => [...state.votes.values()].filter(v => v === i).length);
      const lines = options.map((opt, i) => {
        const pct = total ? Math.round((counts[i] / total) * 100) : 0;
        const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
        return `**${i + 1}. ${opt}**\n\`${bar}\` **${pct}%** (${counts[i]})`;
      });
      return new EmbedBuilder()
        .setColor('#8B35FF')
        .setTitle('📊 ' + question)
        .setDescription(lines.join('\n\n'))
        .setFooter({ text: __tr("إجمالي الأصوات: {0}", { 0: (total) }) })
        .setTimestamp();
    };

    const row = new ActionRowBuilder().addComponents(
      options.map((_, i) =>
        new ButtonBuilder().setCustomId(`poll_vote_${i}`).setLabel(`${i + 1}`).setStyle(ButtonStyle.Secondary)
      )
    );

    const msg = await interaction.reply({ embeds: [buildEmbed()], components: [row], fetchReply: true });
    polls.set(msg.id, { state, buildEmbed });

    const collector = msg.createMessageComponentCollector({ time: 24 * 60 * 60 * 1000 });
    collector.on('collect', async i => {
      const idx = Number(i.customId.split('_').pop());
      state.votes.set(i.user.id, idx);
      await i.update({ embeds: [buildEmbed()] });
    });
  }
};
