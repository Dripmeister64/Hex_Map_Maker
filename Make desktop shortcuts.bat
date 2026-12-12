@echo off
rem Puts "Lancer Battlemap" and "Lancer Map Maker" icons on your desktop.
rem They start this copy of Hex Map Maker. Run it again if you move the folder.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$dir = (Get-Location).Path;" ^
  "$desk = [Environment]::GetFolderPath('Desktop');" ^
  "$shell = New-Object -ComObject WScript.Shell;" ^
  "foreach ($s in @(@('Lancer Battlemap', 'Battlemap.py', 'battlemap.ico'), @('Lancer Map Maker', 'Map_maker.py', 'mapmaker.ico'))) {" ^
  "  $lnk = $shell.CreateShortcut((Join-Path $desk ($s[0] + '.lnk')));" ^
  "  $lnk.TargetPath = Join-Path $dir 'Launch.bat';" ^
  "  $lnk.Arguments = $s[1];" ^
  "  $lnk.WorkingDirectory = $dir;" ^
  "  $lnk.IconLocation = (Join-Path $dir $s[2]) + ',0';" ^
  "  $lnk.Description = 'Starts the Hex Map Maker server and opens ' + $s[0];" ^
  "  $lnk.Save();" ^
  "  Write-Host ('Made ' + $s[0] + ' on the desktop') }"
pause
