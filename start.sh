#!/bin/sh
set -e

# Run bot.py in background
python3 bot.py &

# Register slash commands on startup
node src/deploy-commands.js || true

# Run Node.js dashboard in foreground
exec node src/index.js
