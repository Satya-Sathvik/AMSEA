@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo [AMSEA] First run: creating virtual environment and installing dependencies...
  py -3 -m venv .venv 2>nul || python -m venv .venv
  ".venv\Scripts\python.exe" -m pip install -q -r requirements.txt
)
".venv\Scripts\python.exe" server.py %*
pause
