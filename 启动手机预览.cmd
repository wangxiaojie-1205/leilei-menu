@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo 请先安装 Node.js 24 & pause & exit /b 1)
if not exist dist\app.js (
  call npm ci || exit /b 1
  call npm run build || exit /b 1
)
start "" "http://127.0.0.1:8765/preview.html"
node server\main.mjs
