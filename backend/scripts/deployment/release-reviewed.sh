#!/bin/sh
# Run only an already reviewed, prepared release; never source the production env.
set -eu
umask 077
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec python3 "$script_dir/release-reviewed.py" "$@"
