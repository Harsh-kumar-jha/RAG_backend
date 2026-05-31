@echo off
REM Colors don't work well in Windows CMD, so we'll use simple output
cls

echo.
echo ================================================
echo  Customs Advisory RAG - Ollama Setup Script
echo ================================================
echo.

REM Check if Docker is installed
docker --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Docker is not installed or not in PATH
    echo Please install Docker from https://www.docker.com/
    exit /b 1
)

REM Check if Docker Compose is installed
docker-compose --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Docker Compose is not installed
    echo Please install Docker Desktop which includes Docker Compose
    exit /b 1
)

REM Check if pnpm is installed, fall back to npm
pnpm --version >nul 2>&1
if errorlevel 1 (
    set PKG_MANAGER=npm
) else (
    set PKG_MANAGER=pnpm
)

echo.
echo [1/5] Starting Docker services...
docker-compose up -d
timeout /t 5 /nobreak
if errorlevel 1 (
    echo ERROR: Failed to start Docker services
    exit /b 1
)
echo OK: Docker services started
echo.

echo [2/5] Pulling Ollama embedding model (nomic-embed-text)...
docker exec customs_ollama ollama pull nomic-embed-text
if errorlevel 1 (
    echo ERROR: Failed to pull embedding model
    exit /b 1
)
echo.

echo [3/5] Pulling Ollama chat model (mistral)...
docker exec customs_ollama ollama pull mistral
if errorlevel 1 (
    echo ERROR: Failed to pull mistral chat model
    exit /b 1
)
echo.

echo [4/5] Verifying Ollama models...
docker exec customs_ollama ollama list
echo.

echo [5/5] Installing Node dependencies...
call %PKG_MANAGER% install
if errorlevel 1 (
    echo ERROR: Failed to install dependencies
    exit /b 1
)
echo.

echo.
echo ================================================
echo  Setup Complete!
echo ================================================
echo.
echo Next steps:
echo   1. Create .env file from .env.example:
echo      copy .env.example .env
echo.
echo   2. Start the development server:
echo      %PKG_MANAGER% dev
echo.
echo   3. Verify services are running:
echo      - Ollama: http://localhost:11434
echo      - Qdrant: http://localhost:6333 (UI: http://localhost:6334)
echo      - MongoDB: localhost:27017
echo.
echo Services currently running:
docker-compose ps
echo.
echo For more details, see OLLAMA_SETUP.md
echo.
pause
