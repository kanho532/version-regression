@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File ".\start-workbench.ps1" %*
if errorlevel 1 (
  echo.
  echo Launch failed. Press any key to close.
  pause
)
