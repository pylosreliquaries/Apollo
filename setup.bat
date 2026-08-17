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
echo Installing the notation engine ^(basic-pitch via ONNX^) for tabs/piano-roll...
REM basic-pitch's wheel hard-pins tensorflow, which has no Python 3.12 build,
REM so install it WITHOUT deps and provide the ONNX runtime + audio deps instead.
py -m pip install basic-pitch --no-deps
py -m pip install -r "backend\requirements-notation.txt"
if errorlevel 1 (
  echo.
  echo Notation setup failed ^(stem splitting still works^). Scroll up for the error.
  pause
  exit /b 1
)

echo.
echo Done! Apollo's stem splitter AND notation are ready. Launch with Apollo.bat.
pause
