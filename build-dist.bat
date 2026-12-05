@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js not found. Install Node.js 22+ first: https://nodejs.org
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\javascript-obfuscator" (
  echo.
  echo   Installing javascript-obfuscator ^(first run only^)...
  echo.
  call npm install --no-save javascript-obfuscator@4.1.1
  if errorlevel 1 (
    echo.
    echo   Install failed. Check your internet connection and try again.
    echo.
    pause
    exit /b 1
  )
)

node build-dist.mjs
if errorlevel 1 (
  echo.
  echo   Build failed.
  pause
  exit /b 1
)

pause
