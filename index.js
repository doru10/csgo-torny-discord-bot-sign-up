require('dotenv').config();
const { 
    Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, 
    ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder,
    ButtonBuilder, ButtonStyle
} = require('discord.js');
const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');
const credentials = JSON.parse(process.env.GOOGLE_CREDS);

// ==========================================
// 1. GOOGLE SHEETS SETUP
// ==========================================
const SHEET_ID = '1gti-9IL8q_Upf8sJnSOTR1thhd-LLcicrqEcs75u0q8'; 

const serviceAccountAuth = new JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const doc = new GoogleSpreadsheet(SHEET_ID, serviceAccountAuth);

// ==========================================
// 2. DISCORD BOT SETUP
// ==========================================
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const db = new Map(); // In-memory tracking for fast lookups

const commands = [
    new SlashCommandBuilder().setName('signup').setDescription('Tournament registration'),
].map(command => command.toJSON());

// ==========================================
// 3. HELPER FUNCTIONS (MATH, ICONS, & LINKS)
// ==========================================
function validateSteamInput(input) {
    if (!input) return 'None';
    if (input.includes('steamcommunity.com') || input.includes('http')) {
        return input; 
    } 
    return `⚠️ NO LINK: ${input}`;
}

function calculatePowerScore(input) {
    if (!input) return 10; 
    const str = input.toLowerCase().replace(/,/g, ''); 

    // TIER 1: Elite / Semi-Pro (Score 85-100)
    if (str.match(/faceit.*10|level 10|l10|2[0-9]{3}\s*elo|3[0-9]{3}\s*elo|challenger|global|ge|supreme|smfc|1[8-9][0-9]{2,3}|2[0-9]{4}/)) return 95;
    
    // TIER 2: High Skill (Score 65-84)
    if (str.match(/faceit.*[7-9]|level [7-9]|l[7-9]|lem|le|eagle|dmg|1[3-7][0-9]{2,3}/)) return 75;
    
    // TIER 3: Average / Mid (Score 35-64)
    if (str.match(/faceit.*[4-6]|level [4-6]|l[4-6]|mge|mg2|mg1|master guardian|nova|gn[1-4]|[7-9][0-9]{3}|1[0-2][0-9]{3}/)) return 50;
    
    // TIER 4: Low Skill (Score 10-34)
    if (str.match(/faceit.*[1-3]|level [1-3]|l[1-3]|silver|s[1-6]|sem|se|[1-6][0-9]{3}/)) return 25;

    return 40; // Fallback score if unreadable
}

function getRoleIcon(input) {
    if (!input) return '❓ Flex/Other';
    const str = input.toLowerCase();
    
    if (str.includes('awp') || str.includes('sniper')) return '🎯 AWPer';
    if (str.includes('igl') || str.includes('leader')) return '🧠 IGL';
    if (str.includes('sup')) return '🛡️ Support';
    if (str.includes('rifl')) return '🔫 Rifler';
    
    return '❓ Flex/Other';
}

// ==========================================
// 4. BOT STARTUP (LOAD PREVIOUS DATA)
// ==========================================
client.once('ready', async () => {
    console.log(`Bot Online: ${client.user.tag}`);
    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
    await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
    
    try {
        await doc.loadInfo(); 
        const sheet = doc.sheetsByIndex[0]; 
        const rows = await sheet.getRows();
        
        // Load existing data so edits work perfectly after a restart
        rows.forEach(row => {
            db.set(row.get('DiscordID'), {
                Username: row.get('Username'),
                AvatarURL: row.get('AvatarURL'),
                Steam: row.get('Steam'),
                Region: row.get('Region'),
                Skill: row.get('Skill'),
                PowerScore: row.get('PowerScore'),
                Hours: row.get('Hours'),
                Role: row.get('Role')
            });
        });
        console.log(`Loaded ${db.size} unique player registrations from Google Sheets.`);
    } catch (err) {
        console.error("Failed to connect to Google Sheets! Check your JSON file and Sheet ID.", err);
    }
});

