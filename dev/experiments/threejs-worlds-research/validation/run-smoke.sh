#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
image=mcr.microsoft.com/playwright:v1.56.1-noble
docker image inspect "$image" >/dev/null
container=$(docker create --network "${WORLD_QA_NETWORK:-bridge}" --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --memory 4g --cpus 2 --pids-limit 256 --shm-size 1g --env HOME=/tmp --env "WORLD_QA_SCENES=${WORLD_QA_SCENES:-}" --env "WORLD_QA_NETWORK=${WORLD_QA_NETWORK:-bridge}" --workdir /tmp/world-qa "$image" node verify.cjs)
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT
docker cp validation/. "$container:/tmp/world-qa"
status=0
docker start -a "$container" > logs/runtime-smoke-online.log 2>&1 || status=$?
mkdir -p reports/runtime-results-online
docker cp "$container:/tmp/world-results/." reports/runtime-results-online/ || true
cat logs/runtime-smoke-online.log
exit "$status"
