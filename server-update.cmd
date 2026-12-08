@echo off
setlocal
title Epsilon ERP - Update from GitHub
color 0B
cd /d "%~dp0"

rem  needs administrator (PM2 restart + auto start) - ask once, then run again as administrator
net session >nul 2>nul && goto admin
echo Asking for administrator permission...
set "SELF=%~f0"
rem  /k keeps the administrator window open at the end, so any error stays on screen
powershell -NoProfile -Command "Start-Process cmd.exe -ArgumentList ('/k ' + [char]34 + $env:SELF + [char]34) -Verb RunAs"
echo The update continues in the new "Administrator" window - this one closes in 10 seconds.
timeout /t 10 >nul
exit /b
:admin
rem  git: trust this folder when run as administrator
set GIT_CONFIG_COUNT=1
set GIT_CONFIG_KEY_0=safe.directory
set GIT_CONFIG_VALUE_0=*
rem  run from a copy in TEMP: the update replaces this file, and Windows misreads a batch file changed while it runs
if /i not "%~1"=="/run" (copy /y "%~f0" "%TEMP%\epsilon-erp-update.cmd" >nul & call "%TEMP%\epsilon-erp-update.cmd" /run "%~dp0." & exit /b)
cd /d "%~2"
set "ERPDIR=%~2"
rem  the ERP keeps working while the update downloads and builds (the new screens are built in build-new);
rem  only the restart at the end stops it for a few seconds. No "updating" page.
if exist "%ERPDIR%\.updating" del /f /q "%ERPDIR%\.updating" >nul 2>nul

rem  Run this on the SERVER. It takes the latest code from GitHub, builds it and restarts the ERP.
rem  Your data is safe: the Database folder, .env and .secrets are never in GitHub and are never touched.
set REPO=https://github.com/rajanbrijlalkushwaha-crypto/supererpsystem.git
set BRANCH=main
set PORT=5000

echo ============================================
echo   EPSILON ERP - UPDATE FROM GITHUB
echo ============================================
echo.

where git >nul 2>nul || (echo Git is not installed on the server. Install it from https://git-scm.com & pause & exit /b 1)
where node >nul 2>nul || (echo Node.js is not installed on the server. Install it from https://nodejs.org & pause & exit /b 1)

rem  first time: connect this folder to GitHub
if not exist ".git" (
  echo First time - connecting this folder to GitHub...
  git init -q
  git remote add origin %REPO%
)
git remote get-url origin >nul 2>nul || git remote add origin %REPO%
git remote set-url origin %REPO%

echo [1/4] Downloading the latest code...
rem  the version of the last update that finished - to skip the steps nothing changed for
rem  (no record, or the last update failed half way: everything is done again)
set OLDHEAD=
if exist "%ERPDIR%\.update-done" set /p OLDHEAD=<"%ERPDIR%\.update-done"
if exist "%ERPDIR%\.update-done" del /f /q "%ERPDIR%\.update-done" >nul 2>nul
call :gitlock
git fetch origin %BRANCH%
if errorlevel 1 (
  call :gitlock
  git fetch origin %BRANCH%
  if errorlevel 1 goto fail
)
git reset --hard origin/%BRANCH%
if errorlevel 1 (
  rem  a lock left by an update / git that was stopped half way - remove it and try once more
  call :gitlock
  git reset --hard origin/%BRANCH%
  if errorlevel 1 goto fail
)
git branch -M %BRANCH% >nul 2>nul
git branch --set-upstream-to=origin/%BRANCH% >nul 2>nul

rem  what changed: server packages, screen packages, screens
set NEED_PKG=1
set NEED_FPKG=1
set NEED_BUILD=1
if defined OLDHEAD (
  git diff --quiet %OLDHEAD% HEAD -- package.json package-lock.json && if exist node_modules set NEED_PKG=
  git diff --quiet %OLDHEAD% HEAD -- frontend/package.json frontend/package-lock.json && if exist frontend\node_modules set NEED_FPKG=
  git diff --quiet %OLDHEAD% HEAD -- frontend && if exist frontend\build\index.html set NEED_BUILD=
)
if defined NEED_FPKG set NEED_BUILD=1

echo.
echo [2/4] Installing new packages (if any)...
set STOPPED=
if defined NEED_PKG (
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    rem  the running ERP keeps some package files locked - stop it and try again (it is started again at the end)
    echo       retrying with the ERP stopped...
    call :stoperp
    call npm install --no-audit --no-fund
    if errorlevel 1 goto fail
  )
) else echo       server packages: no change - skipped
pushd frontend
if defined NEED_FPKG (
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo       retrying...
    call npm install --no-audit --no-fund
    if errorlevel 1 (popd & goto fail)
  )
) else echo       screen packages: no change - skipped

