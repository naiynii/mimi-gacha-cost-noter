const { SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonBuilder, LabelBuilder, StringSelectMenuBuilder } = require('discord.js');
const { v4: uuidv4 } = require('uuid'); // Need to install uuid
const sheets = require('../utils/googleSheets');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('topup')
    .setDescription('Record top-up (ให้เมมบันทึกความทรงจำใหม่มิว!)')
    .addStringOption(option => 
      option.setName('game')
        .setDescription('Select game (พิมพ์ชื่อเกมใหม่ หรือเลือกจากความทรงจำมิว!)')
        .setAutocomplete(true)
        .setRequired(true)
    ),
    
  async autocomplete(interaction) {
    const focusedValue = interaction.options.getFocused();
    const userId = interaction.user.id;
    
    // Get unique games user has played
    const userGames = await sheets.getUserGames(userId);
    
    // Filter based on what they are typing
    const filtered = userGames.filter(choice => choice.toLowerCase().includes(focusedValue.toLowerCase()));
    
    // Return max 25 choices as per Discord limits
    await interaction.respond(
      filtered.slice(0, 25).map(choice => ({ name: choice, value: choice }))
    );
  },

  async execute(interaction) {
    const gameName = interaction.options.getString('game');

    // Load the shop list before building the modal (cached for 60s so this stays within Discord's 3s limit)
    let shops;
    try {
      shops = await sheets.getShops();
    } catch (error) {
      console.error('Error loading shops:', error);
      return interaction.reply({ content: '❌ แงง... เมมเปิดรายชื่อร้านเติมไม่ได้มิว! ผู้บุกเบิกลองใหม่อีกครั้งนะมิว~ (Database Error)', ephemeral: true });
    }
    if (shops.length === 0) {
      return interaction.reply({ content: '❌ มิว! เมมยังไม่มีรายชื่อร้านเติมเลย ผู้บุกเบิกช่วยเพิ่มร้านลงในชีตก่อนนะมิว~', ephemeral: true });
    }
    
    // Safely truncate game name to fit Discord's 100 char limit for customId (topup_modal_ is 12 chars, and |${interaction.id} is ~20 chars)
    // Convert to array to handle emojis (surrogate pairs) properly without cutting them in half
    let chars = Array.from(gameName);
    while (encodeURIComponent(chars.join('')).length > 65) {
      chars.pop();
    }
    const encodedGameName = encodeURIComponent(chars.join(''));

    const modal = new ModalBuilder()
      .setCustomId(`topup_modal_${encodedGameName}|${interaction.id}`)
      .setTitle('ฟอร์มบันทึกความทรงจำของเมม 📝');

    // 1. Total Amount
    const amountInput = new TextInputBuilder()
      .setCustomId('input_amount')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('เช่น 3700')
      .setRequired(true);

    // 2. Date
    const dateInput = new TextInputBuilder()
      .setCustomId('input_date')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('เว้นว่างไว้สำหรับวันนี้มิว! (เช่น 5/9/26 หรือ 12/04/2026)')
      .setRequired(false);

    // 3. Items Detail
    const itemsInput = new TextInputBuilder()
      .setCustomId('input_items')
      .setStyle(TextInputStyle.Paragraph)
      .setPlaceholder('เช่น พรแห่งดวงจันทร์ 150, แพ็กใหญ่ 3550')
      .setRequired(true);

    // 4. Remark
    const remarkInput = new TextInputBuilder()
      .setCustomId('input_remark')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('บันทึกความรู้สึกเพิ่มเติมให้เมมจดได้นะมิว!')
      .setRequired(false);

    // 5. Shop (no default option, so the user must pick one)
    const shopSelect = new StringSelectMenuBuilder()
      .setCustomId('input_shop')
      .setPlaceholder('เลือกร้านที่ผู้บุกเบิกเติมมาให้เมมหน่อยนะมิว~')
      .setRequired(true)
      .addOptions(shops.slice(0, 25).map(shop => ({ label: shop, value: shop })));

    // Text inputs inside ActionRows are deprecated in discord.js 14.26, so every field goes in a Label
    modal.addLabelComponents(
      new LabelBuilder().setLabel('จำนวนเงินที่เปย์ไป (THB)').setTextInputComponent(amountInput),
      new LabelBuilder().setLabel('วันที่ทำการเติม').setTextInputComponent(dateInput),
      new LabelBuilder().setLabel('รายละเอียดของที่ได้มา').setTextInputComponent(itemsInput),
      new LabelBuilder().setLabel('หมายเหตุเพิ่มเติม (ถ้ามี)').setTextInputComponent(remarkInput),
      new LabelBuilder().setLabel('ร้านเติม').setStringSelectMenuComponent(shopSelect)
    );

    // Show modal
    await interaction.showModal(modal);
  },

  async executeModal(interaction) {
    // 1. Extract inputs
    const amountStr = interaction.fields.getTextInputValue('input_amount');
    const dateStr = interaction.fields.getTextInputValue('input_date');
    const itemsStr = interaction.fields.getTextInputValue('input_items');
    const remarkStr = interaction.fields.getTextInputValue('input_remark');
    const shopName = interaction.fields.getStringSelectValues('input_shop')[0];
    
    // Extract game name from the custom ID
    const customIdParts = interaction.customId.split('topup_modal_');
    const payload = customIdParts[1].split('|');
    const gameName = decodeURIComponent(payload[0]);

    // 2. Validation
    const amount = parseFloat(amountStr);
    if (isNaN(amount) || amount < 0) {
      return interaction.reply({ content: '❌ มิว! จำนวนเงินไม่ถูกต้องนะ ผู้บุกเบิกช่วยกรอกเป็นตัวเลขให้เมมหน่อยนะมิว!', ephemeral: true });
    }

    let finalDate = dateStr.trim();
    if (!finalDate) {
      // Default to today DD/MM/YYYY
      const today = new Date();
      finalDate = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
    } else {
      // Support flexible formats: D/M/YY, DD/MM/YYYY, etc.
      const dateRegex = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;
      const match = finalDate.match(dateRegex);
      if (!match) {
        return interaction.reply({ content: '❌ รูปแบบวันที่ไม่ถูกต้องมิว! รบกวนใช้รูปแบบ DD/MM/YYYY หรือ D/M/YY นะ (เช่น 12/04/2026 หรือ 5/9/26)', ephemeral: true });
      }

      const day = parseInt(match[1], 10);
      const month = parseInt(match[2], 10);
      let year = parseInt(match[3], 10);

      // Convert 2-digit year to 4-digit (assume 2000s)
      if (year < 100) {
        year += 2000;
      }

      // Validate ranges
      if (day < 1 || day > 31 || month < 1 || month > 12 || year < 2000 || year > 2099) {
        return interaction.reply({ content: '❌ วันที่ไม่ถูกต้องมิว! วันต้องอยู่ระหว่าง 1-31 เดือน 1-12 นะ (เช่น 12/04/2026 หรือ 5/9/26)', ephemeral: true });
      }

      // Normalize to DD/MM/YYYY
      finalDate = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
    }

    // 3. Defer reply while writing to database (Discord requirement)
    await interaction.deferReply({ ephemeral: true });

    // Shop must be one of the allowed shops (checked after deferring since a cache miss reads the sheet)
    let allowedShops;
    try {
      allowedShops = await sheets.getShops();
    } catch (error) {
      console.error('Error loading shops:', error);
      return interaction.editReply('❌ แงง... เมมตรวจรายชื่อร้านเติมไม่ได้มิว! ผู้บุกเบิกลองใหม่อีกครั้งนะมิว~ (Database Error)');
    }
    if (!shopName || !allowedShops.includes(shopName)) {
      return interaction.editReply('❌ มิว! ร้านเติมที่เลือกไม่อยู่ในรายชื่อของเมมนะ ผู้บุกเบิกลองกดเปิดฟอร์มแล้วเลือกร้านใหม่อีกครั้งนะมิว~');
    }

    // 4. Write to Google Sheets
    try {
        const dateParts = finalDate.split('/');
        const formattedDateForSheet = `${dateParts[2]}-${dateParts[1]}-${dateParts[0]}`;

        const record = {
            ID: uuidv4(),
            Timestamp: new Date().toISOString(),
            Topup_Date: formattedDateForSheet,
            User_ID: interaction.user.id,
            Username: interaction.user.username,
            Game_Name: gameName,
            Total_Amount: amount,
            Items_Detail: itemsStr,
            Remark: remarkStr || '',
            Shop_Name: shopName
        };

        await sheets.addRecord(record);
        
        // Disable the slip confirm button if this was triggered from a slip confirmation message
        if (interaction.message) {
            try {
                const originalComponents = interaction.message.components;
                const updatedRows = originalComponents.map(row => {
                    const updatedComponents = row.components.map(component => {
                        if (component.type === 2) { // 2 is Button
                            return ButtonBuilder.from(component)
                                .setDisabled(true)
                                .setLabel('บันทึกเรียบร้อยแล้วมิว! ✅');
                        }
                        return component;
                    });
                    return new ActionRowBuilder().addComponents(updatedComponents);
                });
                await interaction.message.edit({ components: updatedRows });
            } catch (err) {
                console.error('Failed to disable slip confirm button:', err);
            }
        }
        
        await interaction.editReply(`✅ เมมบันทึกความทรงจำให้เรียบร้อยแล้วมิว! ✨\nผู้บุกเบิกเปย์เกม **${gameName}** ไป **${amount} THB** (วันที่ ${finalDate})\n🏪 ร้านเติม: ${shopName}\n📝 ของที่ได้มา: ${itemsStr}`);
    } catch (error) {
        console.error(error);
        await interaction.editReply('❌ แงง... เมมทำความทรงจำหล่นหายมิว! บันทึกข้อมูลไม่ได้ (Database Error)');
    }
  }
};
