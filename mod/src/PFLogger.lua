-- PlanetForge Logger -- read-only campaign capture for Civ V (LekMod v33.10)
-- Emits one tagged JSON object per line to Lua.log:   PFLOG {...}
--
-- READ-ONLY by design: registers no gameplay changes, overrides no files, and
-- AffectsSavedGames=0 in the .modinfo -- safe to enable mid-campaign and won't
-- conflict with LekMod's DLC overrides.
--
-- Record kinds (k):
--   game     once   map dims + human player
--   civ      once   one per ever-alive major civ
--   terrain  once   base map, row-encoded terrain codes (0-7), one per map row
--   turn     /turn  turn number + in-game year
--   city     /turn  every major civ's cities (read-only, not just visible)
--   unit     /turn  full unit roster, all major civs (for battle death-diffing)
--   terr     /turn  territory ownership, row-encoded (char per plot), per row
--   fog      /turn  human team's visibility, row-encoded: 0 unrevealed
--                   1 revealed-but-foggy  2 currently visible (for the FoW view)
--   imp      /snap  sparse: plots with an improvement and/or a route
--   cera     /snap  each major civ's current era (engine diffs -> era advances)
--   war      /snap  at-war major-civ pairs (engine diffs -> war declared / peace)
--   techname once   tech id -> type map (LekMod has custom techs; read from game)
--   tech     /snap  each major civ's known tech ids (engine diffs -> tech unlocks)
--   cprobe   once   which candidate combat/kill Events exist in this build (probe)
--   combat   /event raw arg dump of each fired UI combat/kill event (probe -> sig)
--
-- Ruins found and archaeology digs are NOT captured here -- the engine derives
-- them from the goody-hut / Landmark improvements + unit positions we already log.
--
-- Capture stays omniscient (all civs) -- the fog layer is a separate VIEW mask so
-- the cockpit can show the game as the player sees it without losing any truth.
-- terr/fog are per-turn (cheap row strings, good for the live view); the heavier
-- sparse improvement scan runs every SNAPSHOT_EVERY turns.

local PF_VERSION = "0.9.2"
local SNAPSHOT_EVERY = 3   -- improvement scan cadence (turns)

local function emit(s) print("PFLOG " .. s) end

local function q(v)
  v = tostring(v)
  v = v:gsub('\\', '\\\\'):gsub('"', '\\"'):gsub('[\r\n\t]', ' ')
  return '"' .. v .. '"'
end

-- a logger error must never disrupt the game; isolate each scan
local function scan(fn, ...)
  local ok, err = pcall(fn, ...)
  if not ok then print("PFLOG_ERR " .. tostring(err)) end
end

-- gameId stable across save/reload: only start-fixed facts
local gGameId = nil
local function gameId()
  if gGameId then return gGameId end
  local w, h = Map.GetGridSize()
  local human = Game.GetActivePlayer()
  local p = Players[human]
  local civType = (p and p:GetCivilizationType()) or -1
  local sp = p and p:GetStartingPlot()
  local spIdx = (sp and sp:GetPlotIndex()) or -1
  gGameId = string.format("%dx%d-civ%d-sp%d", w, h, civType, spIdx)
  return gGameId
end

-- territory ownership encoded one char per plot: '.'=unowned, 0-9, then a..
local function ownerChar(o)
  if o == nil or o < 0 then return "." end
  if o < 10 then return string.char(48 + o) end
  return string.char(97 + (o - 10))
end

-- terrain code matching the renderer: 0 ocean 1 coast 2 grass 3 plains
-- 4 desert 5 tundra 6 snow 7 mountain
local function terrainCode(plot)
  if plot:GetPlotType() == PlotTypes.PLOT_MOUNTAIN then return 7 end
  local tt = plot:GetTerrainType()
  if plot:IsWater() then
    return (tt == GameInfoTypes.TERRAIN_COAST) and 1 or 0
  end
  if tt == GameInfoTypes.TERRAIN_GRASS then return 2
  elseif tt == GameInfoTypes.TERRAIN_PLAINS then return 3
  elseif tt == GameInfoTypes.TERRAIN_DESERT then return 4
  elseif tt == GameInfoTypes.TERRAIN_TUNDRA then return 5
  elseif tt == GameInfoTypes.TERRAIN_SNOW then return 6 end
  return 3
