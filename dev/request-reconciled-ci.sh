# Called only after a successful fast-forward; no new credential or permission.
set -euo pipefail
[[ "$RECONCILED_SHA" =~ ^[a-f0-9]{40}$ ]] || { echo "::error::Invalid reconciled commit"; exit 1; }
tip=$(git ls-remote --exit-code origin refs/heads/main | cut -f1)
if [[ "$tip" != "$RECONCILED_SHA" ]]; then
  echo "::error::GitHub main moved before CI dispatch. Verify the latest tip's check."
  exit 1
fi
if ! printf '{"event_type":"cnb-main-ci","client_payload":{"expected_sha":"%s"}}' "$tip" |
  gh api --method POST "repos/$GITHUB_REPOSITORY/dispatches" --input -; then
  echo "::error::CI was not confirmed; inspect Actions, then manually run AgentScape Check on main and confirm its SHA."
  exit 1
fi
echo "Requested AgentScape Check for $tip; verify the run, not just this receipt."
