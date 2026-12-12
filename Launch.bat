@echo off
rem Starts Hex Map Maker: the server runs in this window and the page opens in your browser.
rem   Launch.bat                -> the Battlemap
rem   Launch.bat Map_maker.py   -> the Map Maker
rem "Make desktop shortcuts.bat" puts one icon for each on your desktop.
cd /d "%~dp0"
set "APP=%~1"
if "%APP%"=="" set "APP=Battlemap.py"
title Hex Map Maker server

set "PY="
where python >nul 2>nul && set "PY=python"
if not defined PY where py >nul 2>nul && set "PY=py -3"
if not defined PY (
    echo Python was not found on this computer.
    echo Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
    pause
    exit /b 1
)

%PY% "%APP%"
rem keep the window open if something went wrong, so the message can be read
if errorlevel 1 pause
