#!/usr/bin/env bash
# Build + install the PlanetForge Logger mod into the Civ V MODS folder.
# Computes uppercase MD5s (Civ validates these), generates the .modinfo from a
# stable GUID, and copies the source files into the live MODS directory.
#
# Re-run this whenever PFLogger.lua / PFLoggerAddin.xml change.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/src"
BUILD="$HERE/build"
IDFILE="$HERE/.modid"

MODNAME="PlanetForge Logger"
MODFOLDER="$MODNAME (v 1)"
CIV_MODS="/mnt/c/Users/mpste/OneDrive/Documents/My Games/Sid Meier's Civilization 5/MODS"

# stable GUID across rebuilds
if [ ! -f "$IDFILE" ]; then
  cat /proc/sys/kernel/random/uuid > "$IDFILE"
fi
GUID="$(cat "$IDFILE")"

md5of() { md5sum "$1" | awk '{print toupper($1)}'; }
MD5_XML="$(md5of "$SRC/PFLoggerAddin.xml")"
MD5_LUA="$(md5of "$SRC/PFLogger.lua")"

mkdir -p "$BUILD"
MODINFO="$BUILD/$MODFOLDER.modinfo"
cat > "$MODINFO" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<Mod id="$GUID" version="1">
  <Properties>
    <Name>$MODNAME</Name>
    <Teaser>Read-only campaign capture for PlanetForge.</Teaser>
    <Description>Emits per-turn JSON capture lines (PFLOG ...) to Lua.log. Read-only: overrides no gameplay files. Safe alongside LekMod v33.10.</Description>
    <Authors>PlanetForge</Authors>
    <HideSetupGame>0</HideSetupGame>
    <AffectsSavedGames>0</AffectsSavedGames>
    <SupportsSinglePlayer>1</SupportsSinglePlayer>
    <SupportsMultiplayer>0</SupportsMultiplayer>
    <SupportsHotSeat>0</SupportsHotSeat>
    <SupportsMac>0</SupportsMac>
    <ReloadLandmarkSystem>0</ReloadLandmarkSystem>
    <ReloadStrategicViewSystem>0</ReloadStrategicViewSystem>
    <ReloadUnitSystem>0</ReloadUnitSystem>
  </Properties>
  <Dependencies/>
  <References/>
  <Blocks/>
  <Files>
    <File md5="$MD5_XML" import="1">PFLoggerAddin.xml</File>
    <File md5="$MD5_LUA" import="1">PFLogger.lua</File>
  </Files>
  <Actions/>
  <EntryPoints>
    <EntryPoint type="InGameUIAddin" file="PFLoggerAddin.xml">
      <Name>$MODNAME</Name>
      <Description>Read-only campaign capture.</Description>
    </EntryPoint>
  </EntryPoints>
</Mod>
EOF

echo "Built modinfo: $MODINFO  (id=$GUID)"

if [ -d "$CIV_MODS" ]; then
  DEST="$CIV_MODS/$MODFOLDER"
  mkdir -p "$DEST"
  cp -f "$SRC/PFLogger.lua" "$SRC/PFLoggerAddin.xml" "$DEST/"
  cp -f "$MODINFO" "$DEST/"
  echo "Installed -> $DEST"
else
  echo "WARNING: MODS dir not found at:"
  echo "  $CIV_MODS"
  echo "Built locally only; copy '$BUILD'/* + src into your MODS folder manually."
fi