end

local function logHeader()
  local w, h = Map.GetGridSize()
  emit(string.format(
    '{"k":"game","g":%s,"ver":%s,"w":%d,"h":%d,"wrapX":%s,"human":%d}',
    q(gameId()), q(PF_VERSION), w, h,
    (Map.IsWrapX() and "true" or "false"), Game.GetActivePlayer()))
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
    local pl = Players[pid]
    if pl and pl:IsEverAlive() then
      emit(string.format(
        '{"k":"civ","g":%s,"id":%d,"civType":%d,"name":%s,"human":%s}',
        q(gameId()), pid, pl:GetCivilizationType(),
        q(pl:GetCivilizationShortDescription()),
        (pl:IsHuman() and "true" or "false")))
    end
  end
end

-- city-states + barbarians (owner ids >= MAX_MAJOR_CIVS), emitted once
local minorsDone = false
local function logMinors()
  if minorsDone then return end
  minorsDone = true
  for pid = GameDefines.MAX_MAJOR_CIVS, GameDefines.MAX_CIV_PLAYERS - 1 do
    local pl = Players[pid]
    if pl and pl:IsEverAlive() then
      emit(string.format('{"k":"minor","g":%s,"id":%d,"name":%s,"barb":%s}',
        q(gameId()), pid, q(pl:GetCivilizationShortDescription()),
        (pl:IsBarbarian() and "true" or "false")))
    end
  end
end

-- tech id -> type, emitted once (read from game so LekMod custom techs are covered)
local techNamesDone = false
local function logTechNames()
  if techNamesDone then return end
  techNamesDone = true
  for tech in GameInfo.Technologies() do
    emit(string.format('{"k":"techname","g":%s,"id":%d,"type":%s}',
      q(gameId()), tech.ID, q(tech.Type)))
  end
end

