# Notes for anyone (or any agent) working on Blown Cover

Blown Cover is a retro first-person deathmatch in the browser with fully destructible maps.

- Live: https://vootaif.github.io/BlownCover/
- Repo: https://github.com/VootaIF/BlownCover

## Stack

Plain JavaScript, no build step, served as a static site. three.js r128 and PeerJS 1.5.4 are vendored in `vendor/`.

Six classic scripts share one global scope and load in this order: `core`, `world`, `play`, `p2p`, `net`, `main`. The loader at the bottom of `index.html` picks the library sources and the script list.

## Deploying

GitHub Pages serves the `gh-pages` branch. `main` holds the same commit. Push every change to both branches (or switch Pages to `main` in the repo settings), otherwise the live site will not update.

```
git push origin main
git push origin main:gh-pages
```

## How it works

- The world is an 80 x 16 x 80 block grid; one unit is half a metre. Within a round, blocks are only ever destroyed, never added.
- Collapse: a block falls unless it can trace a path to the ground within 8 sideways steps (`runCollapse` in `js/world.js`). Blocks stacked on a supported block inherit its distance.
- Netcode is state sync, not a server. Each player publishes one small object about 15 times a second: position, score, round key, a compressed bitfield of destroyed blocks, and a short ring of recent events (shots, projectiles, explosions, deaths). Everyone ORs the bitfields together, so late joiners receive the map as it stands.
- Hits are decided by the shooter; damage and death are applied by the victim. There is no anti-cheat.
- `js/p2p.js`: the first player in a room claims a well-known PeerJS id and relays for the others; if the host leaves, another player takes over. The room code is the URL hash.
- `js/net.js` also supports a version hosted inside Claude (a `window.claude` room). Keep it or remove it, but if it stays, each player's published object must remain under 4 KB.
- Everything read from another player is range-checked and written to the page as text only. Keep it that way.

## Known weak spots, roughly in priority order

1. Only tested with emulated touch and same-machine connections. It needs real phones and real networks.
2. Maps are sparse and lighting is flat: no shadows, no ambient occlusion, no skybox.
3. Bots have no pathfinding; they steer straight, jump, and rocket through walls when stuck.
4. The host relays everything (star topology), so the host's upload limits room size to about 8 players.
5. No lag compensation beyond drawing other players 110 ms in the past.
6. Sound is all synthesized; there is no music.
7. Touch aim assist applies to touch players only and is untuned against mouse players.

## Please keep

- No build step; it must run as a static site.
- Portrait and landscape both work on phones.
- Bots fill in when a player is alone.
