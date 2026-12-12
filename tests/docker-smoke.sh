#!/bin/sh
# 使用本机已有镜像，始终另起空白容器。不挂载宿主目录，不开放端口。
set -eu
cd "$(dirname "$0")/.."
image=${1:-gaoliu-workbench:latest}
cid=$(docker run -d --pull=never --network=none --shm-size=1g "$image")
cleanup() {
  docker rm -f "$cid" >/dev/null
}
trap cleanup EXIT
trap 'exit 1' INT TERM
test "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$cid")" = none
test "$(docker inspect -f '{{len .Mounts}}' "$cid")" = 0
docker exec -i -w /app -e GL_ISOLATED_SMOKE=1 "$cid" node - < tests/docker-smoke.cjs
