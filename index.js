require('dotenv').config();
const { 
    Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, 
    ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder,
    ButtonBuilder, ButtonStyle
} = require('discord.js');
const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');

// ==========================================
// 1. GOOGLE SHEETS SETUP (PRODUCTION READY)
// ==========================================
const SHEET_ID = '1gti-9IL8q_Upf8sJnSOTR1thhd-LLcicrqEcs75u0q8'; 

// Reconstruct credentials from Environment Variables
const credentials = {
    type: process.env.type,
    project_id: process.env.project_id,
    private_key_id: process.env.private_key_id,
    private_key: process.env.private_key ? process.env.private_key.replace(/\\n/g, '\n') : '',
    client_email: process.env.client_email,
    client_id: process.env.client_id,
    auth_uri: process.env.auth_uri,
    token_uri: process.env.token_uri,
    auth_provider_x509_cert_url: process.env.auth_provider_x509_cert_url,
    client_x509_cert_url: process.env.client_x509_cert_url,
    universe_domain: process.env.universe_domain
};

const serviceAccountAuth = new JWT({
    email: credentials.client_email,
    key: credentials.private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const doc = new GoogleSpreadsheet(SHEET_ID, serviceAccountAuth);

// ==========================================
// 2. DISCORD BOT SETUP
// ==========================================
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const db = new Map(); 

const commands = [
    new SlashCommandBuilder().setName('signup').setDescription('Tournament registration'),
].map(command => command.toJSON());

// ==========================================
// 3. HELPER FUNCTIONS
// ==========================================
function validateSteamInput(input) {
    if (!input) return 'None';
    if (input.includes('steamcommunity.com') || input.includes('http')) return input; 
    return `⚠️ NO LINK: ${input}`;
}

function calculatePowerScore(input) {
    if (!input) return 10; 
    const str = input.toLowerCase().replace(/,/g, ''); 
    if (str.match(/faceit.*10|level 10|l10|2[0-9]{3}\s*elo|3[0-9]{3}\s*elo|challenger|global|ge|supreme|smfc|1[8-9][0-9]{2,3}|2[0-9]{4}/)) return 95;
    if (str.match(/faceit.*[7-9]|level [7-9]|l[7-9]|lem|le|eagle|dmg|1[3-7][0-9]{2,3}/)) return 75;
    if (str.match(/faceit.*[4-6]|level [4-6]|l[4-6]|mge|mg2|mg1|master guardian|nova|gn[1-4]|[7-9][0-9]{3}|1[0-2][0-9]{3}/)) return 50;
    if (str.match(/faceit.*[1-3]|level [1-3]|l[1-3]|silver|s[1-6]|sem|se|[1-6][0-9]{3}/)) return 25;
    return 40;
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
// 4. BOT STARTUP
// ==========================================
client.once('ready', async () => {
    console.log(`Bot Online: ${client.user.tag}`);
    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
    await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
    
    try {
        await doc.loadInfo(); 
        const sheet = doc.sheetsByIndex[0]; 
        const rows = await sheet.getRows();
        rows.forEach(row => {
            db.set(row.get('DiscordID'), {
                Username: row.get('Username'),
                Steam: row.get('Steam'),
                Region: row.get('Region'),
                Skill: row.get('Skill'),
                PowerScore: row.get('PowerScore'),
                Hours: row.get('Hours'),
                Role: row.get('Role')
            });
        });
        console.log(`Loaded ${db.size} players from Google Sheets.`);
    } catch (err) {
        console.error("Google Sheets Error:", err);
    }
});

// ==========================================
// 5. MODAL & COMMAND LOGIC
// ==========================================
client.on('interactionCreate', async interaction => {
    if (interaction.isChatInputCommand() && interaction.commandName === 'signup') {
        if (db.has(interaction.user.id)) {
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('edit_signup').setLabel('Edit Registration').setStyle(ButtonStyle.Primary)
            );
            return await interaction.reply({ content: 'Already registered!', components: [row], ephemeral: true });
        }
        showRegistrationModal(interaction);
    }

    if (interaction.isButton() && interaction.customId === 'edit_signup') {
        let existingData = db.get(interaction.user.id);
        if (existingData) {
            existingData.Steam = existingData.Steam.replace('⚠️ NO LINK: ', '');
            existingData.Role = existingData.Role.replace(/[🎯🧠🛡️🔫❓]/g, '').trim();
        }
        showRegistrationModal(interaction, existingData);
    }

    if (interaction.isModalSubmit() && interaction.customId === 'signup_modal') {
        await interaction.deferReply({ ephemeral: true }); 
        const userId = interaction.user.id;
        const isUpdate = db.has(userId);
        
        const newData = {
            DiscordID: userId,
            Username: interaction.user.username,
            Steam: validateSteamInput(interaction.fields.getTextInputValue('steam')), 
            Region: interaction.fields.getTextInputValue('region'),
            Skill: interaction.fields.getTextInputValue('skill'),
            PowerScore: calculatePowerScore(interaction.fields.getTextInputValue('skill')), 
            Hours: interaction.fields.getTextInputValue('hours'),
            Role: getRoleIcon(interaction.fields.getTextInputValue('role')), 
            Timestamp: new Date().toLocaleString(),
            EntryType: isUpdate ? 'UPDATED' : 'NEW'
        };

        try {
            const sheet = doc.sheetsByIndex[0];
            await sheet.addRow(newData);
            db.set(userId, newData); 
            await interaction.editReply({ content: '✅ Saved to database!' });
        } catch (err) {
            await interaction.editReply({ content: '❌ Database error.' });
        }
    }
});

function showRegistrationModal(interaction, existingData = null) {
    const modal = new ModalBuilder().setCustomId('signup_modal').setTitle('Tournament Registration');
    const fields = [
        { id: 'steam', label: 'Steam Link', val: existingData?.Steam || '', placeholder: 'https://steamcommunity.com/id/...' },
        { id: 'region', label: 'Region', val: existingData?.Region || '', placeholder: 'UK' },
        { id: 'skill', label: 'Skill Level', val: existingData?.Skill || '', placeholder: 'FACEIT Lvl/Rank' },
        { id: 'hours', label: 'CS Hours', val: existingData?.Hours || '', placeholder: '2500' },
        { id: 'role', label: 'Role', val: existingData?.Role || '', placeholder: 'AWP, Rifler, IGL, etc.' }
    ];

    const rows = fields.map(f => new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId(f.id).setLabel(f.label).setValue(f.val).setPlaceholder(f.placeholder).setStyle(f.id === 'skill' ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(f.id !== 'skill')
    ));

    modal.addComponents(...rows);
    interaction.showModal(modal);
}

client.login(process.env.DISCORD_TOKEN);