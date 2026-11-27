const { SlashCommandBuilder, EmbedBuilder, Colors } = require('discord.js');
const sheets = require('../utils/googleSheets');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('summary')
    .setDescription('View top-up summary (ให้เมมสรุปยอดความทรงจำให้มิว!)')
    .addStringOption(option => 
      option.setName('game')
        .setDescription('Optional: Filter by specific game (ระบุชื่อเกมที่อยากดูมิว!)')
        .setAutocomplete(true)
        .setRequired(false)
    ),

  async autocomplete(interaction) {
    const focusedValue = interaction.options.getFocused();
    const userId = interaction.user.id;
    const userGames = await sheets.getUserGames(userId);
    const filtered = userGames.filter(choice => choice.toLowerCase().includes(focusedValue.toLowerCase()));
    await interaction.respond(
      filtered.slice(0, 25).map(choice => ({ name: choice, value: choice }))
    );
  },

  async execute(interaction) {
    const gameFilter = interaction.options.getString('game');
    
    // Google Sheets might be slow
    await interaction.deferReply();

    try {
        const data = await sheets.getSummary(interaction.user.id, gameFilter);
        
        // Build Embed
        let title = gameFilter ? `📊 สรุปความทรงจำสำหรับเกม ${gameFilter} มิว!` : `📊 สรุปความทรงจำทั้งหมดที่เมมดูแลอยู่มิว!`;
        const embed = new EmbedBuilder()
            .setColor(Colors.Blue)
            .setTitle(title)
            .setAuthor({ name: interaction.user.username, iconURL: interaction.user.displayAvatarURL() })
            .addFields({ name: '✨ ยอดรวมความทรงจำ (Total Spent)', value: `**${data.total.toLocaleString()} THB**`, inline: false });
            
        // Sort items by date descending (DD/MM/YYYY format)
        if (data.items.length > 0) {
            // Helper to parse DD/MM/YYYY
            const parseDate = (dStr) => {
                if (!dStr) return 0;
                const parts = dStr.split('/');
                if (parts.length === 3) {
                    let year = parseInt(parts[2], 10);
                    if (year < 100) year += 2000;
                    return new Date(year, parts[1] - 1, parts[0]).getTime();
                }
                return 0;
            };

            // Pre-calculate parsed dates and store original index for stable sort (newest insertion first on ties)
            const mappedItems = data.items.map((item, index) => ({
                item,
                parsedDate: parseDate(item.date),
                index
            }));

            mappedItems.sort((a, b) => {
                if (b.parsedDate !== a.parsedDate) {
                    return b.parsedDate - a.parsedDate; // Date descending
                }
                return b.index - a.index; // Newest insertion first on same date
            });

            // Get top 5 newest items
            const recent = mappedItems.slice(0, 5).map(m => m.item);
            let historyText = '';
            for (const item of recent) {
                const gameLabel = gameFilter ? '' : `[${item.game}] `;
                const shopLabel = item.shop ? ` · 🏪 ${item.shop}` : '';
                historyText += `• ${item.date} - ${gameLabel}**${item.amount || '0'} THB**${shopLabel}\n  └ *${item.detail}*\n`;
            }
            embed.addFields({ name: '📝 ความทรงจำล่าสุดที่เมมจดไว้', value: historyText });
        } else {
            embed.setDescription('อ๊ะ... เมมหาความทรงจำไม่เจอมิว! ผู้บุกเบิกยังไม่ได้ให้เมมบันทึกอะไรไว้เลย~');
        }

        await interaction.editReply({ embeds: [embed] });
    } catch (error) {
        console.error(error);
        await interaction.editReply('❌ แงง... เมมค้นหาความทรงจำไม่เจอมิว! ระบบขัดข้องนิดหน่อย (Database Error)');
    }
  }
};
