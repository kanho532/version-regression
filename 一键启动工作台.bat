@echo off
chcp 65001 >nul
title 版本回归与 AI 审查工作台 - 一键启动
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-workbench.ps1" %*
if errorlevel 1 (
  echo.
  echo 启动过程出现错误，请查看上方提示信息。
  pause
)
