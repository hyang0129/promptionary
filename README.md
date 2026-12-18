# Promptionary

[Play in your browser](https://promptionary.hooong-yang.workers.dev) · 3–8 players · 5 questions a game · 2 decks of 100 text cards and 100 illustrated setups

Everyone sees the same question, like **What’s just outside the frame of this luxury rental listing?** You write an image prompt. The room votes on the anonymous pictures, then finds out who wrote what.

## Play

1. Pick **Host game**. To play here, enter a nickname and create a room. For a TV, see below. Share the guest QR or invite link with friends. Signed-in players can also join by room code. Keep the host tab open.
2. Tap **Start game** to show the rules, then **Start question 1** when everyone’s ready. Everyone gets the same 5 questions from a shuffled deck. Questions don’t repeat until the deck runs out.
3. Answer them one by one at your own pace. In an automatic room you get 60 seconds per prompt, one shot. What you've typed sends itself at 0, and each prompt starts generating the moment it's sent. In an upload room, copy each prompt to your favorite image generator and upload the result within three minutes.
4. When everyone has finished question 5, voting goes question by question. Pick another player’s image within 45 seconds. Tap a picture to enlarge it. Each vote earns 100 points. Names and prompts appear once everyone votes or time runs out, and the host moves on. Voting on a question waits up to 90 seconds for late pictures. A question with fewer than two pictures is skipped.
5. Highest total after 5 questions wins. Tied players share the win. The host can start a rematch with the same group.

## Text decks

In **Host game**, choose **Text** or **Mixed**, then pick a **Text deck**. Everyone in the room uses the same deck, including on rematches.

- **Original** is the default. Play the original 100 open questions and visual challenges.
- **Party Blanks** has 100 new, family-friendly fill-ins inspired by Cards Against Humanity topics. Each one leaves the visual punchline to you. For example, “I’m brushing my teeth. My reflection is busy ___.” See the [selection notes and source index](PARTY.md).

**Mixed** draws three cards from the chosen deck and two illustrations. **Picture Party** only uses illustrations, so the text deck selector is hidden.

## Player layouts

Choose a layout under **Host game** before creating the room. It applies to everyone’s voting and reveal screens, including rematches. The shared TV keeps its full gallery and matching picture numbers.

- **Classic** (default) lets players scroll through pictures and vote underneath each one.
- **Gallery** shows a grid. Tap a picture, use the arrows to compare, then press **Vote for #** to lock your vote. The reveal opens on a top-scoring picture. Tap names to read each prompt, or open **Standings** to see totals.

## Play on a TV

On a computer connected to the TV, choose **Host game** and check **Use this screen as display only**. Scan the first QR with your phone and sign in with the same Google account that created the room. Pick a nickname. The TV switches to a guest QR and you control the game from your phone. All eight seats are available for players.

Already hosting on your phone? Use **Copy TV link** in the lobby and open it in a TV browser or cast just that tab. Anyone with this link can watch and see the lobby invite. **Mirroring your entire phone shows your private prompts and votes.** If you only have one screen, stop mirroring before you play.

The TV follows the earliest question anyone is still answering and shows the time left for the last player on that question. Follow your own phone’s timer. Picture numbers match on every device.

## Access

Players sign in with Google through Cloudflare Access. Entry uses the same Owner only and Players lists as How Many Waifus, so a player approved there can play here too (approve with How Many Waifus' ⚙️ Admin → Players, or in Zero Trust → Access → Policies). The Worker checks the Access token on every API call (`who()` in worker.js) and limits room creation per account. Guests don't need an account: the lobby shows a QR code (and Copy invite link) for `/play?room=CODE&k=KEY`, where KEY is the room's random invite key. Access lets `/play` and `/api/guest/*` through without sign-in. The Worker lets a guest join only the room that key belongs to, and only use the seat it gets back. Guests can't host or reach the runner. An Access service token ("promptionary automated checks", credentials in `~/.config/promptionary/access.env` on homen) counts as signed in, so scripts can host. `live-check.mjs` plays one automatic round on the live site with it. Uploads work right away. Automatic generation also needs the [Codex runner on homen](RUNNER.md).

Only invite people you trust. The gallery shows submissions directly to everyone in the room. There is no pre-screening for streams. Anyone with the QR code or invite link can join until play starts. Don't show the QR code on a public stream. Reload the same tab to reconnect. Closing it can lose your seat. Rooms expire three hours after creation. Images are removed when the next round starts or during expiry cleanup. In automatic rooms the question and prompt go to the configured VM and Codex.

## Development

Use Node.js 24.2+ and npm.

```sh
npm ci
npm test
npm run dev
```

Open http://127.0.0.1:3000 in three separate tabs. Locally every tab is signed in as `dev@local` (DEV_EMAIL in dev.js). Changes require restarting the local emulator. Tests use Miniflare with SQLite Durable Objects and a simulated Codex executable. No AI credentials or live generations are involved.

- `public/` contains the HTML, CSS, illustrations and browser code. Fonts are embedded at build time with their OFL licenses.
- `cards.js` contains both text decks. The server chooses every question.
- `worker.js` serves the game and routes requests to a SQLite Durable Object. A single coordinator handles room state, short-lived JPEGs and the VM queue for this small deployment. Clients poll every 2.4 seconds. For larger traffic, split rooms across objects and move images to object storage.
- `runner.js` is the outbound-only Linux worker. See [runner setup](RUNNER.md).
- [Round ideas](ROUNDS.md) covers future playtests.

## Deploy the web game

Run `npm run build` to produce a single module at `dist/worker.mjs`. The module includes all static assets. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in your shell with Worker edit access. Run `npm run deploy` to update the existing Worker. Each deploy starts a fresh game object, so rooms open at the time end; deploy between games. Use `npm run deploy -- --first` only for a new Worker to apply the initial SQLite migration. Enable the workers.dev route or add a custom domain in Workers & Pages → promptionary → Settings → Domains & Routes. The browser uses same-origin API paths and builds invites from the current domain.

The deployment script preserves Worker secrets: RUNNER_SECRET, ACCESS_TEAM (`shiny-queen-3ffa.cloudflareaccess.com`) and ACCESS_AUD (the promptionary Access app's AUD tag). Without both ACCESS values every API call is refused. A second Access app on `/api/vm` bypasses sign-in for the runner, which RUNNER_SECRET guards. Never commit credentials, host keys or Codex auth files.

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
