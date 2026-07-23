@echo off
cd /d "%~dp0"

if not exist node_modules (
  echo [start-dev] node_modules가 없어 npm install을 먼저 실행합니다...
  call npm install
  if errorlevel 1 (
    echo [start-dev] npm install 실패. 창을 닫지 말고 오류 내용을 확인하세요.
    pause
    exit /b 1
  )
)

echo [start-dev] 개발 서버를 시작합니다... (종료하려면 이 창에서 Ctrl+C)
call npm run dev

pause
