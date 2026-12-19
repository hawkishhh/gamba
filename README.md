# Gamba

A casual, online casino hangout for a small group of friends. Top-down pixel
art, one big shared casino, everything saved on the server.

**Version 0.5** adds the waiter job and shortens days to 14 minutes.

| Area | What's in |
| --- | --- |
| Accounts | Username + 4-digit PIN, stays signed in, 5 wrong PINs locks the account for 5 minutes |
| Networking | One shared casino for up to 10 players, live positions, chat, auto-reconnect |
| Movement | Keyboard on PC, on-screen joystick on phones (landscape), collision, camera follow |
| World | Districts around a central table pit, 34 wandering NPCs, 14-minute days |
| Bottles | Search trash cans, sell to Gus outside for $2 each. No risk, low pay |
| Pickpocketing | Walk up to a wandering NPC and stop the needle on the gold zone. Marks carry thin ($), average ($$) or fat ($$$) wallets: the more money, the smaller the zone and the faster the needle. Miss and you are fined and gain heat |
| Heat | Caught 3 times in a day: barred from gambling until the day resets. Jobs stay open |
| Skill tree | Bought with money (star button). Wider pickpocket zone, smaller fines, more bottles, faster searches, walk speed |
| Slots | Every slot machine is playable: $1 / $5 / $25 bets, pays back about 91.5% over time |
| Waiter job | Take an order at the bar, memorise the three ingredients before the ticket flips, stop the pour on the gold line, then carry the drink to the table shown by the pink arrow. Tips run $3 to $14: better drinks and faster delivery pay more. A drink goes warm after 75 seconds. No risk, no heat |
| Gifting | Stand next to a friend and give them money |
| Blackjack | 5 seats, $5 to $100, pays 3 to 2, dealer stands on 17, double and split. Watchers can bet behind a seated player |
| Roulette | Single zero, up to $100 a bet, everyone bets on the same spin |
| Craps | Pass, don't pass, field and any 7 |
| Poker | Texas hold'em, $1/$2 blinds, sit down with $100. NPCs fill empty seats |
| Prize wheel, Plinko | Quick solo-friendly games near the bar |
| Horse races | On the sportsbook TVs: six horses, odds change every race |
| Arm wrestling | Bet on NPC bouts, or challenge a friend to a tapping duel for $5, $25 or $100 |
| Table rules | NPCs join in and bet small. A "Pace" button (quick or normal) shows when you are alone at a table. Bets in play are returned if the server restarts |

Still to come: the shop (outfits and pets), a bigger skill tree, the apartment.

## Controls

| | PC | Phone |
| --- | --- | --- |
| Move | WASD or arrow keys | Left thumb: joystick appears where you touch |
| Interact | E or Space | Gold button |
| Chat | Enter | Speech-bubble button |
| Close | Esc | "Not now" / tap the option |
| Skills | Star button, top right | Star button, top right |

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

### If pushes stop deploying

If Settings -> Builds in Cloudflare shows "This project is disconnected from
your Git account", new commits won't build (the live game keeps running). Fix:

1. Settings -> Builds -> **Manage** next to the repository, then uninstall
   "Cloudflare Workers and Pages" on the GitHub page that opens.
2. In Workers & Pages: **Create application** -> **Pages** -> **Connect to Git**
   -> **+ Add account**, and install it on your GitHub account again. Don't
   create anything; leave once your account is listed.
3. Back in the Worker's Settings -> Builds, reconnect the repository if needed
   (branch `main`, build `npm run build`, deploy `npx wrangler deploy`).

## Running it on your own computer (optional)

Needs [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm run preview        # builds, then serves the game at http://localhost:8787
npm test               # in a second terminal: 45 automated server checks (takes a few minutes)
```

For live-reloading while editing: `npm run dev:server` in one terminal and
`npm run dev:client` in another, then open the address Vite prints.

To watch a day reset without waiting 20 minutes:
`npx wrangler dev --var DAY_LENGTH_MS:15000`

To give new accounts starting money while you try the games:
`npx wrangler dev --var START_MONEY:500` (on the live game, add a variable
named `START_MONEY` in the Worker's settings; remove it when you're done).

## Things you can tune without touching game code

The floor plan lives in `src/shared/map.ts`: rooms are carved from ovals and
rectangles, walls are generated around them, and every build checks that
nothing is placed on a wall or cut off from the front door.

`src/shared/economy.ts` holds the balance: skill costs and effects, pickpocket
odds, loot and fines, and the slot machine's paytable.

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
