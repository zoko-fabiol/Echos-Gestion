@echo off
setlocal
set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "REPO=%ROOT%\.."

echo [Setup] 1/4 Build du frontend web (dist/)...
pushd "%REPO%"
call npm run build
if errorlevel 1 (
  popd
  exit /b 1
)
popd

echo [Setup] 2/4 Synchronisation du bundle offline www/...
if exist "%ROOT%\bin\www" rmdir /s /q "%ROOT%\bin\www"
mkdir "%ROOT%\bin\www"
robocopy "%REPO%\dist" "%ROOT%\bin\www" /E /NFL /NDL /NJH /NJS >nul
if %ERRORLEVEL% GEQ 8 exit /b 1

echo [Setup] 3/4 Compilation C++20 de Echo Gestion.exe...
call "%ROOT%\build.bat"
if errorlevel 1 exit /b 1

if not exist "%REPO%\release" mkdir "%REPO%\release"

set "MAKENSIS="
for /f "delims=" %%I in ('dir /b /s "%LOCALAPPDATA%\electron-builder\Cache\makensis.exe" 2^>nul') do (
  set "MAKENSIS=%%I"
  goto :found_nsis
)
where makensis.exe >nul 2>&1 && set "MAKENSIS=makensis.exe"

:found_nsis
if "%MAKENSIS%"=="" (
  echo [ERREUR] makensis.exe introuvable. Installez NSIS ou conservez le cache electron-builder.
  exit /b 1
)

echo [Setup] 4/4 Packaging NSIS avec %MAKENSIS%...
"%MAKENSIS%" "%ROOT%\installer\echo-gestion-native.nsi"
if errorlevel 1 exit /b 1

echo.
echo [OK] Setup natif C++20 genere dans %REPO%\release\
