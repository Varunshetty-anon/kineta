@echo off
cd /d "%~dp0"
if not exist "out\main\index.js" (
  call npm run build
)
npx electron ./out/main/index.js
