const { REST, Routes } = require('discord.js');
const E = require('./utils/emojis');
const fs = require('fs');
const path = require('path');
const { applyCommandLocalizations } = require('./utils/commandLocalizations');
require('dotenv').config();

const token = process.env.DASHBOARD_BOT_TOKEN || process.env.DISCORD_BOT_TOKEN || process.env.BOT_TOKEN || process.env.DISCORD_TOKEN || process.env.TOKEN;
let clientId = process.env.CLIENT_ID;

if (!token) {
    console.error(E.error + ' خطأ: لم يتم العثور على التوكن');
    process.exit(0);
}

if (!clientId) {
    try {
        clientId = Buffer.from(token.split('.')[0], 'base64').toString('ascii');
    } catch(e) {}
}

const commands = [];
const foldersPath = path.join(__dirname, 'commands');
const commandFolders = fs.readdirSync(foldersPath);

for (const folder of commandFolders) {
    const commandsPath = path.join(foldersPath, folder);
    if (fs.lstatSync(commandsPath).isDirectory()) {
        const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));
        for (const file of commandFiles) {
            const filePath = path.join(commandsPath, file);
            // ✅ حماية: ملف واحد خراب ما يكسر رفع كل الأوامر
            let command;
            try {
                command = require(filePath);
            } catch (e) {
                console.error(`${E.warn} تعذر تحميل ${folder}/${file}: ${e.message}`);
                continue;
            }
            if ('data' in command && 'execute' in command) {
                commands.push(applyCommandLocalizations(command.data.toJSON()));
            }
        }
    } else if (commandsPath.endsWith('.js')) {
        let command;
        try {
            command = require(commandsPath);
        } catch (e) {
            console.error(`${E.warn} تعذر تحميل ${commandFolders}/${path.basename(commandsPath)}: ${e.message}`);
            return;
        }
        if ('data' in command && 'execute' in command) {
            commands.push(applyCommandLocalizations(command.data.toJSON()));
        }
    }
}

const uniqueCommands = Array.from(
    new Map(commands.map(cmd => [cmd.name, cmd])).values()
).slice(0, 100);

const rest = new REST({ version: '10' }).setToken(token);

(async () => {
    try {
        console.log(`Started refreshing ${uniqueCommands.length} application (/) commands.`);

        const data = await rest.put(
            Routes.applicationCommands(clientId),
            { body: uniqueCommands },
        );

        console.log(`Successfully reloaded ${data.length} application (/) commands.`);

        // 📋 أوامر القائمة السياقية تُسجَّل لكل سيرفر (لا تستهلك حد الـ100 العام)
        try {
            const ctxCommands = [];
            const ctxPath = path.join(__dirname, 'contextmenu');
            for (const f of fs.readdirSync(ctxPath).filter(x => x.endsWith('.js'))) {
                try {
                    const c = require(path.join(ctxPath, f));
                    if (c && c.data && typeof c.data.toJSON === 'function') ctxCommands.push(applyCommandLocalizations(c.data.toJSON()));
                } catch (e) {}
            }
            if (ctxCommands.length) {
                const guilds = await rest.get(Routes.userGuilds()).catch(() => []);
                for (const g of guilds || []) {
                    await rest.put(Routes.applicationGuildCommands(clientId, g.id), { body: ctxCommands }).catch(() => {});
                }
                console.log(`Registered ${ctxCommands.length} context commands in ${(guilds || []).length} guild(s).`);
            }
        } catch (e) {
            console.error(E.error + ' فشل تسجيل أوامر القائمة السياقية للسيرفرات:', e.message);
        }
    } catch (error) {
        console.error(E.error + ' حدث خطأ أثناء رفع الأوامر:', error);
    } finally {
        process.exit(0);
    }
})();