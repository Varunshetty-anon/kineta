@echo off
cd /d "%~dp0"
if not exist "out\main\index.js" (
  call npm run build
)
start "" /b npx electron ./out/main/index.js
