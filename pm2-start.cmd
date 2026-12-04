@echo off
setlocal
title Epsilon ERP - Start (PM2)
color 0A
cd /d "%~dp0"

rem  Starts the ERP with PM2 (keeps it running, restarts it if it crashes), makes it start by itself whenever
rem  the server PC is switched on, and FIXES what stops it from starting:
rem    - old copies on port 5000 / 80, a left-over "updating" page, screens left half moved by an update
rem    - missing server packages, a database module built for another Node version (rebuilt)
rem    - PM2 itself stuck (restarted) - and as the last way, the ERP in its own window
rem  It waits (up to 3 minutes) until the ERP really answers.
rem  Run it with right-click > "Run as administrator".  "quiet" = called from server-update.cmd: no pauses.
set APP=epsilon-erp
set "PAUSE=pause"
rem  (quiet: a command that does nothing - "rem" would also swallow the "& exit /b 1" after it)
if /i "%~1"=="quiet" set "PAUSE=cd ."
set PORT=5000
set PM2_HOME=C:\ProgramData\pm2
set "ERPDIR=%~dp0."
set "FE=%~dp0frontend"
set "ERRLOG=%PM2_HOME%\logs\%APP%-error.log"
set "OUTLOG=%PM2_HOME%\logs\%APP%-out.log"

echo ============================================
echo   EPSILON ERP - START WITH PM2
echo ============================================
echo.

net session >nul 2>nul || (color 0C & echo Please right-click this file and choose "Run as administrator". & %PAUSE% & exit /b 1)
where node >nul 2>nul || (color 0C & echo Node.js is not installed. Install it from https://nodejs.org & %PAUSE% & exit /b 1)

rem  ---- PM2 itself ----
for /f "delims=" %%r in ('npm root -g') do set NPMROOT=%%r
if not exist "%NPMROOT%\pm2\bin\pm2" (echo Installing PM2... & call npm install -g pm2)
if not exist "%NPMROOT%\pm2\bin\pm2" (color 0C & echo PM2 could not be installed. & %PAUSE% & exit /b 1)
for /f "delims=" %%n in ('where node') do if not defined NODEEXE set NODEEXE=%%n
set PM2="%NODEEXE%" "%NPMROOT%\pm2\bin\pm2"
rem  one PM2 folder for everyone (you and the start-up task use the same list)
if not exist "%PM2_HOME%" mkdir "%PM2_HOME%"
setx PM2_HOME "%PM2_HOME%" /M >nul

rem  ---- 1. stop every old copy ----
echo [1/6] Stopping old copies of the ERP...
%PM2% delete %APP% >nul 2>nul
%PM2% delete epsilon-backend >nul 2>nul
taskkill /F /FI "WINDOWTITLE eq Epsilon ERP" >nul 2>nul
call :freeports
timeout /t 2 /nobreak >nul

rem  ---- 2. the "updating" page left by an update that did not finish ----
echo [2/6] Updating page...
if exist "%ERPDIR%\.updating" (del /f /q "%ERPDIR%\.updating" & echo       removed - the last update did not finish) else (echo       not there - ok)

rem  ---- 3. screens (frontend\build) ----
echo [3/6] Checking the screens...
if exist "%FE%\build\index.html" (
  echo       ok
) else if exist "%FE%\build-new\index.html" (
  echo       putting the new screens in place
  if exist "%FE%\build" rmdir /s /q "%FE%\build"
  move "%FE%\build-new" "%FE%\build" >nul
) else if exist "%FE%\build-old\index.html" (
  echo       putting the previous screens back
  if exist "%FE%\build" rmdir /s /q "%FE%\build"
  move "%FE%\build-old" "%FE%\build" >nul
) else (
  echo       no screens found - building them now, this takes a few minutes...
  pushd "%FE%"
  if not exist node_modules call npm install --no-audit --no-fund
  set NODE_OPTIONS=--max-old-space-size=4096
  set GENERATE_SOURCEMAP=false
  set DISABLE_ESLINT_PLUGIN=true
  set CI=false
  call npm run build
  set NODE_OPTIONS=
  popd
)
if not exist "%FE%\build\index.html" (color 0E & echo       WARNING: still no screens - the ERP runs but its pages will not open.)

rem  ---- 4. server packages: present, and the database module works with this Node ----
echo [4/6] Checking the server packages...
call :checkpkgs
if errorlevel 1 (color 0C & echo       The server packages could not be repaired - see the messages above. & %PAUSE% & exit /b 1)

rem  ---- 5. start with PM2 + auto start on boot ----
echo [5/6] Starting the ERP...
if exist "%ERRLOG%" del /f /q "%ERRLOG%" >nul 2>nul
if exist "%OUTLOG%" del /f /q "%OUTLOG%" >nul 2>nul
%PM2% start server.js --name %APP% --cwd "%ERPDIR%" --time
if errorlevel 1 (
  echo       PM2 did not start it - restarting PM2 and trying again...
  %PM2% kill >nul 2>nul
  timeout /t 3 /nobreak >nul
  %PM2% start server.js --name %APP% --cwd "%ERPDIR%" --time
  if errorlevel 1 goto ownwindow
)
%PM2% save >nul
set BOOT=%PM2_HOME%\boot.cmd
> "%BOOT%" echo @echo off
>> "%BOOT%" echo set PM2_HOME=%PM2_HOME%
>> "%BOOT%" echo cd /d "%~dp0"
>> "%BOOT%" echo if exist "%~dp0.updating" del /f /q "%~dp0.updating"
>> "%BOOT%" echo %PM2% resurrect
schtasks /Create /F /TN "Epsilon ERP" /SC ONSTART /DELAY 0000:30 /RU SYSTEM /RL HIGHEST /TR "\"%BOOT%\"" >nul
if errorlevel 1 (echo       auto start on boot: could not be set - run this again after a restart) else (echo       auto start on boot: ON)

rem  ---- 6. wait until it really answers (up to 3 minutes) - fixing what its log shows ----
echo [6/6] Waiting for the ERP to answer on port %PORT% (the first start can take a minute)...
set TRIES=0
set FIX_MOD=
set FIX_NATIVE=
set FIX_PORT=
set FIX_PM2=
:wait
call :alive && goto running
set /a TRIES+=1
call :autofix
if %TRIES% GEQ 36 goto notanswering
timeout /t 5 /nobreak >nul
goto wait

:notanswering
rem  PM2 once more from fresh, then the ERP in its own window
if not defined FIX_PM2 (
  set FIX_PM2=1
  echo       no answer yet - restarting PM2 and the ERP once more...
  %PM2% kill >nul 2>nul
  call :freeports
  timeout /t 3 /nobreak >nul
  %PM2% start server.js --name %APP% --cwd "%ERPDIR%" --time >nul
  %PM2% save >nul
  set TRIES=12
  goto wait
)
echo.
echo The ERP did not start with PM2. Its last messages:
%PM2% logs %APP% --lines 30 --nostream

:ownwindow
echo.
echo Starting the ERP in its own window instead - keep the "Epsilon ERP" window open.
%PM2% delete %APP% >nul 2>nul
call :freeports
start "Epsilon ERP" /min cmd /k "cd /d "%ERPDIR%" && node server.js"
set TRIES=0
:wait2
call :alive && goto running
set /a TRIES+=1
if %TRIES% GEQ 24 goto failed
timeout /t 5 /nobreak >nul
goto wait2

:running
color 0A
echo.
echo ============================================
echo   ERP IS RUNNING  -  http://localhost:%PORT%
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":80 .*LISTENING"') do (
  tasklist /FI "PID eq %%p" /NH | find /I "node.exe" >nul && (echo                      http://localhost  ^(port 80^)) || (echo   Port 80 is used by another program ^(PID %%p^) - use :%PORT% in the address)
)
echo   You can close this window. It keeps running.
echo   Logs:  pm2 logs %APP%
echo ============================================
%PAUSE%
exit /b 0

:failed
color 0C
echo.
echo ============================================
echo   THE ERP DID NOT START.
echo   Read the messages above (and in the "Epsilon ERP" window).
echo ============================================
%PAUSE%
exit /b 1


rem ======================= helpers =======================

rem  does the ERP answer?  errorlevel 0 = yes
:alive
powershell -NoProfile -Command "try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://localhost:%PORT%/__alive; exit 0 } catch { exit 1 }"
exit /b %errorlevel%

rem  stops the Node programs on port 5000 and 80 (old copies of the ERP)
:freeports
for %%P in (%PORT% 80) do for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":%%P .*LISTENING"') do (
  tasklist /FI "PID eq %%p" /NH | find /I "node.exe" >nul && (echo       stopping Node on port %%P ^(PID %%p^) & taskkill /F /PID %%p >nul 2>nul)
)
exit /b 0

