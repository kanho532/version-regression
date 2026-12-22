@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-workbench.ps1" %*
if errorlevel 1 (
  echo.
  echo 启动失败，请查看上方错误信息。
  pause
)
