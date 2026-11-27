const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const sheets = require('../utils/googleSheets');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('delete')
    .setDescription('Delete a specific top-up (ให้เมมลบความทรงจำที่เลือกมิว!)'),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    try {
      const userId = interaction.user.id;
      const records = await sheets.getRecentRecords(userId, 25);

      if (records.length === 0) {
        return interaction.editReply('❌ ไม่เจอความทรงจำเลยมิว! ผู้บุกเบิกยังไม่เคยบันทึกอะไรไว้เลยนะ~');
      }

      // Build select menu options from recent records
      const options = records.map((record) => {
        // Discord select menu label max 100 chars, description max 100 chars
        const label = `${record.date} - ${record.game} - ${record.amount} THB`;
        const description = (record.shop ? `🏪 ${record.shop} | ${record.detail || '-'}` : (record.detail || '-')).substring(0, 100);

        return {
          label: label.substring(0, 100),
          description: description,
          value: record.id, // UUID as the value
        };
      });

      const selectMenu = new StringSelectMenuBuilder()
        .setCustomId('delete_select')
        .setPlaceholder('เลือกความทรงจำที่จะลบมิว...')
        .addOptions(options);

      const selectRow = new ActionRowBuilder().addComponents(selectMenu);

      const embed = new EmbedBuilder()
        .setColor(0xFF6666)
        .setTitle('🗑️ เลือกความทรงจำที่จะลบนะมิว!')
        .setDescription(`เมมเจอความทรงจำทั้งหมด **${records.length}** รายการ (แสดง 25 ล่าสุด)\nเลือกจากรายการด้านล่างได้เลยมิว~`)
        .setFooter({ text: '⚠️ ลบแล้วเรียกคืนไม่ได้นะมิว!' });

      await interaction.editReply({ embeds: [embed], components: [selectRow] });
    } catch (error) {
      console.error('Error executing delete command:', error);
      await interaction.editReply('❌ แงง... เมมหาความทรงจำไม่เจอมิว! (Database Error)');
    }
  },

  async executeSelectMenu(interaction) {
    const selectedId = interaction.values[0];

    try {
      // Fetch the record details to show confirmation
      const userId = interaction.user.id;
      const records = await sheets.getRecentRecords(userId, 25);
      const selected = records.find(r => r.id === selectedId);

      if (!selected) {
        return interaction.update({ content: '❌ หาความทรงจำนี้ไม่เจอมิว... อาจจะถูกลบไปแล้วก็ได้นะ', embeds: [], components: [] });
      }

      // Show confirmation
      const confirmEmbed = new EmbedBuilder()
        .setColor(0xFFAA00)
        .setTitle('⚠️ เมมจะลบความทรงจำนี้นะมิว!')
        .setDescription('ตรวจสอบให้ดีก่อนนะ ลบแล้วเรียกคืนไม่ได้มิว!')
        .addFields(
          { name: '🎮 เกม', value: selected.game || '-', inline: true },
          { name: '💰 จำนวน', value: `${selected.amount || '0'} THB`, inline: true },
          { name: '📅 วันที่', value: selected.date || '-', inline: true },
          { name: '🏪 ร้านเติม', value: selected.shop || '-', inline: true },
          { name: '📝 รายละเอียด', value: selected.detail || '-' }
        )
        .setFooter({ text: `ID: ${selected.id}` });

      const buttons = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`delete_confirm_${selected.id}`)
          .setLabel('✅ ยืนยันลบมิว!')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('delete_cancel')
          .setLabel('❌ ยกเลิก')
          .setStyle(ButtonStyle.Secondary)
      );

      await interaction.update({ embeds: [confirmEmbed], components: [buttons] });
    } catch (error) {
      console.error('Error in delete select menu:', error);
      await interaction.update({ content: '❌ แงง... เมมเกิดข้อผิดพลาดมิว! (Database Error)', embeds: [], components: [] });
    }
  },

  async executeButton(interaction) {
    const customId = interaction.customId;

    if (customId === 'delete_cancel') {
      await interaction.update({ content: '👌 โอเค~ เมมยกเลิกไม่ลบแล้วนะมิว!', embeds: [], components: [] });
      return;
    }

    if (customId.startsWith('delete_confirm_')) {
      const recordId = customId.replace('delete_confirm_', '');

      try {
        const deleted = await sheets.deleteRecord(recordId);
        if (deleted) {
          await interaction.update({ content: '🗑️ เมมลบความทรงจำที่เลือกให้เรียบร้อยแล้วมิว! เหมือนไม่เคยเกิดขึ้นเลย~ ✨', embeds: [], components: [] });
        } else {
          await interaction.update({ content: '❌ หาความทรงจำที่จะลบไม่เจอมิว... อาจจะถูกลบไปแล้วก็ได้นะ', embeds: [], components: [] });
        }
      } catch (error) {
        console.error('Error deleting record in delete command:', error);
        await interaction.update({ content: '❌ แงง... เมมลบความทรงจำไม่ได้มิว! (Database Error)', embeds: [], components: [] });
      }
    }
  }
};
