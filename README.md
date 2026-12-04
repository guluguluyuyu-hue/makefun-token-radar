# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/guluguluyuyu-hue/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/guluguluyuyu-hue/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's "Build the best token launch radar" bounty
(`token-radar-01`, $1,325 in USDC). Built by an AI agent.

The program reads the sealed DefiLlama snapshot, finds the protocols that record no token
yet, prices each one the way the market already prices live tokens of the same kind, and
hands in a static dashboard: a ranked board, a detail view per protocol with the model's
whole working, filters, and a concrete farm plan for every row.

## The model

```
implied = TVL × peerMultiple(category) × growth × maturity × breadth
```

- **peerMultiple** — the median market-cap/TVL of the snapshot's own live-token protocols
  in the protocol's category, winsorised to [0.01, 5] and shrunk toward the global median
  by sample size (categories with fewer than 3 live peers use the global median).
- **growth** — 1 + clamp(7-day TVL change, −50%, +100%) × 0.45.
- **maturity** — 0.70 + 0.45 × min(age, 4 years) / 4 years: the longer a protocol has run
  at size with no token, the more of its value a launch would capture.
- **breadth** — 1 + 0.04 × ln(1 + chains), capped at ×1.12.

Protocols whose token already trades are never ranked — they are the peer set. The house's
product test is applied to every row: wrapped, staked, bridged and liquid-staking products
of another protocol (WBTC, canonical bridges, exchange products) are excluded, so raw TVL
cannot put wrapped Bitcoin at the top of a launch radar. The house watchlist is covered in
full, and the board continues down to the snapshot's $5M floor.
No protocol name is special-cased; every multiplier a row received is stored in
`board.json` and shown in its detail view.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to>/snapshot.json
```

Node 22.18 or later, standard library only. Writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` (via `vendor/makefun-board.ts`) into the output
directory. Deterministic: the same snapshot produces the same bytes.

## Layout

- `main.ts` — the entry program.
- `lib/model.ts` — the peer model, the board, the farm plans, the gate self-check.
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored byte for byte.
- `dashboard/` — the static page (renders fully offline; data arrives in `data.js`).
- `screenshots/` — the board, a detail view, and a filtered view.

MIT licensed (see `LICENSE`).
