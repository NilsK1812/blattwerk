#!/bin/sh
set -e
to=/etc/apparmor.d/blattwerk-prototype
if [ "$1" != upgrade ] && [ -e "$to" ]; then
  apparmor_parser --remove "$to" >/dev/null 2>&1 || true
  rm -f "$to"
fi
