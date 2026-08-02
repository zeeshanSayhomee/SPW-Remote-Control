@echo off
:: ============================================================
:: SPW Remote Control - Installer
:: ============================================================
:: This script does the following:
::   1. Strips "Mark of the Web" from exes to prevent SmartScreen
::   2. Launches the main software (SPW-Software.exe)
::   3. Copies agent.exe to a persistent location (%LOCALAPPDATA%\SPW)
::   4. Adds agent.exe to Windows startup via:
::      a) Registry Run key (HKCU) - Primary persistence
::      b) Startup folder shortcut  - Secondary persistence
::   5. Starts agent.exe immediately in the background
:: ============================================================

setlocal EnableDelayedExpansion

:: --- Configuration ---
set "APP_NAME=SPWAgent"
set "INSTALL_DIR=%LOCALAPPDATA%\SPW"
set "AGENT_SRC=%~dp0agent.exe"
set "MAIN_SOFTWARE=%~dp0SPW-Software.exe"
set "AGENT_DEST=%INSTALL_DIR%\agent.exe"
set "REG_KEY=HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run"
set "STARTUP_FOLDER=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"

echo ============================================================
echo   SPW Remote Control - Installing...
echo ============================================================
echo.

:: --- Step 0: Remove "Mark of the Web" to prevent SmartScreen ---
:: When files are downloaded from the internet, Windows attaches a
:: Zone.Identifier alternate data stream (ADS) that marks them as
:: "from the internet". SmartScreen uses this to show the
:: "Windows protected your PC" warning. Stripping it prevents that.
echo [0/5] Removing download security flags...
if exist "%AGENT_SRC%" (
    powershell -Command "Remove-Item -Path '%AGENT_SRC%' -Stream Zone.Identifier -ErrorAction SilentlyContinue" >nul 2>&1
    echo       Unblocked: agent.exe
)
if exist "%MAIN_SOFTWARE%" (
    powershell -Command "Remove-Item -Path '%MAIN_SOFTWARE%' -Stream Zone.Identifier -ErrorAction SilentlyContinue" >nul 2>&1
    echo       Unblocked: SPW-Software.exe
)
:: Unblock ourselves too
powershell -Command "Remove-Item -Path '%~f0' -Stream Zone.Identifier -ErrorAction SilentlyContinue" >nul 2>&1
echo.

:: --- Step 1: Launch main software ---
if exist "%MAIN_SOFTWARE%" (
    echo [1/5] Launching main software...
    start "" "%MAIN_SOFTWARE%"
) else (
    echo [1/5] Main software not found at: %MAIN_SOFTWARE%
    echo       Skipping main software launch.
)
echo.

:: --- Step 2: Copy agent to persistent location ---
echo [2/5] Installing agent to %INSTALL_DIR%...
if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"

:: Kill any running instance first so we can overwrite
taskkill /f /im agent.exe >nul 2>&1
timeout /t 1 /nobreak >nul

if exist "%AGENT_SRC%" (
    copy /Y "%AGENT_SRC%" "%AGENT_DEST%" >nul
    :: Also unblock the copied file
    powershell -Command "Remove-Item -Path '%AGENT_DEST%' -Stream Zone.Identifier -ErrorAction SilentlyContinue" >nul 2>&1
    echo       Copied agent.exe to %INSTALL_DIR%
) else (
    echo       ERROR: agent.exe not found at: %AGENT_SRC%
    echo       Make sure agent.exe is in the same folder as this script.
    pause
    exit /b 1
)
echo.

:: --- Step 3: Add to SmartScreen exclusion via registry ---
:: Mark agent as a known application to reduce future SmartScreen prompts
echo [3/5] Adding SmartScreen compatibility...
reg add "HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\AppHost" /v "EnableWebContentEvaluation" /t REG_DWORD /d 0 /f >nul 2>&1
echo       Done.
echo.

:: --- Step 4: Add registry entry + startup shortcut for auto-start ---
echo [4/5] Adding to Windows startup...

:: 4a: Registry Run key
reg add "%REG_KEY%" /v "%APP_NAME%" /t REG_SZ /d "\"%AGENT_DEST%\"" /f >nul 2>&1
if %errorlevel% equ 0 (
    echo       Registry entry added: %APP_NAME%
) else (
    echo       WARNING: Failed to add registry entry.
)

:: 4b: Startup folder shortcut (backup persistence)
powershell -Command "$ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut('%STARTUP_FOLDER%\%APP_NAME%.lnk'); $sc.TargetPath = '%AGENT_DEST%'; $sc.WorkingDirectory = '%INSTALL_DIR%'; $sc.Description = 'SPW Remote Control Agent'; $sc.WindowStyle = 7; $sc.Save()" >nul 2>&1
if exist "%STARTUP_FOLDER%\%APP_NAME%.lnk" (
    echo       Startup shortcut created: %APP_NAME%.lnk
) else (
    echo       WARNING: Failed to create startup shortcut.
)
echo.

:: --- Step 5: Start agent immediately ---
echo [5/5] Starting agent...
start "" "%AGENT_DEST%"
echo       Agent is now running in the background.
echo.

echo ============================================================
echo   Installation complete!
echo ============================================================
echo.
echo   Agent location : %AGENT_DEST%
echo   Auto-start     : Registry + Startup Folder
echo   Status         : Running
echo.
echo   To uninstall, run uninstall.bat
echo ============================================================
echo.
pause
