# Connect a Codex VM

This guide covers **Shared Codex runner**. For a single game with a host’s own Cloud task, see [One Cloud task for the room](README.md#one-cloud-task-for-the-room). That option works with this VM off and keeps its jobs inside the room. The shared runner connects out over HTTPS. No incoming VM port, SSH key on Cloudflare or OpenAI API key is needed.

## Provision (homen)

The runner runs on homen as `hong`, inside `jail.sh` (bubblewrap, no root needed), under the systemd user unit `promptionary-runner.service`. Inside the jail only the OS (read-only), this checkout (read-only), Node, the Codex CLI and the state directory `/work/hong/promptionary-runner` exist. That directory is the runner's HOME and holds its own Codex login in `.codex`. `/home`, the rest of `/work`, other credentials, the SSH agent and the parent environment are not visible. The network is shared, because Codex and the game need it, so LAN hosts stay reachable.

1. Settings are in `~/.config/promptionary/runner.env` (mode 600, outside the checkout and the jail's writable state): GAME_URL, RUNNER_SECRET, CODEX_MODEL, CODEX_EFFORT and CONCURRENCY. The same RUNNER_SECRET is a Worker secret. Never put it in an invite.
2. Log the jail's Codex in once with ChatGPT. This login is separate from your own `~/.codex`. Then check that the account offers `gpt-6.3-astra` and image generation, and check the plan terms before accepting other people's prompts. Subscription limits apply. There is no API fallback.

   ```sh
   cd /work/hong/promptionary
   STATE=/work/hong/promptionary-runner ENV_FILE=$HOME/.config/promptionary/runner.env ./jail.sh codex login --device-auth
   ```

3. Start it: `systemctl --user start promptionary-runner`. The unit is enabled, so it starts with homen (linger is on). Check `journalctl --user -u promptionary-runner` for “Runner online”.
4. Refresh the game, choose **Host game**, and select **Shared Codex runner** (the default while the runner is online). Test with three players before streaming.

Stop taking work with `systemctl --user stop promptionary-runner`. Rotate RUNNER_SECRET in both runner.env and the Worker's secrets if it leaks.

## Execution contract

The runner checks in every 10 seconds and polls for work when it has capacity. The game hides automatic hosting after 20 seconds without contact. Any signed-in host can start automatic games, up to 15 rooms per account per 10 minutes. A lost runner does not silently switch providers. In-flight entries expire, and a round with fewer than two pictures can be retried once the runner returns.

Each submission gets one atomic claim and no retries. Claims go oldest first, so everyone's first answers are drawn first. The job expires 10 minutes after submission, or when its question's voting has waited 90 seconds for it. Each generation gets at most 120 seconds from its claim. A full room of 8 sends 24 prompts per round in at most 3 minutes, so run CONCURRENCY=8. The goal is for a round’s first pictures to be ready when players send their third prompt. With 60-second timers that leaves up to 120 seconds, the same as the generation cap, and less for quick players. Each result logs how long the job was queued and drawn. Check `journalctl --user -u promptionary-runner` or run `PACE=20 live-check.mjs`, which reports how late each round’s first pictures were. The runner reserves two seconds for conversion and upload, kills the CLI process group at cutoff, and skips expired jobs. The server rejects late results. Lower concurrency reduces simultaneous subscription use but may cause later jobs to time out. Set CONCURRENCY between 1 and 8.

Each job invokes `codex exec --json` in an empty temporary directory with ChatGPT login enforced, shell tool disabled, read-only sandbox, web search disabled and no user config. Prompt text goes through stdin. Only HOME, CODEX_HOME, PATH and LANG are passed to the CLI. The runner uses the thread ID from the event stream to read that session’s PNG from `$CODEX_HOME/generated_images/<thread-id>/` (default home is `~/.codex`). It converts the result to a bounded JPEG, posts it to the game and cleans up the session image directory. Use a dedicated account directory for the runner. If Codex changes its event or artifact format, verify the CLI version and update the adapter in runner.js.

The VM receives player-authored input. Anyone with a player seat, including guests who joined by QR or room code, can submit up to 240 characters per entry. Codex runs with no shell or web tool, inside the jail. Keep the code and invite private, keep Codex updated and monitor usage. Google sign-in gates creation of automatic rooms. It does not moderate submissions or set a spending cap. Stop the runner to stop taking work. Rotate both secrets if leaked.

Photo jobs carry a card ID. The runner resolves only IDs from the bundled photos.json and attaches the matching local JPEG with the CLI image flag. It never fetches a player-supplied image URL. Keep the runner checkout and Worker deck in sync. Text jobs have no image argument.