rem  server packages present and the database module loads with this Node - else install / rebuild
:checkpkgs
pushd "%ERPDIR%"
set PKGOK=
node -e "['express','socket.io','better-sqlite3'].forEach(m=>require.resolve(m))" >nul 2>nul && set PKGOK=1
if not defined PKGOK (
  echo       packages missing - installing...
  call npm install --no-audit --no-fund
)
set NATOK=
node -e "require('better-sqlite3')(':memory:').close()" >nul 2>nul && set NATOK=1
if not defined NATOK (
  echo       the database module does not fit this Node version - rebuilding it...
  call npm rebuild better-sqlite3
  node -e "require('better-sqlite3')(':memory:').close()" >nul 2>nul && set NATOK=1
)
if not defined NATOK (
  echo       still not working - installing the packages again...
  call npm install --no-audit --no-fund
  node -e "require('better-sqlite3')(':memory:').close()" >nul 2>nul && set NATOK=1
)
popd
if not defined NATOK exit /b 1
echo       ok
exit /b 0

rem  reads the ERP's error log and fixes what it can (each fix once), then restarts it
:autofix
if not exist "%ERRLOG%" exit /b 0
if not defined FIX_PORT findstr /i /c:"EADDRINUSE" "%ERRLOG%" >nul && (
  set FIX_PORT=1
  echo       port %PORT% is busy - stopping the old program on it...
  %PM2% stop %APP% >nul 2>nul
  call :freeports
  goto fixrestart
)
if not defined FIX_MOD findstr /i /c:"Cannot find module" /c:"ERR_MODULE_NOT_FOUND" "%ERRLOG%" >nul && (
  set FIX_MOD=1
  echo       a package is missing - installing the packages...
  %PM2% stop %APP% >nul 2>nul
  pushd "%ERPDIR%"
  call npm install --no-audit --no-fund
  popd
  goto fixrestart
)
if not defined FIX_NATIVE findstr /i /c:"NODE_MODULE_VERSION" /c:"compiled against a different" /c:"not a valid Win32 application" /c:"better_sqlite3.node" "%ERRLOG%" >nul && (
  set FIX_NATIVE=1
  echo       the database module does not fit this Node version - rebuilding it...
  %PM2% stop %APP% >nul 2>nul
  pushd "%ERPDIR%"
  call npm rebuild better-sqlite3
  popd
  goto fixrestart
)
exit /b 0
:fixrestart
%PM2% flush %APP% >nul 2>nul
%PM2% restart %APP% >nul 2>nul
set TRIES=0
exit /b 0
