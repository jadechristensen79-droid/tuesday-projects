#!/usr/bin/env bash
# Builds release/tuesday-projects-deploy.zip for a Cloudflare dashboard (no-CLI) deployment.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf build release && mkdir -p build/pages release
npm run build --silent
cp -r dist/. build/pages/
npx esbuild deploy/pages-worker.ts --bundle --format=esm --platform=neutral --target=es2022 --minify --legal-comments=none --outfile=build/pages/_worker.js --log-level=warning
npx esbuild workers/scheduler/index.ts --bundle --format=esm --platform=neutral --target=es2022 --external:cloudflare:email --outfile=build/scheduler-worker.js --log-level=warning
{ echo "-- Tuesday Projects database setup. Run once in the D1 console on an empty database."; for f in migrations/*.sql; do echo; echo "-- $f"; cat "$f"; done; } > build/database-setup.sql
cp deploy/DEPLOY.md build/DEPLOY.md
(cd build/pages && zip -qr ../tuesday-projects-pages.zip .)
(cd build && zip -q ../release/tuesday-projects-deploy.zip DEPLOY.md tuesday-projects-pages.zip scheduler-worker.js database-setup.sql)
echo "Built release/tuesday-projects-deploy.zip"
