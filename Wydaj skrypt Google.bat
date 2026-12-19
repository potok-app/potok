@echo off
rem Wydaje nowa wersje skryptu Google (clasp). Opis: narzedzia\wydaj-skrypt.js
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Brak Node.js. Zainstaluj wersje LTS z https://nodejs.org i uruchom ponownie. & pause & exit /b 1)
node narzedzia\wydaj-skrypt.js wydaj
pause