if not defined NEED_BUILD (
  echo.
  echo [3/4] Screens: no change - build skipped
  popd
  goto restart
)
echo.
echo [3/4] Building the screens (takes a few minutes - the ERP keeps working meanwhile)...
set DISABLE_ESLINT_PLUGIN=true
set CI=false
set GENERATE_SOURCEMAP=false
rem  more memory for the build, so it does not stall on a small PC
set NODE_OPTIONS=--max-old-space-size=4096
rem  built into build-new: the working screens (build) stay until the new ones are ready
if exist build-new rmdir /s /q build-new
set BUILD_PATH=build-new
call npm run build
if errorlevel 1 (set BUILD_PATH=& set NODE_OPTIONS=& popd & goto fail)
set BUILD_PATH=
set NODE_OPTIONS=
if not exist build-new\index.html (echo The build did not make the screens. & popd & goto fail)
rem  swap in the new screens
if exist build-old rmdir /s /q build-old
if exist build move build build-old >nul
if exist build (
  rem  the folder is in use - copy over it instead
  robocopy build-new build /MIR /NFL /NDL /NJH /NJS /NP >nul
  rmdir /s /q build-new
) else (
  move build-new build >nul
)
if exist build-old rmdir /s /q build-old
if not exist build\index.html (echo The new screens could not be put in place. & popd & goto fail)
popd

:restart
echo.
echo [4/4] Restarting the ERP...
if not defined ERPDIR set "ERPDIR=%CD%"
rem  pm2-start.cmd fixes what stops the ERP from starting (ports, packages, database module, PM2) and waits
rem  until it answers - with the ERP in its own window as the last way
call "%ERPDIR%\pm2-start.cmd" quiet
if errorlevel 1 goto failstart
title Epsilon ERP - Update from GitHub
del /f /q "%ERPDIR%\.updating" >nul 2>nul
rem  this version is fully installed and built - the next update skips what did not change since
git rev-parse HEAD > "%ERPDIR%\.update-done" 2>nul

echo.
echo ============================================
echo   UPDATE COMPLETE
echo   Open: http://localhost   or   http://localhost:%PORT%
echo   Runs in the background with PM2 - no window to keep open.
echo ============================================
pause
exit /b 0

:failstart
del /f /q "%ERPDIR%\.updating" >nul 2>nul
color 0C
echo.
echo ============================================
echo   UPDATE DONE BUT THE ERP DID NOT START.
echo   Read the error above, then run pm2-start.cmd as administrator.
echo ============================================
pause
exit /b 1

:fail
del /f /q "%ERPDIR%\.updating" >nul 2>nul
rem  the update could not finish - make sure the ERP runs anyway
call :alive
if errorlevel 1 (
  echo.
  echo The update could not finish - starting the ERP again...
  call "%ERPDIR%\pm2-start.cmd" quiet
)
color 0C
echo.
echo ============================================
echo   UPDATE FAILED - the ERP keeps running.
echo   Read the error above, fix it, and run this again.
echo ============================================
pause
exit /b 1

rem  does the ERP answer?  errorlevel 0 = yes
:alive
powershell -NoProfile -Command "try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://localhost:%PORT%/__alive; exit 0 } catch { exit 1 }"
exit /b %errorlevel%

rem  git lock files left by a git that was stopped half way ("index.lock: File exists") - removed when no git is running
:gitlock
tasklist /FI "IMAGENAME eq git.exe" /NH 2>nul | find /I "git.exe" >nul && (timeout /t 3 /nobreak >nul)
tasklist /FI "IMAGENAME eq git.exe" /NH 2>nul | find /I "git.exe" >nul && exit /b 0
for %%L in (index.lock HEAD.lock config.lock shallow.lock) do if exist ".git\%%L" (echo       removing the old git lock .git\%%L & del /f /q ".git\%%L" >nul 2>nul)
if exist ".git\refs\heads\%BRANCH%.lock" del /f /q ".git\refs\heads\%BRANCH%.lock" >nul 2>nul
if exist ".git\refs\remotes\origin\%BRANCH%.lock" del /f /q ".git\refs\remotes\origin\%BRANCH%.lock" >nul 2>nul
exit /b 0

rem  stops the running ERP (so its package files are not locked); the end of the update starts it again
:stoperp
set STOPPED=1
set PM2_HOME=C:\ProgramData\pm2
call pm2 stop epsilon-erp >nul 2>nul
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":%PORT% .*LISTENING"') do (
  tasklist /FI "PID eq %%p" /NH | find /I "node.exe" >nul && taskkill /F /PID %%p >nul 2>nul
)
timeout /t 2 /nobreak >nul
exit /b 0
