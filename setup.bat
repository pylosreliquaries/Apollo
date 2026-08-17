@echo off
REM Apollo backend setup — installs the Python stem-splitter (Demucs).
REM Run once. Needs Python 3 (from python.org or the Microsoft Store).
cd /d "%~dp0"

py --version 1>nul 2>nul
if errorlevel 1 (
  echo Python was not found.
  echo Install Python 3 from https://www.python.org/downloads/ ^(check "Add to PATH"^),
  echo then run this file again.
  pause
  exit /b 1
)

echo Installing Demucs and its dependencies ^(PyTorch^). This is a big download
echo and can take several minutes the first time...
py -m pip install --upgrade pip
py -m pip install -r "backend\requirements.txt"
if errorlevel 1 (
  echo.
  echo Backend setup failed. Scroll up for the error.
  pause
  exit /b 1
)

echo.
echo Done! Apollo's stem splitter is ready. Launch with Apollo.bat.
pause
