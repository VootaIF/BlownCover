# Blown Cover

A retro first-person spy deathmatch that runs in the browser. Play friends online by sending them a link, or play bots when you are alone. Every wall, roof and bridge on the map can be blown apart, and anything that loses its support comes down.

**Play:** https://vootaif.github.io/BlownCover/

## How to play with friends

1. Open the game. You get a room code in the address, for example `.../#K7QPM`.
2. Press **Copy invite link** and send it. Anyone who opens that link lands in your room.
3. First to 15 kills wins the round, then the map rotates.

No account, install or sign-in is needed.

## Controls

| | Desktop | Phone / tablet |
|---|---|---|
| Move | W A S D | Drag on the left half |
| Aim | Mouse | Drag on the right half |
| Fire | Hold left mouse | Hold Fire (auto-fire shoots when the crosshair is on someone) |
| Jump | Space | Jump |
| Weapons | 1 – 5 or mouse wheel | Tap the weapon row |
| Reload | R | Load |
| Scoreboard | Tab | # |
| Menu | Esc | II |

Weapons: silenced pistol, SMG, shotgun, rocket launcher, frag grenades. Shoot the red barrels. Green pads heal, yellow pads rearm.

## How the online play works

There is no game server. Browsers connect to each other directly over WebRTC, using [PeerJS](https://peerjs.com/) and its free public signalling server only to find each other. The first player into a room hosts it and relays everyone's updates; if the host leaves, another player takes over and the match carries on.

Each player publishes one small state object about 15 times a second: position, score, the round, the set of destroyed blocks, and a short list of recent shots and explosions. Destroyed blocks only ever accumulate within a round, so every browser simply merges what the others report, and a late joiner receives the map as it currently stands.

Things to know:

- It is built for small groups of friends (up to about 8 per room). Nothing stops a modified client from cheating.
- Some strict networks (certain offices, schools, mobile carriers) block direct connections. PeerJS's public relay is used as a fallback, and it is a shared free service, so it can be slow or unavailable.
- If the public signalling server is down, new players cannot find a room until it is back. The game keeps retrying and stays playable against bots.

## Run it locally

It is a static site with no build step.

```
python3 -m http.server 8000
```

Then open http://localhost:8000/.

## Files

- `index.html` – page, menu, HUD and styles
- `js/core.js` – renderer, pixel textures, synthesized sound, particles
- `js/world.js` – the block grid, the three maps, destruction, structural collapse, debris
- `js/play.js` – movement, weapons, projectiles, explosions, aim assist, bots
- `js/p2p.js` – peer-to-peer rooms
- `js/net.js` – what gets sent between players and how it is applied
- `js/main.js` – HUD, input, rounds, the frame loop
- `vendor/` – three.js r128 and PeerJS 1.5.4, both MIT licensed (licences alongside)
- `AGENTS.md` – how it works, how to deploy, and known weak spots, for anyone picking the project up
