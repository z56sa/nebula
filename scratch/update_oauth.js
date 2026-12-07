const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, '..', 'src', 'dashboard', 'server.js');
const lines = fs.readFileSync(filePath, 'utf8').split('\n');

let startIdx = -1;
let endIdx = -1;

for (let i = 0; i < 300; i++) {
    if (lines[i].includes('const getOAuthConfig = (req) => {')) {
        startIdx = i;
    }
    if (startIdx !== -1 && lines[i].includes('return { clientId, clientSecret, redirectUri };')) {
        endIdx = i + 1;
        if (lines[endIdx].includes('};')) {
            endIdx++;
        }
        break;
    }
}

console.log('Replacing from line', startIdx, 'to', endIdx);

const replacement = [
    '    const getOAuthConfig = (req) => {',
    '        const clientId = process.env.CLIENT_ID || process.env.DISCORD_CLIENT_ID || client?.user?.id || config.clientId;',
    '        const clientSecret = process.env.CLIENT_SECRET || process.env.DISCORD_CLIENT_SECRET || config.clientSecret || \'\';',
    '        if (!clientSecret) {',
    '            console.warn(\'[SECURITY] ⚠️ CLIENT_SECRET غير مضبوط\');',
    '        }',
    '        const forwardedProto = req ? (req.headers[\'x-forwarded-proto\'] || req.protocol || \'https\') : \'https\';',
    '        const host = req ? (req.headers[\'x-forwarded-host\'] || req.get(\'host\')) : null;',
    '        const hostUrl = host ? `${forwardedProto}://${host}` : null;',
    '        let baseUrl = hostUrl || process.env.DASHBOARD_URL || config.dashboardUrl || \'https://nebula-mqwb.onrender.com\';',
    '        baseUrl = baseUrl.replace(/\\/+$/, \'\');',
    '        const redirectUri = `${baseUrl}/auth/discord/callback`;',
    '        return { clientId, clientSecret, redirectUri };',
    '    };'
];

lines.splice(startIdx, endIdx - startIdx, ...replacement);
fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
console.log('Update complete!');
