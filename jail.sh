#!/bin/sh
# Runs a command (the runner) in a bubblewrap jail on homen: no root needed. Inside, only the OS (read-only), this checkout
# (read-only), Node, the Codex CLI and the runner's own state dir (STATE: its HOME and CODEX_HOME) exist. /home, /work and the
# user's other credentials are not there. The environment is cleared; ENV_FILE (read-only) holds the runner's settings. Network is
# shared (Codex and the game need it), so LAN hosts stay reachable; Codex itself runs with no shell or web tool.
set -eu
: "${STATE:?set STATE to the runner state dir}" "${ENV_FILE:?set ENV_FILE to the runner settings}"
app=$(cd "$(dirname "$0")" && pwd)
node=$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")
codex=$(dirname "$(dirname "$(dirname "$(readlink -f "$(command -v codex)")")")") # .../node_modules/@openai
mkdir -p "$STATE/.codex" "$STATE/bin"
ln -sf "$codex/codex/bin/codex.js" "$STATE/bin/codex"
exec bwrap \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/sbin /sbin \
  --ro-bind /etc /etc --ro-bind /run/systemd/resolve /run/systemd/resolve \
  --proc /proc --dev /dev --tmpfs /tmp --tmpfs /home --tmpfs /work \
  --ro-bind "$node" "$node" --ro-bind "$codex" "$codex" --ro-bind "$app" "$app" --bind "$STATE" "$STATE" \
  --ro-bind "$ENV_FILE" "$ENV_FILE" \
  --chdir "$app" --unshare-all --share-net --die-with-parent --new-session --clearenv \
  --setenv LANG C.UTF-8 --setenv HOME "$STATE" --setenv CODEX_HOME "$STATE/.codex" --setenv PATH "$STATE/bin:$node/bin:/usr/bin" \
  "$@"
