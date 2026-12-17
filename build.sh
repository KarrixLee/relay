#!/bin/sh
set -e
./node_modules/.bin/esbuild relay.js --bundle --minify --outfile=game/main.js
