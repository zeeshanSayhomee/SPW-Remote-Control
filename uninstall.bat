@echo off
:: ============================================================
:: SPW Remote Control - Uninstaller
:: ============================================================
:: This script cleanly removes:
::   1. Kills any running agent.exe process
::   2. Removes the registry auto-start entry
::   3. Removes the startup folder shortcut
::   4. Deletes the installed agent.exe and its directory
:: ============================================================

setlocal EnableDelayedExpansion

:: --- Configuration ---
set "APP_NAME=SPWAgent"
set "INSTALL_DIR=%LOCALAPPDATA%\SPW"
set "REG_KEY=HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run"
set "STARTUP_FOLDER=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"

echo ============================================================
echo   SPW Remote Control - Uninstalling...
echo ============================================================
echo.

:: --- Step 1: Kill running agent ---
echo [1/4] Stopping agent...
taskkill /f /im agent.exe >nul 2>&1
if %errorlevel% equ 0 (
    echo       Agent process terminated.
) else (
    echo       Agent was not running.
)
timeout /t 1 /nobreak >nul
echo.

:: --- Step 2: Remove registry entry ---
echo [2/4] Removing registry auto-start entry...
reg query "%REG_KEY%" /v "%APP_NAME%" >nul 2>&1
if %errorlevel% equ 0 (
    reg delete "%REG_KEY%" /v "%APP_NAME%" /f >nul 2>&1
    echo       Registry entry removed: %APP_NAME%
) else (
    echo       No registry entry found. Skipping.
)
echo.

:: --- Step 3: Remove startup folder shortcut ---
echo [3/4] Removing startup shortcut...
if exist "%STARTUP_FOLDER%\%APP_NAME%.lnk" (
    del /f "%STARTUP_FOLDER%\%APP_NAME%.lnk" >nul 2>&1
    echo       Startup shortcut removed.
) else (
    echo       No startup shortcut found. Skipping.
)
echo.

:: --- Step 4: Delete installed files and app data ---
echo [4/4] Removing installed files...
if exist "%INSTALL_DIR%" (
    rmdir /s /q "%INSTALL_DIR%" >nul 2>&1
    echo       Removed: %INSTALL_DIR%
) else (
    echo       Install directory not found. Skipping.
)
echo.

echo ============================================================
echo   Uninstall complete!
echo ============================================================
echo.
echo   - Agent process    : Stopped
echo   - Registry entry   : Removed
echo   - Startup shortcut : Removed
echo   - Installed files  : Deleted
echo.
echo   SPW Remote Control has been fully removed.
echo ============================================================
echo.
pause
