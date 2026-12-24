@echo off
title DupPhoto Cleaner
cd /d "%~dp0"
set "NODE_EXE=node"
where node >nul 2>&1
if errorlevel 1 (
  if exist "C:\Program Files\nodejs\node.exe" (
    set "NODE_EXE=C:\Program Files\nodejs\node.exe"
  ) else (
    echo [ERROR] Node.js was not found on this system.
    pause
    exit /b 1
  )
)
echo Starting DupPhoto Cleaner...
echo Do not close this window while using the app in your browser.
echo.
"%NODE_EXE%" src\server.js --open
echo.
echo Server stopped (exit code %ERRORLEVEL%).
pause
