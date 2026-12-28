@echo off
rem AeroCast one-click start (Windows): starts the backend (port 5000) and the website (port 5500)
rem in their own windows, then opens the site. Close those windows to stop AeroCast.
rem The first time, it offers to set up the backend's Python environment (aerocast-backend\venv).
rem A part that is already running (e.g. VS Code's Live Server) is reused, not started twice.
setlocal

rem The backend's port is fixed in app.py, and the backend only accepts pages
rem served from port 5500 (FRONTEND_ORIGIN in .env), so change these together.
set "API_PORT=5000"
set "WEB_PORT=5500"

set "ROOT=%~dp0"
set "BACKEND=%ROOT%aerocast-backend"
set "SITE=%ROOT%aerocast-frontend"
set "VENV=%BACKEND%\venv"
set "API_URL=http://127.0.0.1:%API_PORT%"
set "WEB_URL=http://127.0.0.1:%WEB_PORT%"
set "FAILED_FLAG=%TEMP%\aerocast-backend-failed.flag"
set "STARTED_API="
set "STARTED_WEB="

echo.
echo Starting AeroCast...
echo.

if not exist "%SITE%\index.html" goto :no_site
where curl.exe >nul 2>nul || goto :no_curl
call :venv_ready || goto :setup

:start_parts
if not exist "%BACKEND%\.env" (
    echo Note: aerocast-backend\.env is missing, so live data and AeroBot's AI
    echo answers won't work. See aerocast-backend\README.md.
    echo.
)

rem Backend (Flask API)
call :http_status "%API_URL%/api/health"
if "%STATUS%"=="200" (
    echo Backend:  already running on port %API_PORT%.
    goto :website
)
call :port_in_use %API_PORT% && goto :api_port_taken
if exist "%FAILED_FLAG%" del "%FAILED_FLAG%"
echo Backend:  starting in the "AeroCast backend" window...
start "AeroCast backend" /D "%BACKEND%" cmd /k "echo Close this window to stop the AeroCast backend.& echo.& venv\Scripts\python.exe app.py || type nul > "%FAILED_FLAG%""
set "STARTED_API=1"

:website
rem Website (static pages)
call :http_status "%WEB_URL%/js/config.js"
if "%STATUS%"=="200" (
    set "SITE_URL=%WEB_URL%/"
    echo Website:  already running on port %WEB_PORT%.
    goto :wait_backend
)
rem VS Code's Live Server serves the whole project folder, so the site is in a subfolder.
call :http_status "%WEB_URL%/aerocast-frontend/js/config.js"
if "%STATUS%"=="200" (
    set "SITE_URL=%WEB_URL%/aerocast-frontend/"
    echo Website:  already running on port %WEB_PORT%, from VS Code's Live Server.
    goto :wait_backend
)
call :port_in_use %WEB_PORT% && goto :web_port_taken
echo Website:  starting in the "AeroCast website" window...
start "AeroCast website" /D "%SITE%" cmd /k "echo Close this window to stop the AeroCast website.& echo.& ..\aerocast-backend\venv\Scripts\python.exe -m http.server %WEB_PORT% --bind 127.0.0.1"
set "SITE_URL=%WEB_URL%/"
set "STARTED_WEB=1"

:wait_backend
rem Wait for the backend (loading the models and data takes a while)
set /a WAITED=0
:wait_backend_loop
call :http_status "%API_URL%/api/health"
if "%STATUS%"=="200" goto :wait_site
if exist "%FAILED_FLAG%" goto :backend_failed
if %WAITED% geq 180 goto :backend_slow
if %WAITED%==0 <nul set /p "=Waiting for the backend to load"
<nul set /p "=."
set /a WAITED+=1
ping -n 2 127.0.0.1 >nul
goto :wait_backend_loop

:wait_site
if %WAITED% gtr 0 echo.
if defined STARTED_API echo Backend:  ready.
set /a WAITED=0
:wait_site_loop
call :http_status "%SITE_URL%js/config.js"
if "%STATUS%"=="200" goto :open_site
if %WAITED% geq 20 goto :site_failed
set /a WAITED+=1
ping -n 2 127.0.0.1 >nul
goto :wait_site_loop

:open_site
if defined STARTED_WEB echo Website:  ready.
echo.
echo AeroCast is running at %SITE_URL%
start "" "%SITE_URL%"
if defined STARTED_API echo To stop the backend, close the "AeroCast backend" window.
if defined STARTED_WEB echo To stop the website, close the "AeroCast website" window.
rem Leave the message on screen for a few seconds, then close this launcher.
ping -n 6 127.0.0.1 >nul
exit /b 0

rem First run: set up the backend's Python environment
:setup
if exist "%VENV%\" (
    echo The backend's Python environment, aerocast-backend\venv, doesn't work on this
    echo computer. This happens when it was copied from another computer or its set-up
    echo didn't finish. Setting it up again replaces that folder.
) else (
    echo AeroCast needs a one-time set-up on this computer: a Python environment for the
    echo backend in aerocast-backend\venv, with the libraries listed in requirements.txt.
)
echo.
call :find_python
if not defined PY goto :no_python
call :path_fits || goto :path_too_long
%PY% -c "import sys; print('Found Python', sys.version.split()[0], 'at', sys.executable)"
echo The set-up downloads about 90 MB, uses about 400 MB of disk space and takes a few minutes.
echo.
choice /c YN /m "Set it up now"
if %errorlevel% neq 1 goto :setup_declined
echo.
echo Creating the Python environment...
%PY% -m venv --clear "%VENV%" || goto :setup_failed
echo Installing the libraries...
"%VENV%\Scripts\python.exe" -m pip install --disable-pip-version-check -r "%BACKEND%\requirements.txt" || goto :setup_failed
call :venv_ready || goto :setup_failed
echo.
echo Set-up finished.
echo.
goto :start_parts

