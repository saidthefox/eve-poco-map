#!/bin/bash

echo "╔══════════════════════════════════════════════════════════════════╗"
echo "║                    EVE POCO Map Setup                            ║"
echo "╚══════════════════════════════════════════════════════════════════╝"
echo ""

# Check for Node.js
if ! command -v node &> /dev/null; then
    echo "❌ Node.js is not installed!"
    echo "   Please install Node.js 18+ from https://nodejs.org/"
    exit 1
fi

NODE_VERSION=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
    echo "⚠️  Node.js version $NODE_VERSION detected. Version 18+ recommended."
fi

echo "✓ Node.js $(node -v) detected"
echo ""

# Install dependencies
echo "📦 Installing server dependencies..."
npm install

echo ""
echo "📦 Installing client dependencies..."
cd client
npm install
cd ..

echo ""
echo "✓ Dependencies installed!"
echo ""

# Create data directory
mkdir -p server/data

# Check if universe data exists
if [ -f "server/data/empire_universe.json" ]; then
    echo "✓ Universe data already cached"
else
    echo "⚠️  Universe data not found. You have two options:"
    echo ""
    echo "   Option 1: Fetch from ESI (takes 10-15 minutes)"
    echo "   Run: npm run fetch-data"
    echo ""
    echo "   Option 2: Start the app and let it fetch on demand"
    echo "   Run: npm run dev"
    echo ""
fi

echo ""
echo "╔══════════════════════════════════════════════════════════════════╗"
echo "║                    Setup Complete!                               ║"
echo "╠══════════════════════════════════════════════════════════════════╣"
echo "║                                                                  ║"
echo "║  To start the application:                                       ║"
echo "║                                                                  ║"
echo "║    npm run dev                                                   ║"
echo "║                                                                  ║"
echo "║  Then open: http://localhost:3000                                ║"
echo "║                                                                  ║"
echo "║  To pre-fetch universe data (optional but recommended):          ║"
echo "║                                                                  ║"
echo "║    npm run fetch-data                                            ║"
echo "║                                                                  ║"
echo "╚══════════════════════════════════════════════════════════════════╝"
