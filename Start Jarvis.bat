@echo off
cd /d "%~dp0"
title Jarvis

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js is not installed or not on PATH.
  echo Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing Jarvis...
  call npm install
  if errorlevel 1 (
    echo Install failed.
    pause
    exit /b 1
  )
)

echo.
echo Holographic workshop
echo   Fist moves a hologram; push the fist toward the camera to bring it closer
echo   Fling a held shape to throw it away, or drop it on the trash
echo   Swipe an open hand across a shape to spin it
echo   Two fists: spread to scale, or pull a model (Reactor, Engine, Tower, Drone) apart
echo   Fist on a piece of a pulled-apart model takes it out
echo   Say "Nova, take it apart" or "Nova, show me the engine" - or just talk to her
echo   Escape exits
echo.

call npm start
if errorlevel 1 pause
