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
echo Hand shapes
echo   Fist move · two fists scale + turn
echo   Drag onto trash to delete
echo   Escape exits
echo.

call npm start
if errorlevel 1 pause