-- each major civ's known tech ids (engine diffs successive snapshots -> unlocks)
local function logTechs(turn)
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
    local pl = Players[pid]
    if pl and pl:IsAlive() then
      local tt = Teams[pl:GetTeam()]:GetTeamTechs()
      local ids = {}
      for tech in GameInfo.Technologies() do
        if tt:HasTech(tech.ID) then ids[#ids + 1] = tech.ID end
      end
      emit(string.format('{"k":"tech","g":%s,"t":%d,"civ":%d,"ids":%s}',
        q(gameId()), turn, pid, q(table.concat(ids, ","))))
    end
  end
end

-- natural wonder locations, emitted once; the engine derives "discovered" from
-- the first turn a civ's view (fog) reveals the tile
-- natural-wonder feature ids (plot:IsNaturalWonder() is absent in this build)
local nwFeatures = nil
local function getNWFeatures()
  if nwFeatures then return nwFeatures end
  nwFeatures = {}
  for f in GameInfo.Features() do
    if f.NaturalWonder then nwFeatures[f.ID] = f.Type end
  end
  return nwFeatures
end

local nwDone = false
local function logNaturalWonders()
  if nwDone then return end
  nwDone = true
  local nwf = getNWFeatures()
  local w, h = Map.GetGridSize()
  for y = 0, h - 1 do
    for x = 0, w - 1 do
      local plot = Map.GetPlot(x, y)
      local ft = plot and plot:GetFeatureType() or -1
      if ft >= 0 and nwf[ft] then
        emit(string.format('{"k":"nwonder","g":%s,"x":%d,"y":%d,"feature":%s}',
          q(gameId()), x, y, q(nwf[ft])))
      end
    end
  end
end

local terrainDone = false
local function logTerrainOnce()
  if terrainDone then return end
  terrainDone = true
  local w, h = Map.GetGridSize()
  for y = 0, h - 1 do
    local cells = {}
    for x = 0, w - 1 do
      local plot = Map.GetPlot(x, y)
      cells[x + 1] = plot and tostring(terrainCode(plot)) or "0"
    end
    emit(string.format('{"k":"terrain","g":%s,"y":%d,"row":%s}',
      q(gameId()), y, q(table.concat(cells))))
  end
end

local function logTerritory(turn)
  local w, h = Map.GetGridSize()
  for y = 0, h - 1 do
    local cells = {}
    for x = 0, w - 1 do
      local plot = Map.GetPlot(x, y)
      cells[x + 1] = ownerChar(plot and plot:GetOwner())
    end
    emit(string.format('{"k":"terr","g":%s,"t":%d,"y":%d,"row":%s}',
      q(gameId()), turn, y, q(table.concat(cells))))
  end
end

-- human team's view, one char per plot: 0 unrevealed, 1 revealed (foggy), 2 visible
local function logFog(turn)
  local team = Players[Game.GetActivePlayer()]:GetTeam()
  local w, h = Map.GetGridSize()
  for y = 0, h - 1 do
    local cells = {}
    for x = 0, w - 1 do
      local plot = Map.GetPlot(x, y)
      local c = "0"
      if plot and plot:IsRevealed(team) then
        c = plot:IsVisible(team) and "2" or "1"
      end
      cells[x + 1] = c
    end
    emit(string.format('{"k":"fog","g":%s,"t":%d,"y":%d,"row":%s}',
      q(gameId()), turn, y, q(table.concat(cells))))
  end
end

local function logImprovements(turn)
  local w, h = Map.GetGridSize()
  for y = 0, h - 1 do
    for x = 0, w - 1 do
      local plot = Map.GetPlot(x, y)
      if plot then
        local imp = plot:GetImprovementType()
        local route = plot:GetRouteType()
        if imp >= 0 or route >= 0 then
          local info = imp >= 0 and GameInfo.Improvements[imp]
          emit(string.format(
            '{"k":"imp","g":%s,"t":%d,"x":%d,"y":%d,"imp":%s,"route":%d}',
            q(gameId()), turn, x, y, q(info and info.Type or ""), route))
        end
      end
    end
  end
end

local function logCities(turn)
  for pid = 0, GameDefines.MAX_CIV_PLAYERS - 1 do   -- all players incl. city-states
    local pl = Players[pid]
    if pl and pl:IsAlive() then
      for city in pl:Cities() do
        emit(string.format(
          '{"k":"city","g":%s,"t":%d,"owner":%d,"id":%d,"name":%s,"x":%d,"y":%d,"pop":%d,"cap":%s}',
          q(gameId()), turn, pid, city:GetID(), q(city:GetName()),
          city:GetX(), city:GetY(), city:GetPopulation(),
          (city:IsCapital() and "true" or "false")))
      end
    end
  end
end

local function logUnits(turn)
  for pid = 0, GameDefines.MAX_CIV_PLAYERS - 1 do    -- all players incl. barbarians + city-states
    local pl = Players[pid]
    if pl and pl:IsAlive() then
      for unit in pl:Units() do
        local info = GameInfo.Units[unit:GetUnitType()]
        emit(string.format(
          '{"k":"unit","g":%s,"t":%d,"owner":%d,"id":%d,"ut":%s,"x":%d,"y":%d,"hp":%d,"dom":%d}',
          q(gameId()), turn, pid, unit:GetID(), q(info and info.Type or ""),
          unit:GetX(), unit:GetY(), unit:GetCurrHitPoints(), unit:GetDomainType()))
      end
    end
  end
end

-- each major civ's current era (engine diffs successive snapshots -> era advances)
local function logEras(turn)
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
    local pl = Players[pid]
    if pl and pl:IsEverAlive() then
      emit(string.format('{"k":"cera","g":%s,"t":%d,"civ":%d,"era":%d}',
        q(gameId()), turn, pid, pl:GetCurrentEra()))
    end
  end
end

-- at-war major-civ pairs (engine diffs -> war declared / peace)
local function logWars(turn)
  for a = 0, GameDefines.MAX_MAJOR_CIVS - 2 do
    local pa = Players[a]
    if pa and pa:IsAlive() then
      local ta = pa:GetTeam()
      for bb = a + 1, GameDefines.MAX_MAJOR_CIVS - 1 do
        local pb = Players[bb]
        if pb and pb:IsAlive() then
          local tb = pb:GetTeam()
          if ta ~= tb and Teams[ta] and Teams[ta]:IsAtWar(tb) then
            emit(string.format('{"k":"war","g":%s,"t":%d,"a":%d,"b":%d}',
              q(gameId()), turn, a, bb))
          end
        end
      end
    end
  end
end

-- world wonders: which civ/city has each unique "world wonder" building
local wonderList = nil
local function getWonderList()
  if wonderList then return wonderList end
  wonderList = {}
  for b in GameInfo.Buildings() do
    local bc = GameInfo.BuildingClasses[b.BuildingClass]
    if bc and bc.MaxGlobalInstances == 1 then
      wonderList[#wonderList + 1] = { id = b.ID, type = b.Type }
    end
  end
  return wonderList
end
local function logWonders(turn)
  local ws = getWonderList()
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
    local pl = Players[pid]
    if pl and pl:IsAlive() then
      for city in pl:Cities() do
        for _, w in ipairs(ws) do
          if city:IsHasBuilding(w.id) then
            emit(string.format('{"k":"wonder","g":%s,"t":%d,"civ":%d,"x":%d,"y":%d,"b":%s}',
              q(gameId()), turn, pid, city:GetX(), city:GetY(), q(w.type)))
          end
        end
      end
    end
  end
end

-- first contact: which major civs have met (engine diffs -> first_contact)
local function logMet(turn)
  for a = 0, GameDefines.MAX_MAJOR_CIVS - 2 do
    local pa = Players[a]
    if pa and pa:IsAlive() then
      local ta = pa:GetTeam()
      for bb = a + 1, GameDefines.MAX_MAJOR_CIVS - 1 do
        local pb = Players[bb]
        if pb and pb:IsAlive() then
          local tb = pb:GetTeam()
          if ta ~= tb and Teams[ta] and Teams[ta]:IsHasMet(tb) then
            emit(string.format('{"k":"met","g":%s,"t":%d,"a":%d,"b":%d}', q(gameId()), turn, a, bb))
          end
        end
      end
    end
  end
end

-- golden ages (engine diffs -> golden_age start/end)
local function logGolden(turn)
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
    local pl = Players[pid]
    if pl and pl:IsAlive() and pl:IsGoldenAge() then
      emit(string.format('{"k":"golden","g":%s,"t":%d,"civ":%d}', q(gameId()), turn, pid))
    end
  end
end

-- religion: founder per civ + each city's majority faith (engine -> founded/spread)
local function logReligion(turn)
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
    local pl = Players[pid]
    if pl and pl:IsAlive() then
      local rel = pl:GetReligionCreatedByPlayer()
      if rel and rel > 0 then
        emit(string.format('{"k":"relig","g":%s,"t":%d,"civ":%d,"rel":%d}', q(gameId()), turn, pid, rel))
      end
      for city in pl:Cities() do
        local cr = city:GetReligiousMajority()
        if cr and cr > 0 then
          emit(string.format('{"k":"crel","g":%s,"t":%d,"x":%d,"y":%d,"rel":%d}',
            q(gameId()), turn, city:GetX(), city:GetY(), cr))
        end
      end
    end
  end
end

-- policy id -> type, once
local polNamesDone = false
local function logPolicyNames()
  if polNamesDone then return end
  polNamesDone = true
  for p in GameInfo.Policies() do
    emit(string.format('{"k":"polname","g":%s,"id":%d,"type":%s}', q(gameId()), p.ID, q(p.Type)))
  end
end

-- adopted policies per civ + ideology branch (engine -> policy_adopted / ideology)
local function logPolicies(turn)
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
    local pl = Players[pid]
    if pl and pl:IsAlive() then
      local ids = {}
      for p in GameInfo.Policies() do
        if pl:HasPolicy(p.ID) then ids[#ids + 1] = p.ID end
      end
      emit(string.format('{"k":"pol","g":%s,"t":%d,"civ":%d,"ids":%s}',
        q(gameId()), turn, pid, q(table.concat(ids, ","))))
      local ideo = pl:GetLateGamePolicyTree()
      if ideo and ideo >= 0 then
        emit(string.format('{"k":"ideo","g":%s,"t":%d,"civ":%d,"tree":%d}', q(gameId()), turn, pid, ideo))
      end
    end
  end
end

-- safe numeric getter: a missing API in this build returns -1 instead of breaking
-- the whole scan (so one absent method doesn't drop the entire scorecard)
local function num(fn)
  local ok, v = pcall(fn)
  if ok and type(v) == "number" then return math.floor(v) end
  return -1
end

local SHIP_PARTS = { "PROJECT_SPACESHIP_BOOSTER", "PROJECT_SPACESHIP_COCKPIT",
  "PROJECT_SPACESHIP_STASIS_CHAMBER", "PROJECT_SPACESHIP_ENGINE" }
local function spaceshipCount(pl)
  local team = Teams[pl:GetTeam()]
  local n = 0
  for _, p in ipairs(SHIP_PARTS) do
    local id = GameInfoTypes[p]
    if id then local ok, v = pcall(function() return team:GetProjectCount(id) end); if ok and v then n = n + v end end
  end
  return n
end

-- per-civ victory-axis scorecard (every snapshot): yields, score, great works,
-- spaceship parts, and cultural influence (count of majors this civ dominates)
local function logScores(turn)
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
    local pl = Players[pid]
    if pl and pl:IsAlive() then
      local infl = 0
      for o = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
        if o ~= pid then
          local op = Players[o]
          if op and op:IsAlive() and num(function() return pl:GetInfluenceLevel(o) end) >= 3 then infl = infl + 1 end
        end
      end
      emit(string.format(
        '{"k":"score","g":%s,"t":%d,"civ":%d,"score":%d,"culture":%d,"tourism":%d,"science":%d,"faith":%d,"gold":%d,"might":%d,"works":%d,"ship":%d,"infl":%d}',
        q(gameId()), turn, pid,
        num(function() return pl:GetScore() end),
        num(function() return pl:GetTotalJONSCulturePerTurn() end),
        num(function() return pl:GetTourism() end),
        num(function() return pl:GetScience() end),
        num(function() return pl:GetTotalFaithPerTurn() end),
        num(function() return pl:GetGold() end),
        num(function() return pl:GetMilitaryMight() end),
        num(function() return pl:GetNumGreatWorks() end),
        spaceshipCount(pl), infl))
    end
  end
end

-- city-state alliances (diplomatic influence): each CS's current major ally
local function logCSAllies(turn)
  for pid = GameDefines.MAX_MAJOR_CIVS, GameDefines.MAX_CIV_PLAYERS - 1 do
    local pl = Players[pid]
    if pl and pl:IsAlive() and not pl:IsBarbarian() then
      local ally = num(function() return pl:GetAlly() end)
      if ally >= 0 then
        emit(string.format('{"k":"csally","g":%s,"t":%d,"cs":%d,"ally":%d}', q(gameId()), turn, pid, ally))
      end
    end
  end
end

-- victory declaration (once): the winning civ + victory type
local victoryDone = false
local function logVictory(turn)
  if victoryDone then return end
  local wteam = num(function() return Game.GetWinner() end)
  if wteam >= 0 then
    victoryDone = true
    local wciv = -1
    for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
      local p = Players[pid]
      if p and p:IsEverAlive() and p:GetTeam() == wteam then wciv = pid; break end
    end
    local vtype = num(function() return Game.GetVictory() end)
    local vinfo = vtype >= 0 and GameInfo.Victories[vtype]
    emit(string.format('{"k":"victory","g":%s,"t":%d,"civ":%d,"vtype":%s}',
      q(gameId()), turn, wciv, q(vinfo and vinfo.Type or tostring(vtype))))
  end
end

-- ---- Combat / kill probe (v0.9.2) --------------------------------------------
-- The logger runs in the UI context (InGameUIAddin), so only Events.* are
-- reachable -- the gameplay-side GameEvents.CombatResult is not. We don't yet
-- know which UI combat event LekMod v33.10 exposes, nor its arg layout, so this
-- PROBES rather than assumes: at boot it reports which candidate events exist,
-- and on every fire it dumps the raw args (index:type=value) as a "combat"
-- record. One war's worth of these reveals the exact kill signature, which a
-- later build wires into real kill records + harvester death attribution.
-- Pure observation: subscribes to UI events only, changes nothing -> read-only.
local COMBAT_EVENTS = { "EndCombatSim", "SerialEventUnitDestroyed", "UnitKilledInCombat" }
local PROBE_ONLY    = { "RunCombatSim" }   -- existence reported, not subscribed (noisy pre-combat twin)

local function handleCombat(name, ...)
  local argc = select("#", ...)
  local parts = {}
  for i = 1, math.min(argc, 20) do
    local v = select(i, ...)
    parts[#parts + 1] = i .. ":" .. type(v) .. "=" .. tostring(v)
  end
  emit(string.format('{"k":"combat","g":%s,"t":%d,"ev":%s,"n":%d,"a":%s}',
    q(gameId()), Game.GetGameTurn(), q(name), argc, q(table.concat(parts, "|"))))
end

local combatProbed = false
local function probeCombat()
  if combatProbed then return end
  combatProbed = true
  local function report(name, exists, subscribed)
    emit(string.format('{"k":"cprobe","g":%s,"ev":%s,"exists":%s,"sub":%s}',
      q(gameId()), q(name), (exists and "true" or "false"), (subscribed and "true" or "false")))
  end
  for _, name in ipairs(COMBAT_EVENTS) do
    local ev = Events[name]
    if ev then ev.Add(function(...) scan(handleCombat, name, ...) end) end
    report(name, ev ~= nil, ev ~= nil)
  end
  for _, name in ipairs(PROBE_ONLY) do
    report(name, Events[name] ~= nil, false)
  end
  -- gameplay-context hooks (expected absent in a UI addin, but confirm)
  report("GameEvents", GameEvents ~= nil, false)
  if GameEvents then report("GameEvents.CombatResult", GameEvents.CombatResult ~= nil, false) end
end

local function logTurn()
  local turn = Game.GetGameTurn()
  local year = Game.GetGameTurnYear()
  emit(string.format('{"k":"turn","g":%s,"t":%d,"year":%d}', q(gameId()), turn, year))
  scan(logCities, turn)
  scan(logUnits, turn)
  scan(logTerritory, turn)   -- per turn: cheap row strings, drives the live view
  scan(logFog, turn)         -- per turn: human visibility for the FoW view mask
  scan(logVictory, turn)     -- per turn: catch a declared victory the turn it lands
  if turn <= 1 or (turn % SNAPSHOT_EVERY) == 0 then
    scan(logImprovements, turn)
    scan(logEras, turn)
    scan(logWars, turn)
    scan(logTechs, turn)
    scan(logWonders, turn)
    scan(logMet, turn)
    scan(logGolden, turn)
    scan(logReligion, turn)
    scan(logPolicies, turn)
    scan(logScores, turn)
    scan(logCSAllies, turn)
  end
end

local started = false
local function onStart()
  if started then return end
  started = true
  scan(logHeader)
  scan(logMinors)
  scan(logTechNames)
  scan(logPolicyNames)
  scan(logNaturalWonders)
  scan(logTerrainOnce)
  scan(probeCombat)
  logTurn()
end

Events.SequenceGameInitComplete.Add(function() scan(onStart) end)
Events.ActivePlayerTurnStart.Add(function()
  if not started then scan(onStart) else scan(logTurn) end
end)

-- A game-ending victory is declared mid-turn; the turn-start hook never fires
-- after the game ends. Catch it on turn-end and when the end-game screen shows.
Events.ActivePlayerTurnEnd.Add(function() scan(function() logVictory(Game.GetGameTurn()) end) end)
if Events.EndGameShow then
  Events.EndGameShow.Add(function() scan(function() logVictory(Game.GetGameTurn()) end) end)
end

print("PFLOG_BOOT PlanetForge Logger " .. PF_VERSION .. " loaded")
