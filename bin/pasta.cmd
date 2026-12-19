@echo off
bun --no-env-file --config=NUL "%~dp0..\src\main.ts" %*
