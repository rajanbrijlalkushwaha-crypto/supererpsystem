@echo off
setlocal EnableDelayedExpansion
title Epsilon ERP - Fix and Start
color 0A
cd /d "%~dp0"

rem  ONE script that gets the ERP running, whatever state it was left in:
rem    - stops every old copy (PM2, start.bat window, node on port 5000 / 80)
rem    - removes the "updating" page left by an update that did not finish
rem    - puts the screens back if that update left them half moved
rem    - starts the ERP with PM2, auto start on boot, and waits until it really answers
rem  Right-click > "Run as administrator".

set APP=epsilon-erp
set PORT=5000
set PM2_HOME=C:\ProgramData\pm2
set FE=%~dp0frontend

echo ============================================
echo   EPSILON ERP - FIX AND START
echo ============================================
echo.

net session >nul 2>nul || (color 0C & echo Please right-click this file and choose "Run as administrator". & pause & exit /b 1)
where node >nul 2>nul || (color 0C & echo Node.js is not installed. Install it from https://nodejs.org & pause & exit /b 1)

rem  ---- PM2 ----
for /f "delims=" %%r in ('npm root -g') do set NPMROOT=%%r
if not exist "%NPMROOT%\pm2\bin\pm2" (echo Installing PM2... & call npm install -g pm2)
if not exist "%NPMROOT%\pm2\bin\pm2" (color 0C & echo PM2 could not be installed. & pause & exit /b 1)
for /f "delims=" %%n in ('where node') do if not defined NODEEXE set NODEEXE=%%n
set PM2="%NODEEXE%" "%NPMROOT%\pm2\bin\pm2"
if not exist "%PM2_HOME%" mkdir "%PM2_HOME%"
setx PM2_HOME "%PM2_HOME%" /M >nul

rem  ---- 1. stop every old copy ----
echo [1/5] Stopping old copies of the ERP...
%PM2% delete %APP% >nul 2>nul
%PM2% delete epsilon-backend >nul 2>nul
taskkill /F /FI "WINDOWTITLE eq Epsilon ERP" >nul 2>nul
for %%P in (%PORT% 80) do (
  for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":%%P .*LISTENING"') do (
    tasklist /FI "PID eq %%p" /NH | find /I "node.exe" >nul && (echo       stopping Node on port %%P ^(PID %%p^) & taskkill /F /PID %%p >nul 2>nul)
  )
)
timeout /t 2 /nobreak >nul

rem  ---- 2. remove the "updating" page ----
echo [2/5] Removing the "updating" page...
if exist "%~dp0.updating" (del /f /q "%~dp0.updating" & echo       removed - the last update did not finish) else (echo       not there - ok)

rem  ---- 3. screens (frontend\build) ----
echo [3/5] Checking the screens...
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
  if not exist node_modules call npm install
  set NODE_OPTIONS=--max-old-space-size=4096
  call npm run build
  set NODE_OPTIONS=
  popd
)
if not exist "%FE%\build\index.html" (color 0E & echo       WARNING: still no screens - the API will run but pages will not open.)
if not exist "%~dp0node_modules" (echo       server packages missing - installing... & call npm install --omit=dev)

rem  ---- 4. start with PM2 + auto start on boot ----
echo [4/5] Starting the ERP...
%PM2% start server.js --name %APP% --cwd "%~dp0." --time
if errorlevel 1 (color 0C & echo Could not start. See: pm2 logs %APP% & pause & exit /b 1)
%PM2% save >nul
set BOOT=%PM2_HOME%\boot.cmd
> "%BOOT%" echo @echo off
>> "%BOOT%" echo set PM2_HOME=%PM2_HOME%
>> "%BOOT%" echo cd /d "%~dp0"
>> "%BOOT%" echo if exist "%~dp0.updating" del /f /q "%~dp0.updating"
>> "%BOOT%" echo %PM2% resurrect
schtasks /Create /F /TN "Epsilon ERP" /SC ONSTART /DELAY 0000:30 /RU SYSTEM /RL HIGHEST /TR "\"%BOOT%\"" >nul && echo       auto start on boot: ON

rem  ---- 5. wait until it really answers (up to 3 minutes) ----
echo [5/5] Waiting for the ERP to answer on port %PORT% (first start can take a minute)...
set OK=
for /l %%i in (1,1,36) do if not defined OK (
  powershell -NoProfile -Command "try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://localhost:%PORT%/__alive; exit 0 } catch { exit 1 }" && set OK=1
  if not defined OK timeout /t 5 /nobreak >nul
)

echo.
if defined OK (
  color 0A
  echo ============================================
  echo   ERP IS RUNNING  -  http://localhost:%PORT%
  for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":80 .*LISTENING"') do (
    tasklist /FI "PID eq %%p" /NH | find /I "node.exe" >nul && (echo                      http://localhost  ^(port 80^)) || (echo   Port 80 is used by another program ^(PID %%p^) - use :%PORT% in the address)
  )
  echo   You can close this window. It keeps running.
  echo ============================================
) else (
  color 0C
  echo ============================================
  echo   THE ERP DID NOT ANSWER IN 3 MINUTES.
  echo   Last log lines:
  echo ============================================
  %PM2% logs %APP% --lines 30 --nostream
)
pause
exit /b 0
