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
--
-- Capture stays omniscient (all civs) -- the fog layer is a separate VIEW mask so
-- the cockpit can show the game as the player sees it without losing any truth.
-- terr/fog are per-turn (cheap row strings, good for the live view); the heavier
-- sparse improvement scan runs every SNAPSHOT_EVERY turns.

local PF_VERSION = "0.3.0"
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
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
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
  for pid = 0, GameDefines.MAX_MAJOR_CIVS - 1 do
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

local function logTurn()
  local turn = Game.GetGameTurn()
  local year = Game.GetGameTurnYear()
  emit(string.format('{"k":"turn","g":%s,"t":%d,"year":%d}', q(gameId()), turn, year))
  scan(logCities, turn)
  scan(logUnits, turn)
  scan(logTerritory, turn)   -- per turn: cheap row strings, drives the live view
  scan(logFog, turn)         -- per turn: human visibility for the FoW view mask
  if turn <= 1 or (turn % SNAPSHOT_EVERY) == 0 then
    scan(logImprovements, turn)
  end
end

local started = false
local function onStart()
  if started then return end
  started = true
  scan(logHeader)
  scan(logTerrainOnce)
  logTurn()
end

Events.SequenceGameInitComplete.Add(function() scan(onStart) end)
Events.ActivePlayerTurnStart.Add(function()
  if not started then scan(onStart) else scan(logTurn) end
end)

print("PFLOG_BOOT PlanetForge Logger " .. PF_VERSION .. " loaded")
