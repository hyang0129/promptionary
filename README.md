# Promptionary

[Join as a guest](https://promptionary.hooong-yang.workers.dev/play) · [Host a game](https://promptionary.hooong-yang.workers.dev) · 3–8 players · 3 rounds of 3 questions, last round double · 2 decks of 100 text cards and 100 illustrated setups

Everyone sees the same question, like **What’s just outside the frame of this luxury rental listing?** You write an image prompt. The room votes on the anonymous pictures, then finds out who wrote what.

## Play

1. Sign in and pick **Host game**. To play here, enter a nickname and create a room. For a TV, see below. Guests can scan the guest QR, open the invite link or enter the five-letter room code at [the guest page](https://promptionary.hooong-yang.workers.dev/play). All three work without Google sign-in. Keep the host tab open.
2. Tap **Start game** to show the rules, then **Start round 1** when everyone’s ready. A game has 3 rounds of 3 questions. Everyone gets the same 9 questions from a shuffled deck. Questions don’t repeat until the deck runs out.
3. Answer them one by one at your own pace. With [the host’s Codex](#one-cloud-task-for-the-room) or the shared runner you get 60 seconds per prompt. What you've typed sends itself at 0. In an upload room you have three minutes per question to write and draw. [Connect your own Codex](#use-your-own-codex) or upload a picture from your favorite image generator.
4. When everyone has finished the round’s third question, voting goes question by question. Pick another player’s image within 45 seconds. Tap a picture to enlarge it. Each vote earns 100 points, or 200 in round 3. The last person still writing or voting gets a reminder on their phone. The shared runner gets up to 90 seconds for late pictures. A question with fewer than two pictures is skipped.
5. Names and prompts appear for 12 seconds once everyone votes or time runs out. The host can advance early from their phone or the signed-in TV. After a round’s third reveal the next round’s writing starts. Highest total after 3 rounds wins. Tied players share the win. The host can start a rematch with the same group.

## One Cloud task for the room

The host can run the whole game from a single Codex Cloud task, even when the shared runner is offline. Guests only need a browser and the invite link or room code.

1. Choose **Host game** → **Who draws the pictures?** → **My Codex Cloud · whole room**. Create a room. For a TV game, scan the host QR and do the next step on your signed-in phone.
2. Tap **Copy instructions** → **Open Codex**. Paste and send once in a fresh Cloud task with built-in image generation, Node 24.14+, curl, npm and outbound HTTPS access to the game. The private, single-use code expires in five minutes. Share only the game invite with guests.
3. Return to the game tab. Wait for **Room Codex connected**, invite friends and start with 3–8 players. Keep the task running. Everyone writes nine prompts and votes in the browser.
4. The task gets one shuffled batch per question once everyone has answered it or timed out. Players can keep writing while it draws. It gets the question, illustration if applicable, and anonymous answers. The game matches each returned picture to its author. Pictures can take several minutes, especially if the task draws them one at a time.
5. At voting time, the game allows three minutes per outstanding picture for that question. The host can **Skip unfinished pictures**. If the task stops, copy new instructions into a new task to resume unfinished work. **Disconnect task** revokes the old connection. A rematch needs fresh pairing on the rules screen.

**Experimental.** One full game can use up to 72 pictures from the host’s allowance. Replacing a task can repeat work still in progress. Only invite people you trust. The host’s Cloud task may show and retain guest prompts and images before and after voting. Use a clean environment without unrelated files or secrets. Cloud approvals, connection issues or usage limits can interrupt generation.

## Use your own Codex

One Cloud task draws your nine answers. You write prompts and vote in the game. Players who prefer to upload their own pictures can play in the same room. This works with the shared runner offline.

1. In **Host game**, choose **Each player · Codex or upload**. Join on your phone as usual.
2. Tap **Copy instructions**, then **Open Codex**. Paste into a new [Cloud task](https://learn.chatgpt.com/docs/cloud) and send. If asked, choose the default environment. The instructions contain a private, single-use code valid for five minutes. If it expires, tap **Copy new instructions** and use the new text.
3. Return to the same game tab. Wait for **Your Codex is connected** before starting the first question. Each player connects separately, including the host. A shared display cannot pair.
4. Write your prompt and tap **Draw & submit** early enough for generation to finish. For an illustrated question, the helper supplies the picture automatically. The next question appears when the result arrives. **Upload myself** disconnects the task and keeps your prompt. If the task stops, reconnect or upload manually before time runs out.
5. Pair again on the rules screen for a rematch. The previous task loses access at the end of your writing phase.

This is experimental. Use a Cloud environment with [built-in image generation](https://learn.chatgpt.com/docs/image-generation), Node 24.14 or newer, curl, npm access and HTTPS access to the game host. Generation uses your account's allowance. If Codex needs approval or pauses, check the Cloud task. No API key, shared runner credentials or MCP installation is required.

The copied task asks Codex to fetch [generator.mjs](generator.mjs) from the game's guest route, verify its SHA-256 and install Sharp in a fresh directory. The helper exchanges the code for a private, seat-specific credential stored in `.promptionary-session`. It polls for your submitted answer, then Codex draws and uses the helper to return a bounded JPEG. Your card, answer and generated image may remain in your own Cloud task after game cleanup. Use a fresh task without unrelated files or secrets.

## Text decks

In **Host game**, choose **Text** or **Mixed**, then pick a **Text deck**. Everyone in the room uses the same deck, including on rematches.

- **Original** is the default. Play the original 100 open questions and visual challenges.
- **Party Blanks** has 100 new, family-friendly fill-ins inspired by Cards Against Humanity topics. Each one leaves the visual punchline to you. For example, “I’m brushing my teeth. My reflection is busy ___.” See the [selection notes and source index](PARTY.md).

**Mixed** puts one illustration and two cards from the chosen deck in each round. **Picture Party** only uses illustrations, so the text deck selector is hidden.

## Player layouts

Choose a layout under **Host game** before creating the room. It applies to everyone’s voting and reveal screens, including rematches. The shared TV keeps its full gallery and matching picture numbers.

- **Classic** (default) lets players scroll through pictures and vote underneath each one.
- **Gallery** shows a grid. Tap a picture, use the arrows to compare, then press **Vote for #** to lock your vote. The reveal opens on a top-scoring picture. Tap names to read each prompt, or open **Standings** to see totals.

## Play on a TV

On a computer connected to the TV, choose **Host game** and check **Use this screen as display only**. Scan the first QR with your phone, tap **Sign in as host** and use the same Google account that created the room. Pick a nickname. The TV switches to a guest QR. Select **Show room code** on the TV or **Room code** on a phone to reveal the five letters. All eight seats are available for players. Both QR codes open the public guest page. Guests can join without signing in once the host has connected.

Already hosting on your phone? Use **Copy TV link** in the lobby and open it in a TV browser or cast just that tab. Anyone with this link can watch and see the lobby invite. **Mirroring your entire phone shows your private prompts and votes.** If you only have one screen, stop mirroring before you play.

Choose **Manage room** on the TV. If you opened a copied TV link, use **Host sign-in** first. The room creator can also manage the lobby on their phone.

- **Reconnect host phone** shows a QR. Scan it, tap **Sign in as host**, then **Reconnect this phone**. The same account can take back its seat at any point, even in a full room. This closes the old phone session and keeps the nickname, score, submissions and votes. The timers keep running.
- **Remove** asks for confirmation before disconnecting a player. Anyone removed in the lobby can rejoin using the same nickname. During play their pictures are removed and they cannot rejoin the active game. Removing a player when only three remain ends the game and reopens the lobby.

The TV follows the earliest question anyone is still answering and shows the time left for the last player on that question. Follow your own phone’s timer. Picture numbers match on every device.

After the final scores, use **Game recap** on the TV to jump to a round. Select any picture to enlarge it. Each picture shows its creator and vote count, including zero votes for a lone picture in a skipped round. Starting a rematch clears the recap.

## Feature requests

Choose **Request a feature** on the join page or on a player’s phone. Guests can send a private idea without signing in. Only the message and time are saved in the inbox. The game limits submissions to five attempts per IP address per ten minutes.

If a question is confusing, tap **Bad prompt** while writing, voting or viewing the reveal. The private inbox gets the question and its source once per player per round. Your answer, nickname and room code stay out of the report.

The owner signs in on the home page and selects **Feature inbox** to read, archive or restore ideas. Set the Worker secret `ADMIN_EMAIL` to the owner's Google sign-in email. Without it, inbox access stays closed. Hosting a game doesn't grant access. Feedback lives in a separate Durable Object and survives game deployments.

## Access

The home page (`/`) and hosting use Google sign-in through Cloudflare Access. The Promptionary hosts policy grants access just to this game. The Owner only and Players lists are shared with How Many Waifus. The Worker verifies the Access token on signed-in API calls (`who()` in worker.js) and limits room creation per account. An Access service token ("promptionary automated checks", credentials in `~/.config/promptionary/access.env` on homen) counts as signed in, so scripts can host. `live-check.mjs` plays one automatic round on the live site with it. Only the shared runner option needs the [Codex runner on homen](RUNNER.md).

Share `/play` with guests. Access allows `/play` and `/api/guest/*` without sign-in. Guests enter a nickname and room code. The QR and copied invite prefill the code and include a key that the Worker checks against the room. Guest joins share a limit of 20 attempts per IP per minute across all rooms, including failed attempts. After joining, players use their own seat token. Guests cannot create a room, claim the host seat, pair a task for the room, start play or access the runner API.

Only invite people you trust. The gallery shows submissions directly to everyone in the room. There is no pre-screening for streams. Anyone who knows the five-letter code can join an open lobby. Keep room codes, QR codes and invite links off public streams. Reload the same tab to reconnect. Closing it can lose your seat. Rooms expire three hours after creation. Images are removed when the next game starts or during expiry cleanup. In automatic rooms the question and prompt go to the configured VM and Codex.

## Development

Use Node.js 24.2+ and npm.

```sh
npm ci
npm test
npm run dev
```

Open http://127.0.0.1:3000 to host as `dev@local` (DEV_EMAIL in dev.js). Open http://127.0.0.1:3000/play in two other tabs to join as guests. Changes require restarting the local emulator. Tests use Miniflare with SQLite Durable Objects and a simulated Codex executable. No AI credentials or live generations are involved.

- `public/` contains the HTML, CSS, illustrations and browser code. Fonts are embedded at build time with their OFL licenses.
- `cards.js` contains both text decks. The server chooses every question.
- `worker.js` serves the game and routes requests to a SQLite Durable Object. A single coordinator handles room state, short-lived JPEGs and the VM queue for this small deployment. Clients poll every 2.4 seconds. For larger traffic, split rooms across objects and move images to object storage.
- `runner.js` is the outbound-only Linux worker. See [runner setup](RUNNER.md).
- [Round ideas](ROUNDS.md) covers future playtests.

## Deploy the web game

Run `npm run build` to produce a single module at `dist/worker.mjs`. The module includes all static assets. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in your shell with Worker edit access. Run `npm run deploy` to publish the Worker. Every upload declares the SQLite-backed `Party` class in `metadata.json`. Deploy between games because each deployment starts a fresh game object and ends any open rooms. Enable the workers.dev route or add a custom domain in Workers & Pages → promptionary → Settings → Domains & Routes. The browser uses same-origin API paths and builds invites from the current domain.

The deployment script preserves the Worker secrets RUNNER_SECRET, ACCESS_TEAM (`shiny-queen-3ffa.cloudflareaccess.com`) and ACCESS_AUD (the promptionary Access app's AUD tag). Without both ACCESS values the signed-in API refuses requests. A separate Access app on `/api/vm` bypasses sign-in for the runner, which RUNNER_SECRET guards. Never commit credentials, host keys or Codex auth files.

## Picture rounds

In **Host game**, choose **Mixed** or **Picture Party**. Expand **Choose packs and formats** to narrow the illustration pool. Choices apply to all seats and rematches. Choose any combination of **Famous People** (48), **Recent Events** (26) and **Memes** (26). Recent Events is a curated 2026 selection. The scenarios are fictional.

Tap the reference to enlarge it, read event background or save it. In upload mode attach the saved illustration to the copied prompt in your generator. In automatic mode the runner attaches the corresponding bundled JPEG. The output is a new fictional frame. Precise pixel preservation and a consistent likeness are not guaranteed.

### Card selection

Use recognizable references with a clear subject at phone size. Give the player enough context to play without identifying the person. Choose a format by the joke the player supplies.

- **What happens next?** Freeze an action or set one in motion in the question. Leave multiple possible visual consequences.
- **Zoom out** uses a tight frame. Ask for an unexpected setting or a second subject outside it.
- **Fill the blank** gives the player an open slot in a written setup next to a picture. The completed image shows their answer.
- **Replace it** identifies a visible prop or feature to swap while preserving the rest of the scene.

Use playful fictional setups. Avoid tragedy, accusations and invented news claims. Review topical cards for stale references when refreshing the deck. Give each new reference a fresh ID in [photos.json](photos.json) and put a square JPEG in photos/. The deck uses original AI illustrations. For Recent Events, link the event background separately. Keep the subject mid-action and the answer out of frame. Check the art alongside the question at phone size before publishing.

Update the runner checkout and restart its service before publishing a deck change. Test with `npm test` and `npm run build`.
