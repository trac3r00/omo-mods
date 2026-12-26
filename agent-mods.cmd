@echo off
where bun.exe >nul 2>&1
if errorlevel 1 (
  node.exe "%~dp0agent-mods.mjs" %*
) else (
  bun.exe "%~dp0agent-mods.mjs" %*
)
exit /b %errorlevel%
