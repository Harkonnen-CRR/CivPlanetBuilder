-- PlanetForge Logger -- read-only campaign capture for Civ V (LekMod v33.10)
-- Emits one tagged JSON object per line to Lua.log:   PFLOG {...}
--
-- READ-ONLY by design: registers no gameplay changes, overrides no files,
-- and AffectsSavedGames=0 in the .modinfo, so it is safe to enable mid-campaign
-- and will not taint saves or conflict with LekMod's DLC overrides.
--
-- v0 scope (milestone 2): prove tagged lines reach Lua.log, and exercise the
-- "enumerate ALL players, not just the visible ones" capability the harvester
-- relies on. Per-plot terrain, full unit roster, trade routes and discrete
-- events come in v1 -- this file deliberately stays small until the pipeline
-- (mod -> Lua.log -> harvester -> store) is proven end to end.

local PF_VERSION = "0.1.0"

local function emit(s)
  print("PFLOG " .. s)
end

-- minimal JSON string escaper (values only; keys are ASCII literals below)
local function q(v)
  v = tostring(v)
  v = v:gsub('\\', '\\\\'):gsub('"', '\\"'):gsub('[\r\n\t]', ' ')
  return '"' .. v .. '"'
end

-- A gameId stable across save/reload: derived only from start-fixed facts
-- (map size + the human's civ + the human's fixed starting plot). Reloading an
-- earlier save reproduces the same id, so the harvester can dedupe by (g, t)
-- and fork a branch on a backward turn jump.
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

local function logTurn()
  local turn = Game.GetGameTurn()
  local year = Game.GetGameTurnYear()
  emit(string.format('{"k":"turn","g":%s,"t":%d,"year":%d}', q(gameId()), turn, year))

  -- cities for ALL major civs (read-only; not limited to what the human can see)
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

-- safety wrapper: a logger error must never disrupt gameplay
local function safe(fn)
  return function(...)
    local ok, err = pcall(fn, ...)
    if not ok then print("PFLOG_ERR " .. tostring(err)) end
  end
end

local started = false
local function onStart()
  if started then return end
  started = true
  logHeader()
  logTurn()
end

-- fire the header once the game is fully initialised...
Events.SequenceGameInitComplete.Add(safe(onStart))
-- ...and capture each turn at the human's turn start (re-emits header after a reload)
Events.ActivePlayerTurnStart.Add(safe(function()
  if not started then onStart() else logTurn() end
end))

print("PFLOG_BOOT PlanetForge Logger " .. PF_VERSION .. " loaded")
