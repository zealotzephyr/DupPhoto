#!/bin/bash
set -e
cd "$(dirname "$0")"
if ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] Node.js / npm not found. Please install Node.js from https://nodejs.org"
  exit 1
fi
echo "Installing macOS dependencies..."
npm install
echo "Running tests..."
npm test
echo "Building macOS .dmg (Apple Silicon & Intel)..."
npm run dist:mac
echo "Done! Opening dist folder..."
open dist
