@echo off
setlocal EnableDelayedExpansion
title Super ERP - Browser setup
cd /d "%~dp0"

rem  Makes a "Super ERP" icon on the Desktop that opens ONLY the ERP:
rem    - its own window: no address bar, no tabs, no other websites' bookmarks
rem    - its own profile, kept apart from the normal browser (own login, own cache)
rem  Double-click this file, paste the ERP link once - it is saved.
rem  Run it again any time to change the link.
rem  Copy this one file to any office PC: it needs only Microsoft Edge or Google Chrome.

set "HOMEDIR=%LOCALAPPDATA%\SuperERP"
set "LINKFILE=%HOMEDIR%\erp-link.txt"
if not exist "%HOMEDIR%" mkdir "%HOMEDIR%"

echo ============================================
echo   SUPER ERP - BROWSER
echo ============================================
echo.

rem  ---- the browser: Edge (on every Windows 10/11), else Chrome ----
set "BR="
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BR=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined BR if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BR=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not defined BR if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BR=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BR if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BR=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BR if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "BR=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not defined BR (
  color 0C
  echo Microsoft Edge or Google Chrome is not installed on this PC.
  echo Install one of them, then run this file again.
  pause
  exit /b 1
)

rem  ---- the ERP link: saved one, or a new one ----
set "OLD="
if exist "%LINKFILE%" set /p OLD=<"%LINKFILE%"
if defined OLD (
  echo Saved ERP link: !OLD!
  echo.
  echo Paste a NEW link to change it, or just press Enter to keep it.
) else (
  echo Paste the ERP link, for example:  https://erp.yourcompany.com
  echo                              or:  http://192.168.1.10
)
echo.

:ask
set "URL="
set /p "URL=ERP link: "
if not defined URL set "URL=!OLD!"
if not defined URL (echo A link is needed. & goto ask)
set "URL=!URL: =!"
set "URL=!URL:"=!"
if /i not "!URL:~0,7!"=="http://" if /i not "!URL:~0,8!"=="https://" set "URL=http://!URL!"
if "!URL:~-1!"=="/" set "URL=!URL:~0,-1!"
> "%LINKFILE%" echo(!URL!

rem  ---- the icon: the ERP's own, else this folder's, else the browser's ----
set "ICON=%HOMEDIR%\erp.ico"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "try { $u = ([uri]$env:URL).GetLeftPart('Authority') + '/favicon.ico'; Invoke-WebRequest -UseBasicParsing -TimeoutSec 8 -Uri $u -OutFile $env:ICON; $b = [IO.File]::ReadAllBytes($env:ICON); if ($b.Length -lt 6 -or $b[0] -ne 0 -or $b[2] -ne 1) { Remove-Item $env:ICON } } catch { Remove-Item $env:ICON -ErrorAction SilentlyContinue }" >nul 2>nul
if not exist "%ICON%" if exist "%~dp0frontend\public\favicon.ico" copy /y "%~dp0frontend\public\favicon.ico" "%ICON%" >nul
if not exist "%ICON%" set "ICON=%BR%"

rem  ---- the Desktop and Start-menu icons ----
set "PROFILEDIR=%HOMEDIR%\browser"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$q = [char]34; $args2 = '--app=' + $q + $env:URL + $q + ' --user-data-dir=' + $q + $env:PROFILEDIR + $q + ' --no-first-run --no-default-browser-check --start-maximized';" ^
  "$sh = New-Object -ComObject WScript.Shell;" ^
  "foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {" ^
  "  $s = $sh.CreateShortcut((Join-Path $dir 'Super ERP.lnk'));" ^
  "  $s.TargetPath = $env:BR; $s.Arguments = $args2; $s.IconLocation = $env:ICON + ',0';" ^
  "  $s.Description = 'Super ERP'; $s.WorkingDirectory = $env:HOMEDIR; $s.Save() }"
if errorlevel 1 (
  color 0C
  echo The Desktop icon could not be made.
  pause
  exit /b 1
)

echo.
echo Done. "Super ERP" is now on the Desktop and in the Start menu.
echo It opens !URL! in its own window.
echo Tip: right-click the Desktop icon ^> "Pin to taskbar".
echo.

rem  ---- open it now ----
start "" "%BR%" --app="!URL!" --user-data-dir="%PROFILEDIR%" --no-first-run --no-default-browser-check --start-maximized
timeout /t 6 >nul
exit /b 0
