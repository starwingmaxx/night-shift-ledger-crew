#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(dirname -- "$SCRIPT_DIR")
cd "$ROOT_DIR"

if [ ! -f runs/night-run.pid ]; then
  echo "runs/night-run.pid not found" >&2
  exit 1
fi

PID=$(tr -d '[:space:]' < runs/night-run.pid)
if [ -z "$PID" ]; then
  echo "runs/night-run.pid is empty" >&2
  exit 1
fi

echo "$(date -u +%Y-%m-%dT%H:%M:%S+00:00) PLUG PULLED pid=$PID" >> runs/plug-events.log
kill "$PID"
sleep 3

ARGS=""
if [ -f runs/night-run.args ]; then
  ARGS=$(cat runs/night-run.args)
fi

nohup npx tsx night-run.ts $ARGS >> runs/night-run.stdout.log 2>&1 &
NEW_PID=$!
echo "$(date -u +%Y-%m-%dT%H:%M:%S+00:00) RESTARTED pid=$NEW_PID args=$ARGS" >> runs/plug-events.log

echo "Plug pulled (killed pid $PID) and night-run restarted (pid $NEW_PID). Check runs/state.json and runs/night-run.log to see completed cycles skipped on resume."
