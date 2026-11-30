@echo off
setlocal
cd /d "%~dp0"
start "PadLab server" /min node server.mjs
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8765"
echo PadLab opened in your default browser.
echo To stop the local server, close the minimized "PadLab server" window.
endlocal
