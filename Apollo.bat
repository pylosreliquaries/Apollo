@echo off
REM Apollo — double-click to launch. Installs the Electron UI on first run.
cd /d "%~dp0"

if not exist "node_modules\electron\dist\electron.exe" (
  echo First-time setup: installing Apollo UI components. This can take a few minutes...
  call npm install
  if errorlevel 1 (
    echo.
    echo UI setup failed. Make sure Node.js is installed, then run this again.
    pause
    exit /b 1
  )
)

REM Heads-up if the Python/Demucs backend isn't ready yet.
py -c "import demucs" 1>nul 2>nul
if errorlevel 1 (
  echo.
  echo NOTE: the stem-splitter backend isn't installed yet.
  echo Run setup.bat once to install Python + Demucs, then splitting will work.
  echo (The app will still open; you just can't split until setup is done.)
  echo.
)

start "" "node_modules\electron\dist\electron.exe" "%~dp0."
exit
