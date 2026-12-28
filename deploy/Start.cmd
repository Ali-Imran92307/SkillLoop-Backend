@echo off
cd /d "%~dp0"
if exist ".images\release.json" (
  powershell.exe -NoProfile -File "%~dp0Deploy.ps1" -Mode Offline
) else (
  powershell.exe -NoProfile -File "%~dp0Deploy.ps1" -Mode Delivery
)
if errorlevel 1 echo Deployment stopped. Check Docker Desktop and the error above.
pause
