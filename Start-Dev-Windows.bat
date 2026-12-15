@echo off
setlocal

where node.exe >nul 2>&1
if errorlevel 1 (
  echo [dev] Install Node.js 22 with npm, then run this launcher again.
  pause
  exit /b 1
)

node "%~dp0start-dev.cjs"
set "dev_exit=%errorlevel%"
if not "%dev_exit%"=="0" pause
exit /b %dev_exit%
