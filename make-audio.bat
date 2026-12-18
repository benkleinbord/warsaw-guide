@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
title Warsaw audio guide - building recordings

set PY=
where py >nul 2>nul
if %errorlevel%==0 set PY=py
if not defined PY (
  where python >nul 2>nul
  if not errorlevel 1 set PY=python
)
if not defined PY (
  echo.
  echo Python was not found. Install it from https://www.python.org/downloads/
  echo ^(tick "Add python.exe to PATH"^), then run this file again.
  pause
  exit /b 1
)

echo === 1/3  Installing edge-tts and Pillow ===
%PY% -m pip install --upgrade --quiet edge-tts pillow
if errorlevel 1 goto :fail

echo.
echo === 2/3  Creating the recordings (about 10-15 minutes) ===
%PY% tools\gen_audio.py %*
if errorlevel 1 echo Some recordings failed - run this file again to retry only those.

echo.
echo === 3/3  Building the offline pack (HTML + MP3 zip per day) ===
%PY% tools\build_offline.py
if errorlevel 1 goto :fail

echo.
echo Done. Opening the dist folder...
explorer dist
pause
exit /b 0

:fail
echo.
echo Something failed - scroll up to see the error, and send it to Claude.
pause
exit /b 1
