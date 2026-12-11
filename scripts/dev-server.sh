#!/bin/bash
set -euo pipefail
exec python3 -m http.server "${PORT:-4173}" --bind 127.0.0.1 --directory "$(dirname "$0")/../web"
