#!/bin/bash
# Puts the app online, or updates it. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")"
command -v npm >/dev/null || { echo "Install Node.js first, from https://nodejs.org, then run this again."; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Your Node.js is too old. Install the current one from https://nodejs.org, then run this again."; exit 1; }
npm ci --silent
npx wrangler whoami 2>&1 | grep -qi "logged in" || npx wrangler login
npx wrangler deploy
have=$(npx wrangler secret list)
if ! grep -q '"ANTHROPIC_API_KEY"' <<<"$have"; then
  echo; echo "Paste your Claude API key, then press Return. It goes straight to Cloudflare and isn't saved here."
  npx wrangler secret put ANTHROPIC_API_KEY
fi
if ! grep -q '"ADMIN_KEY"' <<<"$have"; then
  pass=$(openssl rand -hex 12)
  printf '%s' "$pass" | npx wrangler secret put ADMIN_KEY
  echo; echo "Your admin password for the invites page. Save it now, it won't be shown again:"; echo "  $pass"
fi
echo; echo "Done. Your app's address is the workers.dev link above. Add /admin.html to it to invite people."
