@echo off
setlocal EnableDelayedExpansion

set "APP_NAME=SPWAgent"
set "INSTALL_DIR=%LOCALAPPDATA%\SPW"
set "AGENT_DEST=%INSTALL_DIR%\agent.exe"
set "REG_KEY=HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run"
set "STARTUP_FOLDER=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"

echo.
echo   Removing PSYCOLOGIC Remote Helper...
echo.

taskkill /f /im agent.exe >nul 2>&1
timeout /t 1 /nobreak >nul 2>&1
reg delete "%REG_KEY%" /v "%APP_NAME%" /f >nul 2>&1
if exist "%STARTUP_FOLDER%\%APP_NAME%.lnk" del /f "%STARTUP_FOLDER%\%APP_NAME%.lnk" >nul 2>&1
if exist "%INSTALL_DIR%" rmdir /s /q "%INSTALL_DIR%" >nul 2>&1

echo   Done! PSYCOLOGIC Remote Helper has been removed.
echo.
pause
