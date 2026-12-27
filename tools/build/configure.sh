set -eu

# The type checker needs one project per app. Expo looks for its entry beside that app's package.json.
for manifest in apps/*/package.json; do
  app=${manifest%/*}
  cp tools/create/app/template/tsconfig.json "$app/tsconfig.json"
  if [[ -d "$app/src/iphone" ]]; then
    cp tools/build/app.config.template "$app/app.config.ts"
  else
    rm -f "$app/app.config.ts"
  fi
done