// ==========================================
// 5. COMMAND & MODAL LOGIC
// ==========================================
client.on('interactionCreate', async interaction => {
    
    // Triggered when user types /signup
    if (interaction.isChatInputCommand() && interaction.commandName === 'signup') {
        if (db.has(interaction.user.id)) {
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('edit_signup').setLabel('Edit Registration').setStyle(ButtonStyle.Primary)
            );
            return await interaction.reply({ 
                content: 'You have already registered! Click below to edit your details.', 
                components: [row], 
                ephemeral: true 
            });
        }
        showRegistrationModal(interaction);
    }

    // Triggered when user clicks "Edit Registration"
    if (interaction.isButton() && interaction.customId === 'edit_signup') {
        let existingData = db.get(interaction.user.id);
        
        // Remove the "⚠️ NO LINK:" prefix and Role Emoji if they are editing so it doesn't clutter their text box
        if (existingData) {
            if (existingData.Steam && existingData.Steam.startsWith('⚠️ NO LINK: ')) {
                existingData.Steam = existingData.Steam.replace('⚠️ NO LINK: ', '');
            }
            if (existingData.Role) {
                // Strips out the emojis when showing the edit menu
                existingData.Role = existingData.Role.replace(/[🎯🧠🛡️🔫❓]/g, '').trim();
            }
        }
        
        showRegistrationModal(interaction, existingData);
    }

    // Triggered when user submits the popup form
    if (interaction.isModalSubmit() && interaction.customId === 'signup_modal') {
        await interaction.deferReply({ ephemeral: true }); 
        
        const userId = interaction.user.id;
        const isUpdate = db.has(userId);
        
        const newData = {
            DiscordID: userId,
            Username: interaction.user.username,
            AvatarURL: interaction.user.displayAvatarURL({ extension: 'png', size: 128 }), 
            Steam: validateSteamInput(interaction.fields.getTextInputValue('steam')), 
            Region: interaction.fields.getTextInputValue('region'),
            Skill: interaction.fields.getTextInputValue('skill') || 'None provided',
            PowerScore: calculatePowerScore(interaction.fields.getTextInputValue('skill')), 
            Hours: interaction.fields.getTextInputValue('hours'),
            Role: getRoleIcon(interaction.fields.getTextInputValue('role')), 
            Timestamp: new Date().toLocaleString(),
            EntryType: isUpdate ? 'UPDATED' : 'NEW'
        };

        try {
            const sheet = doc.sheetsByIndex[0];
            
            // ALWAYS append a new row to preserve your Audit History
            await sheet.addRow(newData);

            // Update local memory to the newest data
            db.set(userId, newData); 
            
            console.log(`[${newData.EntryType}] Saved registration for ${newData.Username}`);
            await interaction.editReply({ content: '✅ Your registration has been successfully saved to the tournament database!' });
            
        } catch (err) {
            console.error("Google Sheets Save Error:", err);
            await interaction.editReply({ content: '❌ Something went wrong saving to the database. Please ping an admin.' });
        }
    }
});

// ==========================================
// 6. MODAL GENERATOR FUNCTION
// ==========================================
function showRegistrationModal(interaction, existingData = null) {
    const modal = new ModalBuilder().setCustomId('signup_modal').setTitle('Tournament Registration');
    
    const fields = [
        { 
            id: 'steam', label: 'Steam Profile Link', val: existingData?.Steam || '',
            placeholder: 'e.g., https://steamcommunity.com/id/username' 
        },
        { 
            id: 'region', label: 'Region / Country', val: existingData?.Region || '',
            placeholder: 'e.g., UK, Germany, NA East' 
        },
        { 
            id: 'skill', label: 'Skill Level (Optional)', val: existingData?.Skill || '',
            placeholder: 'e.g., Global, FACEIT Lvl, Premier, or avg Comp map ranks. (Helps balance)' 
        },
        { 
            id: 'hours', label: 'Total CS Hours', val: existingData?.Hours || '',
            placeholder: 'e.g., 2500' 
        },
        { 
            id: 'role', label: 'Role (AWP/Rifle/IGL/Sup/Other)', val: existingData?.Role || '',
            placeholder: 'e.g., AWPer, Rifler, IGL, Support, No Preference, or Other' 
        }
    ];

    const rows = fields.map(f => new ActionRowBuilder().addComponents(
        new TextInputBuilder()
            .setCustomId(f.id)
            .setLabel(f.label)
            .setValue(f.val)
            .setPlaceholder(f.placeholder)
            .setStyle(f.id === 'skill' ? TextInputStyle.Paragraph : TextInputStyle.Short)
            .setRequired(f.id !== 'skill')
    ));

    modal.addComponents(...rows);
    interaction.showModal(modal);
}

client.login(process.env.DISCORD_TOKEN);