rem Errors
:no_python
echo Can't find Python 3.12 on this computer. The backend needs it, because it is the
echo version AeroCast was built and tested with. Install it from
echo   https://www.python.org/downloads/release/python-31210/
echo or, if you use Python's install manager, run: py install 3.12
echo Then run this again.
goto :failed

:path_too_long
echo This folder's path is too long for the set-up. Some library files sit deep inside
echo aerocast-backend\venv, and Windows can't load them from a path longer than 260
echo characters. Move the aerocast folder to a shorter path, such as C:\aerocast, then
echo run this again.
goto :failed

:setup_declined
echo.
echo AeroCast can't start without it. Run this again when you're ready to set it up,
echo or set it up by hand as "Running it on Windows" in README.md explains.
goto :failed

:setup_failed
echo.
echo The set-up didn't finish, and the messages above say why. It needs an internet
echo connection to download the libraries. If they mention Windows Long Path support,
echo move the aerocast folder to a shorter path, such as C:\aerocast. Then run this again.
goto :failed

:no_site
echo Can't find the website files in %SITE%
goto :failed

:no_curl
echo This needs curl.exe, which comes with Windows 10 version 1803 and later.
goto :failed

:api_port_taken
echo Port %API_PORT% is already used by another program, so the backend can't start.
echo Close that program, then run this again.
goto :failed

:web_port_taken
echo Port %WEB_PORT% is already used by another program, so the website can't start.
echo If VS Code's Live Server is on for another folder, turn it off by clicking
echo "Port : %WEB_PORT%" in VS Code's status bar, then run this again.
goto :failed

:backend_failed
echo.
echo The backend stopped with an error. Read the "AeroCast backend" window to see why.
goto :failed

:backend_slow
echo.
echo The backend hasn't answered after 3 minutes. Check the "AeroCast backend" window.
goto :failed

:site_failed
echo The website didn't start. Check the "AeroCast website" window.
goto :failed

:failed
echo.
pause
exit /b 1

rem Helpers
:http_status
rem Sets STATUS to the HTTP status code that URL %1 answers with, or 000 if none.
set "STATUS=000"
for /f %%c in ('curl.exe -s -o nul --noproxy "*" --max-time 3 -w "%%{http_code}" "%~1"') do set "STATUS=%%c"
exit /b 0

:port_in_use
rem Succeeds if a program is listening on TCP port %1.
netstat -an | findstr /c:":%~1 " | findstr /c:"LISTENING" >nul
exit /b %errorlevel%

:venv_ready
rem Succeeds if the backend's Python environment runs on this computer and pip has finished
rem installing the libraries app.py needs (pip writes a library's RECORD file when it is done).
"%VENV%\Scripts\python.exe" -c "import sys; from importlib.metadata import distribution as d; [d(n).read_text('RECORD') or sys.exit(1) for n in ('flask', 'flask-cors', 'python-dotenv', 'requests', 'numpy', 'pandas', 'scikit-learn', 'scipy', 'joblib', 'anthropic', 'sqlalchemy')]" <nul >nul 2>nul
exit /b %errorlevel%

:path_fits
rem Succeeds if the venv's path leaves room under Windows' 260-character limit for the deepest
rem DLL (111 characters inside the venv), which must fit even when long paths are turned on,
rem and, when they are off, for the deepest library file (141 characters).
%PY% -c "import sys, winreg as w; k = w.OpenKey(w.HKEY_LOCAL_MACHINE, r'SYSTEM\CurrentControlSet\Control\FileSystem'); on = dict(w.EnumValue(k, i)[:2] for i in range(w.QueryInfoKey(k)[1])).get('LongPathsEnabled'); n = len(sys.argv[1]); sys.exit(n + 112 > 259 or (on != 1 and n + 142 > 259))" "%VENV%" <nul >nul 2>nul
exit /b %errorlevel%

:find_python
rem Sets PY to a command that runs Python 3.12, or leaves it empty if there is none.
set "PY="
call :try_python py -3.12
if not defined PY call :try_python python3.12
if not defined PY call :try_python python
if not defined PY call :try_python "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not defined PY call :try_python "%LOCALAPPDATA%\Python\pythoncore-3.12-64\python.exe"
if not defined PY call :try_python "%ProgramFiles%\Python312\python.exe"
exit /b 0

:try_python
rem Sets PY to the command %* if it runs Python 3.12.
%* -c "import sys; sys.exit(sys.version_info[:2] != (3, 12))" <nul >nul 2>nul && set "PY=%*"
exit /b 0
