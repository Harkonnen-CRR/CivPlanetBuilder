# Calibration game findings (resume here)

Calibration run: **`66x42-civ14-sp1030`** — human is **Rome**, a wonder + conquest game,
**in progress (~turn 144)**, to be finished next session (capture a city, win a victory).

## Validated on real data ✅
- **0 `PFLOG_ERR`**; nearly every event type fires: `wonder_built` 16, `religion_founded` 2 +
  `faith_spread` 11, `golden_age` 7, `great_person_born` 7, `tech_unlocked` 73, `era_advance` 8,
  `city_milestone` 18, `wonder_discovered` 3, `first_contact` 5, `ruins_found` 12, `city_founded` 12.
- **Scorecard (v0.9) solid:** real per-civ values, sensible ranking (Rome score 990, might 559 >>
  rest), `csally` populating (12 rows), `victory` detection wired (no victory yet).

## Issues to fix (priority order)
1. **Combat death detection (TOP).** 72 units vanished turn-to-turn, only **5** registered as kills →
   97 of 102 combat events are `clash` (HP-loss); no `major_battle`/`major_defeat` possible, conquest
   casualties mostly invisible. Cause: a unit that dies mid-turn shows full HP at the prior snapshot and
   no captured enemy adjacent → filtered as a disband.
   **Fix:** probe the LekMod Lua API for a kill/combat hook (`GameEvents.SerialEventUnitDestroyed`,
   `GameEvents.CombatResult`, or similar) for ground-truth kills; keep the HP/diff method as fallback.
2. **`city_captured` = 0 is correct** (no city changed owner by T144). Validate when a city falls.
3. **`great_general_born` = 0** — no great-general unit type seen; verify LekMod's GG unit type name
   (the GP set may not match `UNIT_GREAT_GENERAL`).

## Pending builds (after the calibration game)
- **War-aggregation** — group skirmishes/clashes close in space+time into named wars/campaigns,
  classified by total casualties (depends on #1 so casualties are real).
- **Per-civ axis chronicles** — winner → victory type; others → closest axis; "existed" default.
- **Planet visuals** — city prominence, permanent landmarks, era-styled globe, shipping lanes
  (needs trade-route capture), + political map-mode toggle.
