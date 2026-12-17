@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "PORT=8765"
set "PID_FILE=%~dp0.server.pid"
set "STOPPED=0"

if exist "%PID_FILE%" (
    set /p SERVER_PID=<"%PID_FILE%"
    if defined SERVER_PID (
        taskkill /PID !SERVER_PID! /F >nul 2>nul
        if !errorlevel!==0 (
            echo Stopped Aesthetic Wallpapers server ^(PID !SERVER_PID!^).
            set "STOPPED=1"
        )
    )
    del /f /q "%PID_FILE%" >nul 2>nul
)

for /f "tokens=5" %%P in ('netstat -ano ^| findstr /R /C:":%PORT% .*LISTENING"') do (
    if not "%%P"=="0" (
        taskkill /PID %%P /F >nul 2>nul
        if !errorlevel!==0 (
            echo Stopped process listening on port %PORT% ^(PID %%P^).
            set "STOPPED=1"
        )
    )
)

if "%STOPPED%"=="0" (
    echo No running server found on port %PORT%.
)

timeout /t 2 /nobreak >nul 2>nul || ping 127.0.0.1 -n 3 >nul
exit /b 0
