const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');
require('dotenv').config();

let doc = null;
let masterSheet = null;
let isReady = false;

const SHOPS_CACHE_TTL_MS = 60 * 1000;
let shopsCache = null; // { shops: string[], expiresAt: number }

function formatSheetDate(dateStr) {
    if (!dateStr) return '';
    
    // 1. If it matches DD/MM/YYYY strictly (2 digits for day, 2 digits for month, 4 digits for year), return as is
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(dateStr)) {
        return dateStr;
    }
    
    // 2. If it matches YYYY-MM-DD or YYYY/MM/DD
    const isoMatch = dateStr.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
        return `${String(isoMatch[3]).padStart(2, '0')}/${String(isoMatch[2]).padStart(2, '0')}/${isoMatch[1]}`;
    }
    
    // 3. Fallback: Parse using JS Date
    const parsed = Date.parse(dateStr);
    if (!isNaN(parsed)) {
        const d = new Date(parsed);
        return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    }
    
    return dateStr;
}

async function init() {
    if (isReady) return;

    try {
        const credentials = require('../../google-credentials.json');
        const serviceAccountAuth = new JWT({
            email: credentials.client_email,
            key: credentials.private_key,
            scopes: ['https://www.googleapis.com/auth/spreadsheets'],
        });

        doc = new GoogleSpreadsheet(process.env.GOOGLE_SHEET_ID, serviceAccountAuth);
        await doc.loadInfo();
        
        masterSheet = doc.sheetsByTitle['Master Data'];
        if (!masterSheet) {
            masterSheet = await doc.addSheet({ headerValues: ['ID', 'Timestamp', 'Topup_Date', 'User_ID', 'Username', 'Game_Name', 'Total_Amount', 'Items_Detail', 'Remark', 'Shop_Name'], title: 'Master Data' });
        }

        // addRow silently drops keys that have no matching header, so fail loudly instead
        await masterSheet.loadHeaderRow();
        if (!masterSheet.headerValues.includes('Shop_Name')) {
            const schemaError = new Error('Master Data sheet is missing the Shop_Name column. Run the shop migration first.');
            schemaError.isSchemaError = true;
            throw schemaError;
        }
        
        isReady = true;
        console.log(`Connected to Google Sheet: ${doc.title}`);
    } catch (error) {
        console.error('Error connecting to Google Sheets:', error);
        if (error.isSchemaError) throw error;
    }
}

async function getShops() {
    if (shopsCache && Date.now() < shopsCache.expiresAt) return [...shopsCache.shops];

    await init();
    if (!isReady || !doc) throw new Error("Google Sheets not ready.");

    let shopsSheet = doc.sheetsByTitle['Shops'];
    if (!shopsSheet) {
        // The tab may have been added after the bot connected, so refresh the sheet list once
        await doc.loadInfo();
        shopsSheet = doc.sheetsByTitle['Shops'];
    }
    if (!shopsSheet) throw new Error('Shops sheet not found. Run the shop migration first.');

    await shopsSheet.loadHeaderRow();
    if (!shopsSheet.headerValues.includes('Shop_Name')) {
        throw new Error('Shops sheet is missing the Shop_Name column.');
    }

    const rows = await shopsSheet.getRows();
    const shops = [];
    const seen = new Set();
    for (const row of rows) {
        const name = (row.get('Shop_Name') || '').trim();
        if (name && !seen.has(name)) {
            seen.add(name);
            shops.push(name);
        }
    }

    shopsCache = { shops, expiresAt: Date.now() + SHOPS_CACHE_TTL_MS };
    return [...shops];
}

async function getUserGames(userId) {
    await init();
    if (!isReady || !masterSheet) return [];
    
    // Fetch all rows to extract unique games. 
    // In production with huge datasets, caching should be used.
    const rows = await masterSheet.getRows();
    const games = new Set();
    
    for (const row of rows) {
        if (row.get('User_ID') === userId && row.get('Game_Name')) {
            games.add(row.get('Game_Name'));
        }
    }
    
    return Array.from(games);
}

async function addRecord(record) {
    await init();
    if (!isReady || !masterSheet) throw new Error("Google Sheets not ready.");
    await masterSheet.addRow(record);
}

async function getSummary(userId, gameFilter = null) {
    await init();
    if (!isReady || !masterSheet) throw new Error("Google Sheets not ready.");
    
    const rows = await masterSheet.getRows();
    let total = 0;
    const items = [];

    for (const row of rows) {
        if (row.get('User_ID') === userId) {
            const rowGame = row.get('Game_Name');
            if (gameFilter && rowGame !== gameFilter) continue;
            
            total += parseFloat(row.get('Total_Amount') || 0);
            items.push({
                date: formatSheetDate(row.get('Topup_Date')),
                game: rowGame,
                amount: row.get('Total_Amount'),
                detail: row.get('Items_Detail'),
                shop: row.get('Shop_Name') || ''
            });
        }
    }

    return { total, items };
}

async function getLatestRecord(userId) {
    await init();
    if (!isReady || !masterSheet) throw new Error("Google Sheets not ready.");

    const rows = await masterSheet.getRows();
    let latestRow = null;

    // Walk through all rows, keeping the last one belonging to this user
    for (const row of rows) {
        if (row.get('User_ID') === userId) {
            latestRow = row;
        }
    }

    if (!latestRow) return null;

    return {
        id: latestRow.get('ID'),
        date: formatSheetDate(latestRow.get('Topup_Date')),
        game: latestRow.get('Game_Name'),
        amount: latestRow.get('Total_Amount'),
        detail: latestRow.get('Items_Detail'),
        remark: latestRow.get('Remark'),
        shop: latestRow.get('Shop_Name') || '',
    };
}

async function getRecentRecords(userId, limit = 10) {
    await init();
    if (!isReady || !masterSheet) throw new Error("Google Sheets not ready.");

    const rows = await masterSheet.getRows();
    const userRows = [];

    for (const row of rows) {
        if (row.get('User_ID') === userId) {
            userRows.push({
                id: row.get('ID'),
                date: formatSheetDate(row.get('Topup_Date')),
                game: row.get('Game_Name'),
                amount: row.get('Total_Amount'),
                detail: row.get('Items_Detail'),
                remark: row.get('Remark'),
                shop: row.get('Shop_Name') || '',
            });
        }
    }

    // Return the most recent N records (last entries in the sheet)
    return userRows.slice(-limit).reverse();
}

async function deleteRecord(recordId) {
    await init();
    if (!isReady || !masterSheet) throw new Error("Google Sheets not ready.");

    const rows = await masterSheet.getRows();
    for (const row of rows) {
        if (row.get('ID') === recordId) {
            await row.delete();
            return true;
        }
    }
    return false;
}

module.exports = { init, getShops, getUserGames, addRecord, getSummary, getLatestRecord, getRecentRecords, deleteRecord };
