# Gamba

A casual, online casino hangout for a small group of friends. Top-down pixel
art, one big shared casino, everything saved on the server.

**Version 0.2 is the foundation build with the redesigned map.** Its job is to prove the plumbing
before the game is built on top of it:

| Area | What's in |
| --- | --- |
| Accounts | Username + 4-digit PIN, stays signed in, 5 wrong PINs locks the account for 5 minutes |
| Networking | One shared casino for up to 10 players, live positions, chat, auto-reconnect |
| Movement | Keyboard on PC, on-screen joystick on phones (landscape), collision, camera follow |
| World | The casino floor plan: districts around a central table pit (stations are decoration for now), 34 wandering NPCs, 20-minute days |
| Money loop | Search trash cans for bottles, sell them to Gus outside for $2 each |

No gambling yet. Slots, tables, jobs, the shop and the apartment come next.

## Controls

| | PC | Phone |
| --- | --- | --- |
| Move | WASD or arrow keys | Left thumb: joystick appears where you touch |
| Interact | E or Space | Gold button |
| Chat | Enter | Speech-bubble button |
| Close | Esc | "Not now" / tap the option |

On a phone, "Add to Home Screen" gives you a full-screen, landscape-locked app.

## Putting it online (one-time, about 15 minutes)

You need a GitHub account and a free Cloudflare account. Nothing is installed
on your computer.

1. **GitHub:** create a new repository called `gamba` (private is fine) and
   upload everything in this folder to it.
2. **Cloudflare:** in the dashboard go to **Workers & Pages**, create a new
   Worker by importing a repository, and pick `gamba`.
   - Project name: `gamba` (it must match the `name` in `wrangler.jsonc`)
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
3. Select **Save and Deploy**. After a minute or two the game is live at the
   `workers.dev` address Cloudflare shows you. That one link is the whole game:
   send it to your friends.

From then on, every change pushed to the repository is rebuilt and deployed
automatically. Player accounts and money are stored by Cloudflare and survive
updates.

### Optional: PIN resets

If a friend forgets their PIN, you can reset it at `<your game address>/admin.html`.
To switch that on, add a **secret** named `ADMIN_KEY` to the Worker (Settings ->
Variables and Secrets) with a long password only you know. Until you do, the
reset page refuses everything.

## Running it on your own computer (optional)

Needs [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm run preview        # builds, then serves the game at http://localhost:8787
npm test               # in a second terminal: 30 automated server checks
```

For live-reloading while editing: `npm run dev:server` in one terminal and
`npm run dev:client` in another, then open the address Vite prints.

To watch a day reset without waiting 20 minutes:
`npx wrangler dev --var DAY_LENGTH_MS:15000`

## Things you can tune without touching game code

The floor plan lives in `src/shared/map.ts`: rooms are carved from ovals and
rectangles, walls are generated around them, and every build checks that
nothing is placed on a wall or cut off from the front door.

`src/shared/config.ts` holds the numbers: walk speed, day length, bottle price,
how many bottles you can carry, trash refill time, max players, NPC count.

## How it's put together

```
src/shared/   Rules and data both sides agree on (map layout, constants, message formats)
src/server/   Cloudflare Worker + one Durable Object: accounts, money, the live world
src/client/   The game page: Phaser for the world, plain HTML/CSS for the interface
  game/art.ts     every sprite and tile, drawn in code (swap for real art later)
  game/scene.ts   world rendering, movement, other players, NPCs
  ui.ts           HUD, chat, dialog, touch controls
scripts/      Automated server test (smoke.ts) and layout checker (checkmap.ts)
extras/       Optional GitHub Pages workflow
```

The server decides everything that matters (money, inventory, the clock,
NPCs). Movement is reported by each player's device and checked by the server
for speed and walls, which keeps walking smooth on slow connections.

## Free-tier notes

Cloudflare's free plan allows 100,000 server requests a day, and incoming game
messages count at one-twentieth. Ten players all walking non-stop is roughly
five hours a day; normal play is far below that. If you ever hit the cap the
game refuses connections until midnight UTC, and the fix is the $5/month plan.

The day clock only runs while at least one player is in the casino.
