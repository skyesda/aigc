@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 goto missing
node -e "const [x,y]=process.versions.node.split('.').map(Number); process.exit(x>24 || x===24 && y>=5 ? 0 : 1)"
if errorlevel 1 goto missing
node -e "fetch('http://127.0.0.1:5180/',{signal:AbortSignal.timeout(1800)}).then(r=>r.text()).then(s=>process.exit(s.includes('id=\"app\"')?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 (
  start "" "http://127.0.0.1:5180/"
  exit /b 0
)
if not exist "node_modules\vite\bin\vite.js" (
  call npm.cmd ci --no-fund --no-audit
  if errorlevel 1 goto failed
)
call npm.cmd run dev
if errorlevel 1 goto failed
exit /b 0

:missing
echo Please install Node.js 24 or newer, then try again.
pause
exit /b 1

:failed
echo See README.md for setup and troubleshooting.
pause
exit /b 1