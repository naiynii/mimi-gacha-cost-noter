const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, LabelBuilder, StringSelectMenuBuilder } = require('discord.js');
const vision = require('@google-cloud/vision');
const path = require('path');
const sheets = require('../utils/googleSheets');

// Initialize Vision Client
const credentialsPath = path.join(__dirname, '../../google-credentials.json');
const visionClient = new vision.ImageAnnotatorClient({ keyFilename: credentialsPath });

module.exports = {
  data: new SlashCommandBuilder()
    .setName('topup_slip')
    .setDescription('Upload slip to auto-fill top-up (ให้เมมช่วยอ่านสลิปมิว!)')
    .addStringOption(option => 
      option.setName('game')
        .setDescription('Select game (พิมพ์ชื่อเกมใหม่ หรือเลือกจากความทรงจำมิว!)')
        .setAutocomplete(true)
        .setRequired(true)
    )
    .addAttachmentOption(option =>
      option.setName('slip')
        .setDescription('รูปสลิปโอนเงิน (เมมจะสแกนยอดเงินให้เอง!)')
        .setRequired(true)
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
    await interaction.deferReply({ ephemeral: true });

    const gameName = interaction.options.getString('game');
    const attachment = interaction.options.getAttachment('slip');

    // Only accept images
    if (!attachment.contentType || !attachment.contentType.startsWith('image/')) {
        return interaction.editReply('❌ มิว! เมมอ่านได้เฉพาะไฟล์รูปภาพนะ ลองส่งรูปสลิปมาใหม่นะมิว~');
    }

    try {
        await interaction.editReply('🔍 เมมกำลังเพ่งอ่านสลิปอยู่มิว... รอแป๊บนะ!');

        // Call Google Cloud Vision OCR
        const [result] = await visionClient.textDetection(attachment.url);
        const detections = result.textAnnotations;
        const fullText = detections.length > 0 ? detections[0].description : '';

        // Extract Amount
        let amount = '';
        // Look for keywords followed by numbers with decimals
        const amountRegex = /(?:จำนวนเงิน|ยอดโอน|amount|ยอดเงิน|รวมเงิน)[\s:.-]*([0-9,]+(?:\.\d{2})?)/i;
        const match = fullText.match(amountRegex);
        
        if (match) {
            // Remove commas
            amount = match[1].replace(/,/g, '');
        } else {
            // Fallback: look for the largest number ending in .00
            const numMatches = fullText.match(/[0-9,]+\.\d{2}/g);
            if (numMatches) {
                let maxNum = 0;
                for (const numStr of numMatches) {
                    const num = parseFloat(numStr.replace(/,/g, ''));
                    if (num > maxNum) maxNum = num;
                }
                if (maxNum > 0) amount = maxNum.toString();
            }
        }

        // Extract Date (DD/MM/YYYY)
        let dateObj = new Date(); // default to today
        let finalDate = `${String(dateObj.getDate()).padStart(2, '0')}/${String(dateObj.getMonth() + 1).padStart(2, '0')}/${dateObj.getFullYear()}`;

        // Attempt to find a date string in DD/MM/YYYY, DD/MM/YY
        const dateRegex = /\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/;
        const dateMatch = fullText.match(dateRegex);
        if (dateMatch) {
            let d = parseInt(dateMatch[1], 10);
            let m = parseInt(dateMatch[2], 10);
            let y = parseInt(dateMatch[3], 10);
            if (y < 100) y += 2000;
            if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
                finalDate = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
            }
        }

        const confirmEmbed = new EmbedBuilder()
            .setColor(0xFF99CC)
            .setTitle('✨ เมมอ่านสลิปเสร็จแล้วมิว!')
            .setDescription(`เมมพยายามแกะตัวหนังสือออกมาได้ตามนี้ ลองเช็คดูนะมิวว่าถูกมั้ย?\n\n🎮 **เกม:** ${gameName}\n💰 **จำนวนเงิน:** ${amount ? amount + ' THB' : 'หาไม่เจอมิว 😭'}\n📅 **วันที่:** ${finalDate}`)
            .setFooter({ text: 'กดปุ่มด้านล่างเพื่อแก้ไข/ยืนยันข้อมูลและบันทึกนะมิว!' });

        // Safely encode gameName for customId
        let chars = Array.from(gameName);
        // Truncate encoded game name to 50 chars to avoid Discord 100 char limit on total customId
        while (encodeURIComponent(chars.join('')).length > 50) {
            chars.pop();
        }
        const encodedGameName = encodeURIComponent(chars.join(''));

        // Format: slip_confirm_encodedGameName_amount_date
        const safeAmount = amount ? amount.substring(0, 15) : '0';
        const safeDate = finalDate.replace(/\//g, '-');
        
        const button = new ButtonBuilder()
            .setCustomId(`slip_confirm_${encodedGameName}|${safeAmount}|${safeDate}`)
            .setLabel('📝 กรอกรายละเอียดต่อ')
            .setStyle(ButtonStyle.Primary);

        const row = new ActionRowBuilder().addComponents(button);

        await interaction.editReply({ content: '', embeds: [confirmEmbed], components: [row] });
    } catch (error) {
        console.error('Error in OCR:', error);
        
        // Explain to the user about enabling the API if it fails due to permissions
        if (error.message && error.message.includes('Cloud Vision API has not been used')) {
            await interaction.editReply('❌ เมมอ่านสลิปไม่ได้มิว! ผู้ดูแลระบบต้องไปกดเปิดใช้ **Cloud Vision API** ใน Google Cloud Console ก่อนนะมิว~ ( API Not Enabled )');
        } else {
            await interaction.editReply('❌ แงง... เมมตาลายไปหมดแล้ว อ่านสลิปไม่ได้มิว! (API Error หรือรูปอาจจะไม่ชัด)');
        }
    }
  },

  async executeButton(interaction) {
     if (!interaction.customId.startsWith('slip_confirm_')) return;
     
     const dataString = interaction.customId.replace('slip_confirm_', '');
     const parts = dataString.split('|');

     const encodedGameName = parts[0];
     const amount = parts[1];
     const dateStr = parts[2].replace(/-/g, '/');
     const gameName = decodeURIComponent(encodedGameName);

     // Load the shop list before building the modal (cached for 60s so this stays within Discord's 3s limit)
     let shops;
     try {
       shops = await sheets.getShops();
     } catch (error) {
       console.error('Error loading shops:', error);
       return interaction.reply({ content: '❌ แงง... เมมเปิดรายชื่อร้านเติมไม่ได้มิว! ผู้บุกเบิกลองกดปุ่มใหม่อีกครั้งนะมิว~ (Database Error)', ephemeral: true });
     }
     if (shops.length === 0) {
       return interaction.reply({ content: '❌ มิว! เมมยังไม่มีรายชื่อร้านเติมเลย ผู้บุกเบิกช่วยเพิ่มร้านลงในชีตก่อนนะมิว~', ephemeral: true });
     }

     // We will reuse the 'topup_modal_' prefix so it triggers topup.js saving logic!
     const modal = new ModalBuilder()
      .setCustomId(`topup_modal_${encodedGameName}|${interaction.id}`)
      .setTitle('ฟอร์มบันทึกความทรงจำของเมม 📝');

    const amountInput = new TextInputBuilder()
      .setCustomId('input_amount')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    if (amount && amount !== '0') {
        amountInput.setValue(amount);
    }

    const dateInput = new TextInputBuilder()
      .setCustomId('input_date')
      .setStyle(TextInputStyle.Short)
      .setValue(dateStr)
      .setRequired(false);

    const itemsInput = new TextInputBuilder()
      .setCustomId('input_items')
      .setStyle(TextInputStyle.Paragraph)
      .setPlaceholder('เช่น พรแห่งดวงจันทร์ 150, แพ็กใหญ่ 3550')
      .setRequired(true);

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

    // Discord allows showing a modal in response to a button click!
    await interaction.showModal(modal);
  }
};
