@echo off
rem Keep this file ASCII-only: cmd.exe misreads UTF-8 Thai text in .bat files.
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo Node.js not found. Install Node.js 22 or newer, then run this again.
  pause
  exit /b 1
)
echo VSO_ai is running. The app opens in your browser at http://127.0.0.1:24400
echo Keep this window open while you work. Close it to stop VSO_ai.
node server\server.mjs --open
pause
