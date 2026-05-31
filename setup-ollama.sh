#!/bin/bash

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${GREEN}╔════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║   Customs Advisory RAG - Ollama Setup Script   ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════════════╝${NC}"
echo ""

# Check if Docker is installed
if ! command -v docker &> /dev/null; then
    echo -e "${RED}❌ Docker is not installed. Please install Docker first.${NC}"
    exit 1
fi

# Check if Docker Compose is installed
if ! command -v docker-compose &> /dev/null; then
    echo -e "${RED}❌ Docker Compose is not installed. Please install it first.${NC}"
    exit 1
fi

# Check if pnpm is installed
if ! command -v pnpm &> /dev/null; then
    echo -e "${YELLOW}⚠️  pnpm is not installed. Attempting to use npm instead...${NC}"
    PKG_MANAGER="npm"
else
    PKG_MANAGER="pnpm"
fi

echo -e "${YELLOW}📦 Step 1: Starting Docker services...${NC}"
docker-compose up -d
sleep 5

if [ $? -ne 0 ]; then
    echo -e "${RED}❌ Failed to start Docker services${NC}"
    exit 1
fi

echo -e "${GREEN}✅ Docker services started${NC}"
echo ""

echo -e "${YELLOW}📥 Step 2: Pulling Ollama models...${NC}"
echo -e "${YELLOW}   - Pulling nomic-embed-text (embedding model)...${NC}"
docker exec customs_ollama ollama pull nomic-embed-text

echo -e "${YELLOW}   - Pulling mistral (chat model)...${NC}"
docker exec customs_ollama ollama pull mistral

echo -e "${GREEN}✅ Models pulled successfully${NC}"
echo ""

echo -e "${YELLOW}📋 Step 3: Verifying Ollama models...${NC}"
docker exec customs_ollama ollama list
echo ""

echo -e "${YELLOW}📚 Step 4: Installing Node dependencies...${NC}"
$PKG_MANAGER install

if [ $? -ne 0 ]; then
    echo -e "${RED}❌ Failed to install dependencies${NC}"
    exit 1
fi

echo -e "${GREEN}✅ Dependencies installed${NC}"
echo ""

echo -e "${GREEN}╔════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║          ✅ Setup Complete!                   ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════════════╝${NC}"
echo ""
echo -e "${YELLOW}Next steps:${NC}"
echo -e "  1. Create .env file from .env.example:"
echo -e "     ${GREEN}cp .env.example .env${NC}"
echo ""
echo -e "  2. Start the development server:"
echo -e "     ${GREEN}$PKG_MANAGER dev${NC}"
echo ""
echo -e "  3. Verify services are running:"
echo -e "     - Ollama: http://localhost:11434"
echo -e "     - Qdrant: http://localhost:6333"
echo -e "     - MongoDB: localhost:27017"
echo ""
echo -e "${YELLOW}Services running in Docker:${NC}"
docker-compose ps
echo ""
echo -e "${YELLOW}For more details, see OLLAMA_SETUP.md${NC}"
