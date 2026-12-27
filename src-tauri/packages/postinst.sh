#!/bin/sh
set -e
from=/usr/share/blattwerk-prototype/apparmor
to=/etc/apparmor.d/blattwerk-prototype
# Older systems do not know this kind of rule and do not need it.
if [ "$1" = configure ] && [ -d /etc/apparmor.d ] && command -v apparmor_parser >/dev/null && apparmor_parser --skip-kernel-load --skip-cache "$from" >/dev/null 2>&1; then
  cp "$from" "$to"
  # In a container there may be no kernel to tell. The app then says itself that it can not start.
  apparmor_parser --replace --write-cache --skip-bad-cache "$to" || echo "The rule for Blattwerk could not be loaded. It will be after the next start of this computer." >&2
fi
