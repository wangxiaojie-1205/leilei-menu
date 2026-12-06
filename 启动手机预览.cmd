@echo off
setlocal
pushd "%~dp0" || exit /b 1
python scripts\preview.py %*
set "result=%errorlevel%"
popd
if not "%result%"=="0" if "%~1"=="" pause
exit /b %result%
