@echo off
setlocal
cd /d "%~dp0"

set "PORT=8765"
set "URL=http://127.0.0.1:%PORT%/"
set "PID_FILE=%~dp0.server.pid"

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python was not found in PATH. Please install Python 3 to run the local server.
    pause
    exit /b 1
)

if not exist "data\wallpapers.json" (
    echo Building wallpaper catalog...
    python scripts\build_catalog.py
)

netstat -ano | findstr /R /C:":%PORT% .*LISTENING" >nul 2>nul
if %errorlevel%==0 (
    echo Server is already running on %URL%
) else (
    echo Starting Aesthetic Wallpapers server on %URL%...
    powershell -NoProfile -Command "$p = Start-Process -FilePath 'python' -ArgumentList 'scripts\server.py','%PORT%' -WorkingDirectory '%~dp0' -WindowStyle Hidden -PassThru; $p.Id | Out-File -FilePath '.server.pid' -Encoding ascii"
    timeout /t 1 /nobreak >nul 2>nul || ping 127.0.0.1 -n 2 >nul
)

echo Opening %URL% in your browser...
start "" "%URL%"
exit /b 0
