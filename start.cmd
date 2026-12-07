@echo off
cd /d "%~dp0"
if not exist "runtime\node.exe" (
  echo The portable runtime is missing. Extract the complete AIBook folder first.
  pause
  exit /b 1
)
if not exist "node_modules\express\package.json" (
  echo Dependencies are missing. Copy the complete AIBook folder including node_modules.
  pause
  exit /b 1
)
set "PORT=3210"
set "AIBOOK_OPEN_BROWSER=1"
echo Starting AIBook. Keep this window open while reading.
"runtime\node.exe" server.mjs
pause
