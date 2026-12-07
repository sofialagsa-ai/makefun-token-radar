# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sofialagsa-ai/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sofialagsa-ai/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's token-radar-01 bounty: it reads the sealed DefiLlama snapshot, ranks every protocol that records no token yet — all 40 watchlist protocols force-included, wrapped/staked products of already-trading tokens excluded — by an implied launch value (`tvl × category multiple × growth × momentum × breadth × maturity`, the category multiple fitted from same-category protocols that already trade), and gives each of the 198 ranked protocols a concrete farm plan with costs and durations. `main.ts` writes `board.json` and `data.js`, copies the fully offline dashboard (`dashboard/`: index.html + app.css + app.js, no network) and the screenshots into the output, and writes `dossier.json` last via the vendored `buildDossier` library. Deterministic: no network, no clock, no randomness — two runs over the same snapshot write identical bytes.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <dir holding snapshot.json>
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
