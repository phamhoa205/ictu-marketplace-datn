@echo off
setlocal
title ICTU Marketplace - Blockchain System

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
cd /d "%ROOT_DIR%"

echo ==========================================
echo   ICTU MARKETPLACE - BLOCKCHAIN SYSTEM
echo ==========================================

echo.
echo [1/5] Starting Hardhat Node...
start "Hardhat Node" cmd /k "cd /d "%ROOT_DIR%" && npx hardhat node"

echo Waiting for Hardhat Node...
timeout /t 10 /nobreak >nul

echo.
echo [2/5] Deploying smart contracts...
call npx hardhat run scripts/deployMarketplace.ts --network localhost

if errorlevel 1 (
    echo ERROR: Deploy contracts failed!
    pause
    exit /b 1
)

echo.
echo [3/5] Starting Backend...
start "ICTU Backend" cmd /k "cd /d "%ROOT_DIR%\backend" && node server.js"

echo.
echo [4/5] Starting Web Portal...
start "ICTU Web Portal" cmd /k "cd /d "%ROOT_DIR%\web" && python -m http.server 5500"

echo.
echo ==========================================
echo All startup commands have been sent.
echo Login:   http://localhost:5500/login.html
echo Admin:   http://localhost:5500/index.html
echo Teacher: http://localhost:5500/teacher.html
echo Student: http://localhost:5500/student.html
echo ==========================================
pause
