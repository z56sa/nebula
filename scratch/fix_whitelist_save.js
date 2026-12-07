const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, '..', 'src', 'dashboard', 'server.js');
let content = fs.readFileSync(filePath, 'utf8');

// 1. Add saveWhitelistExplicit in the script block of whitelist section
const oldScript = "async function addWhitelistUser(type) {";
const newScript = `window.saveWhitelistExplicit = function() {
                        var btn = document.getElementById('topSaveBtn');
                        var originalHtml = btn ? btn.innerHTML : '';
                        if (btn) { btn.innerHTML = '<span>⏳</span><span>جاري الحفظ...</span>'; btn.disabled = true; }
                        
                        var master = document.getElementById('masterToggle');
                        var gId = '\${guildId}' || window.location.pathname.split('/')[2];
                        if (master && gId) {
                            var modKey = master.getAttribute('data-modkey') || 'anti_nuke_enabled';
                            fetch('/api/guild/' + gId + '/settings', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ [modKey]: master.checked ? 1 : 0 })
                            }).then(function(r) { return r.json(); }).then(function(d) {
                                if (btn) {
                                    btn.disabled = false;
                                    btn.innerHTML = '<span>✓</span><span>تم الحفظ بنجاح</span>';
                                    btn.classList.add('bg-emerald-600');
                                    setTimeout(function() {
                                        btn.innerHTML = originalHtml;
                                        btn.classList.remove('bg-emerald-600');
                                    }, 2000);
                                }
                            }).catch(function() {
                                if (btn) {
                                    btn.disabled = false;
                                    btn.innerHTML = originalHtml;
                                }
                                alert('حدث خطأ أثناء الحفظ');
                            });
                        } else {
                            if (btn) {
                                btn.disabled = false;
                                btn.innerHTML = '<span>✓</span><span>تم الحفظ</span>';
                                setTimeout(function() { btn.innerHTML = originalHtml; }, 2000);
                            }
                        }
                    };

                    async function addWhitelistUser(type) {`;

if (content.includes(oldScript)) {
    content = content.replace(oldScript, newScript);
    console.log('Added saveWhitelistExplicit to whitelist script!');
} else {
    console.log('oldScript not found!');
}

// 2. Update topSaveBtn onclick to call saveWhitelistExplicit
const oldBtn = "if(window.saveCommandsExplicit){window.saveCommandsExplicit();}";
const newBtn = "if(window.saveWhitelistExplicit){window.saveWhitelistExplicit();}else if(window.saveCommandsExplicit){window.saveCommandsExplicit();}";

if (content.includes(oldBtn)) {
    content = content.replace(oldBtn, newBtn);
    console.log('Updated topSaveBtn onclick handler!');
} else {
    console.log('oldBtn not found!');
}

fs.writeFileSync(filePath, content, 'utf8');
console.log('Done!');
