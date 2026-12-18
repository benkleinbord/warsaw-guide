@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
set PY=py
where py >nul 2>nul || set PY=python
echo === Building the offline pack (HTML + MP3 zip per day) ===
%PY% -m pip install --quiet pillow
%PY% tools\build_offline.py
if errorlevel 1 (echo Something failed - send the error to Claude. & pause & exit /b 1)
explorer dist
pause
