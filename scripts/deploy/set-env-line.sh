#!/usr/bin/env bash
#
# Sets NAME=value in an env file, with the value read from stdin so it never
# shows in a process list or in the deploy log. Used by remote-deploy.sh.
#
# Usage: printf '%s\n' "$value" | set-env-line.sh <NAME> <file>
# Prints "changed" or "unchanged"; an empty value keeps the line as it is.

set -euo pipefail

name="$1"
file="$2"
IFS= read -r value || true

current=""
while IFS= read -r line || [[ -n "$line" ]]; do
  if [[ "$line" == "$name="* ]]; then current="${line#*=}"; fi
done <"$file"

if [[ -z "$value" || "$value" == "$current" ]]; then
  echo unchanged
  exit 0
fi

others="$(grep -v "^$name=" "$file" || [[ $? == 1 ]])"
tmp="$(mktemp "$file.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
cp -p "$file" "$tmp" # keeps owner and mode
printf '%s\n%s=%s\n' "$others" "$name" "$value" >"$tmp"
mv "$tmp" "$file"
echo changed
