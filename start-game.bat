@echo off
title Cosmos Sandbox
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed yet.
  echo  Download the LTS version from https://nodejs.org, install it,
  echo  then double-click start-game.bat again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing three.js and Vite - this only happens once...
  call npm install
  if errorlevel 1 (
    echo.
    echo  npm install failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

echo Starting Cosmos Sandbox... your browser will open in a moment.
echo Close this window to stop the game server.
call npm run dev
pause
