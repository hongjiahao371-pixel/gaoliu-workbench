#!/usr/bin/env bash
# 仅供本仓库 main 工作流调用。登录信息仅在发布步骤内使用。
set -euo pipefail
stop() { echo "$1" >&2; exit 1; }
[[ ${GITHUB_ACTIONS:-} == true && $GITHUB_REF == refs/heads/main ]] || stop "工作流来源、仓库状态或镜像版本不符合发布条件"
[[ $GITHUB_EVENT_NAME == push || $GITHUB_EVENT_NAME == workflow_dispatch ]] || stop "仅允许 main 推送或手动触发"
[[ $GITHUB_REPOSITORY == hongjiahao371-pixel/gaoliu-workbench ]] || stop "工作流来源、仓库状态或镜像版本不符合发布条件"
[[ $IMAGE == "ghcr.io/$GITHUB_REPOSITORY" && $GITHUB_SHA =~ ^[0-9a-f]{40}$ ]] || stop "工作流来源、仓库状态或镜像版本不符合发布条件"
[[ $DOCKER_CONFIG == "$RUNNER_TEMP/gaoliu-registry" && -n $RUNNER_TEMP ]] || stop "工作流来源、仓库状态或镜像版本不符合发布条件"
[[ $VERSION == "$(node scripts/image-version.cjs)" ]] || stop "工作流来源、仓库状态或镜像版本不符合发布条件"
[[ $(docker image inspect "$CANDIDATE" -f '{{index .Config.Labels "org.opencontainers.image.revision"}}') == "$GITHUB_SHA" ]] || stop "工作流来源、仓库状态或镜像版本不符合发布条件"

check_head() {
  local current
  current=$(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha)
  if [[ $GITHUB_SHA != "$current" ]]; then
    echo "main 已更新，跳过旧提交的发布。"
    exit 0
  fi
}
check_head
[[ $(gh api "repos/$GITHUB_REPOSITORY" --jq .visibility) == public ]] || stop "仅允许从公开的主仓库发布"
umask 077
mkdir -p "$DOCKER_CONFIG"
trap 'rm -f "$DOCKER_CONFIG/config.json"' EXIT
package_url="$GITHUB_API_URL/users/${GITHUB_REPOSITORY%/*}/packages/container/${GITHUB_REPOSITORY#*/}"
check_package() {
  local code
  code=$(curl -sS --retry 2 --max-time 20 --output "$RUNNER_TEMP/package.json" -w '%{http_code}' \
    -H "Authorization: Bearer $GH_TOKEN" -H 'Accept: application/vnd.github+json' "$package_url")
  if [[ $code == 200 ]]; then
    jq -c '{name,visibility,owner:.owner.login,repository:.repository.full_name}' "$RUNNER_TEMP/package.json"
  fi
  if [[ $code != 200 ]] || ! jq -e --arg repo "$GITHUB_REPOSITORY" \
    '.visibility == "public" and .package_type == "container" and
     ((.owner.login + "/" + .name) | ascii_downcase) == $repo and
     (.repository == null or (.repository.full_name | ascii_downcase) == $repo)' "$RUNNER_TEMP/package.json" >/dev/null; then
    echo "无法确认本仓库的 GHCR 包已公开 (HTTP $code)，请检查软件包的可见性和 Actions 访问权限。" >&2
    return 1
  fi
}
check_package
printf '%s' "$GH_TOKEN" | docker login ghcr.io --username "$GITHUB_ACTOR" --password-stdin
publish_tag() {
  local ref="$IMAGE:$1" got
  docker tag "$CANDIDATE" "$ref"
  docker push "$ref" | tee "$RUNNER_TEMP/gaoliu-push.log"
  got=$(awk '/digest: sha256:/{print $3}' "$RUNNER_TEMP/gaoliu-push.log")
  [[ $got =~ ^sha256:[0-9a-f]{64}$ && $got == "${digest:-$got}" ]] || stop "镜像标签的摘要缺失或不一致，停止发布"
  digest=$got
}
commit_tag="sha-${GITHUB_SHA:0:12}"
publish_tag "$commit_tag"
for n in {1..6}; do
  if check_package; then break; fi
  if [[ $n == 6 ]]; then exit 1; fi
  sleep 5
done
echo "已确认 $IMAGE 是公开容器包。"
# 先匿名拉取提交对应的摘要，成功后才更新版本号和 latest。
anonymous_config=$(mktemp -d)
printf '{"auths":{}}\n' > "$anonymous_config/config.json"
docker --config "$anonymous_config" pull --platform linux/amd64 "$IMAGE@$digest"
[[ $(docker image inspect "$IMAGE@$digest" -f '{{index .Config.Labels "org.opencontainers.image.source"}}') == "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" ]] || stop "镜像来源不符"
remote_id=$(docker image inspect "$IMAGE@$digest" -f '{{.Id}}')
candidate_id=$(docker image inspect "$CANDIDATE" -f '{{.Id}}')
[[ -n $remote_id && $remote_id == "$candidate_id" ]] || stop "远端镜像与测试镜像不一致"
check_head
publish_tag "$VERSION"
publish_tag latest
echo "GHCR_DIGEST=$digest"
echo "digest=$digest" >> "$GITHUB_OUTPUT"
echo "version=$VERSION" >> "$GITHUB_OUTPUT"
printf '### 稿流工作台 %s\n\n`%s` · linux/amd64 · public\n\n`%s` · `%s` · `latest`\n\n`%s@%s`\n' \
  "$VERSION" "$IMAGE" "$VERSION" "$commit_tag" "$IMAGE" "$digest" >> "$GITHUB_STEP_SUMMARY"
