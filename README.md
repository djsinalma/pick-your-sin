# PICK YOUR SIN

**Two choices. One confession.** A would-you-rather party game by Sin Alma, played on phones.
Sister game of sinlash, Never Have I Ever Sinned, SIN & TONIC, Sinner's Cup, Kink Rank, SIN & SPEED and PARADICE: same stack, Game Kit, avatars, Presentation Mode, Sin Alma Radio, haptics, bots and rejoin.

## How it plays

1. 2 to 12 players join a 4-letter room on their phones and pick one of the 16 Sin Alma avatars. The host can fill the room with bots.
2. The host picks booster packs (Dirty Minds, Party Animals, Love & Lust, Pure Chaos, Friendship Test) and the number of questions (8, 12, 16, 20).
3. **Pick:** everyone gets the same question, "Would you rather A or B?", and taps a side. Picks are secret and final (no take-backs).
   The others only see *that* you picked, never what. The question closes when everyone is in or after 25 seconds.
4. **Reveal:** the room sees who went where, with percentages.
   - The smaller side drinks 1.
   - Alone on a side (with 3+ pickers): drink 2 and confess why (the TV says so).
   - A perfect 50/50 split: everyone drinks 1.
   - Everyone on the same side (hive mind): nobody drinks.
   - No pick in time (chicken): drink 1.
5. **Final:** Black Sheep of the night (most often on the smaller side), Soulmates (the pair that agreed most), Nemesis (the pair that agreed least),
   Hive Mind, Thirstiest, Chicken, and the sin meter. Phones also show "your soulmate so far" during the reveals.

All sips and timers are adjustable in `/admin`. Options A and B are shuffled per game, so the naughty side isn't always on the same side.

## Content

5 booster packs with 30 questions each (`src/questions.ts`), seeded once into the Content database, then edited in `/admin`
(add, edit option A / option B, re-file, switch off). Later changes to the live database go into `contentUpdates()`.

## How it works

- **Cloudflare Worker** (`src/worker.ts`) serves the app from `public/` and routes the API.
- **Room** Durable Object (`src/room.ts`), one per room code: players, questions, every pick, the drinks. Every phase has a timer (DO alarm),
  bots pick on the same alarm. Rooms delete themselves 3 hours after the last activity.
- **Content** Durable Object (`src/content.ts`): one global SQLite table `items` (kind = pack | question) plus settings.
- **Admin** at `/admin` (password = secret `ADMIN_TOKEN`).
- **Look:** Sin Alma Game Kit in `public/kit/` (synced from github.com/djsinalma/sin-alma-game-kit, never edit it here) plus `public/style.css`.
  Option A is always cyan, option B pink.
- **Art:** split-screen background from two original Canva AI photos (left: rooftop infinity pool at dawn, right: bunker rave with pink lasers),
  composed with a slanted cut; the glowing seam is CSS (`.bg__seam`). Files `public/img/home.webp` (16:9), `home-small.webp` (phones),
  `blur.webp` (in game). Full-size sources in the Sin Alma project files (sin-alma-store/pick-your-sin/).
  Logo: `node scripts/logo.mjs` (chrome-white blackletter, Grenze Gotisch Black, SIL OFL, with the cyan | pink split glow) -> `public/img/pys-logo.webp`.
- **Presentation Mode:** `/?present` or the TV chip in the lobby: giant split-screen question, who's in, the reveal with avatars on each side, the replay and the final.

## Develop

```sh
npm install
echo 'ADMIN_TOKEN=dev-admin' > .dev.vars
npm run dev                 # http://localhost:8787 and /admin
npm run simulate            # plays games against the dev server and checks the rules (secret picks, sips, bots, final)
```

## Deploy

Cloudflare dashboard > Workers & Pages > Create > Import a repository > pick this repo (build command empty,
deploy command `npx wrangler deploy`). Then Settings > Variables and Secrets > add secret `ADMIN_TOKEN`.

## Releasing

Bump `BUILD` in `src/build.ts`, `public/app.js` and the `?v=` in `public/index.html` (same value) on every
release that changes the client or the room state. Open tabs reload themselves, old rooms reset to their lobby.
