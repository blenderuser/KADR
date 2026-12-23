@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
where node >nul 2>&1
if errorlevel 1 goto missing
where npm.cmd >nul 2>&1
if errorlevel 1 goto missing
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(Number(a<22 || (a===22 && b<13)))"
if errorlevel 1 goto missing
if exist "node_modules\.package-lock.json" goto run
echo Installing packages. Please wait...
call npm.cmd ci --no-audit --no-fund
if errorlevel 1 goto fail
:run
set KADR_OPEN=1
call npm.cmd start
if errorlevel 1 goto fail
exit /b 0
:missing
echo Install Node.js 24 from https://nodejs.org/ and reopen this file.
pause
exit /b 1
:fail
echo Check the message above. Run npm ci to reinstall packages.
pause
exit /b 1
