const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const sheets = require('../utils/googleSheets');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('undo')
    .setDescription('Undo latest top-up (ให้เมมลบความทรงจำล่าสุดมิว!)'),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    try {
      const userId = interaction.user.id;
      const latest = await sheets.getLatestRecord(userId);

      if (!latest) {
        return interaction.editReply('❌ ไม่เจอความทรงจำเลยมิว! ผู้บุกเบิกยังไม่เคยบันทึกอะไรไว้เลยนะ~');
      }

      // Show confirmation embed
      const confirmEmbed = new EmbedBuilder()
        .setColor(0xFFAA00)
        .setTitle('⚠️ เมมจะลบความทรงจำล่าสุดนี้นะมิว!')
        .setDescription('ตรวจสอบให้ดีก่อนนะ ลบแล้วเรียกคืนไม่ได้มิว!')
        .addFields(
          { name: '🎮 เกม', value: latest.game || '-', inline: true },
          { name: '💰 จำนวน', value: `${latest.amount || '0'} THB`, inline: true },
          { name: '📅 วันที่', value: latest.date || '-', inline: true },
          { name: '🏪 ร้านเติม', value: latest.shop || '-', inline: true },
          { name: '📝 รายละเอียด', value: latest.detail || '-' }
        )
        .setFooter({ text: `ID: ${latest.id}` });

      const buttons = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`undo_confirm_${latest.id}`)
          .setLabel('✅ ยืนยันลบมิว!')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('undo_cancel')
          .setLabel('❌ ยกเลิก')
          .setStyle(ButtonStyle.Secondary)
      );

      await interaction.editReply({ embeds: [confirmEmbed], components: [buttons] });
    } catch (error) {
      console.error('Error executing undo command:', error);
      await interaction.editReply('❌ แงง... เมมหาความทรงจำไม่เจอมิว! (Database Error)');
    }
  },

  async executeButton(interaction) {
    const customId = interaction.customId;

    if (customId === 'undo_cancel') {
      await interaction.update({ content: '👌 โอเค~ เมมยกเลิกไม่ลบแล้วนะมิว!', embeds: [], components: [] });
      return;
    }

    if (customId.startsWith('undo_confirm_')) {
      const recordId = customId.replace('undo_confirm_', '');

      try {
        const deleted = await sheets.deleteRecord(recordId);
        if (deleted) {
          await interaction.update({ content: '🗑️ เมมลบความทรงจำล่าสุดให้เรียบร้อยแล้วมิว! เหมือนไม่เคยเกิดขึ้นเลย~ ✨', embeds: [], components: [] });
        } else {
          await interaction.update({ content: '❌ หาความทรงจำที่จะลบไม่เจอมิว... อาจจะถูกลบไปแล้วก็ได้นะ', embeds: [], components: [] });
        }
      } catch (error) {
        console.error('Error deleting record in undo:', error);
        await interaction.update({ content: '❌ แงง... เมมลบความทรงจำไม่ได้มิว! (Database Error)', embeds: [], components: [] });
      }
    }
  }
};
