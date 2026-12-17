# Connect a Codex VM

The game works with uploads while the VM is off. The runner connects out over HTTPS. No incoming VM port, SSH key on Cloudflare or OpenAI API key is needed.

## Provision

1. Create a dedicated, unprivileged Linux user on an isolated VM with Node 24.2+ and a current Codex CLI. Use a clean home directory without project instructions, other credentials or connected tools. Keep the VM clock synchronized.
2. Log in as that user. Run `codex login --device-auth` and follow the ChatGPT sign-in flow. Run `codex login status` and verify ChatGPT authentication. Check that your account offers `gpt-6.3-astra` and image generation. Check the applicable plan terms before accepting other people’s prompts. Subscription limits and availability depend on your account. There is no API fallback.
3. Generate two different random values using `openssl rand -hex 32` twice. Add **RUNNER_SECRET** and **HOST_KEY** as encrypted secrets under the promptionary Worker’s Settings → Variables and Secrets. Deploy the settings. Only trusted hosts need HOST_KEY. Never give RUNNER_SECRET to players or include either value in an invite.
4. Clone the repo on the VM and run `npm ci --omit=dev`. Save the following settings outside the checkout in a file readable only by the runner user, for example `~/.config/promptionary.env` with mode 600.

```sh
GAME_URL=https://promptionary.hooong-yang.workers.dev
RUNNER_SECRET=replace_with_the_same_runner_secret
CODEX_MODEL=gpt-6.3-astra
CODEX_EFFORT=medium
CONCURRENCY=4
```

5. From the checkout, run `node --env-file="$HOME/.config/promptionary.env" runner.js`. A successful heartbeat prints “Runner online”. For unattended use, run the same command under a service manager with the same user, HOME, PATH and working directory. Use process-group cleanup on stop.
6. Refresh the game, choose **Host game**, check **Generate automatically with Codex** and enter HOST_KEY. Test with three players before streaming. Verify that a prompt returns a real image and that remaining subscription usage matches your expectations.

## Execution contract

The runner checks in every 10 seconds and polls for work when it has capacity. The game hides automatic hosting after 20 seconds without contact. An active host can start more games, so share the key sparingly. A lost runner does not silently switch providers. In-flight entries expire, and a round with fewer than two pictures can be retried once the runner returns.

Each submission gets one atomic claim, no retries and a server deadline 120 seconds after submission. A slow queue reduces generation time. The runner reserves two seconds for conversion and upload, kills the CLI process group at cutoff, and skips expired jobs. The server rejects late results. Lower concurrency reduces simultaneous subscription use but may cause later jobs to time out. Set CONCURRENCY between 1 and 8.

Each job invokes `codex exec --json` in an empty temporary directory with ChatGPT login enforced, shell tool disabled, read-only sandbox, web search disabled and no user config. Prompt text goes through stdin. Only HOME, CODEX_HOME, PATH and LANG are passed to the CLI. The runner uses the thread ID from the event stream to read that session’s PNG from `$CODEX_HOME/generated_images/<thread-id>/` (default home is `~/.codex`). It converts the result to a bounded JPEG, posts it to the game and cleans up the session image directory. Use a dedicated account directory for the runner. If Codex changes its event or artifact format, verify the CLI version and update the adapter in runner.js.

The VM receives player-authored input. Restrict access to trusted rooms, keep Codex updated and monitor usage. The host key gates creation of automatic rooms. It does not moderate submissions or set a spending cap. Stop the runner to stop taking work. Rotate both secrets if leaked.
