# CNB / GitHub synchronization

## Current architecture

- CNB1 (`xiaoqianran/AgentScape`) and CNB2 (`chutianqiuer/AgentScape`) run the `main.push` CNB pipeline.
- If GitHub is already at the CNB branch tip, the CNB pipeline does nothing. Otherwise it can request the `cnb-main-updated` GitHub `repository_dispatch` event.
- GitHub Actions `.github/workflows/cnb-to-github.yml` reconciles GitHub, CNB1 and CNB2 using **fast-forward only** and then pushes the selected commit to CNB1, CNB2, GitCode.
- A scheduled fallback checks at minutes 7, 22, 37, 52 of each hour (UTC); scheduled Actions are best-effort and can be delayed.
- Manual trigger: `gh workflow run cnb-to-github.yml --repo xiaoqianran/AgentScape --ref main`.

## Activate near-real-time dispatch (not active until configured)

1. Create a GitHub fine-grained PAT scoped only to `xiaoqianran/AgentScape`, with repository **Contents: Read** and **Contents: Write** permission (GitHub repository_dispatch requires Contents: Write). Keep its expiry short and rotate periodically.
2. Store the PAT in a **private CNB secret repository**, for example in `github-dispatch.yml` as `CNB_GITHUB_DISPATCH_TOKEN: <token>`. Limit read permissions to the intended CNB CI identities. Never commit this file to AgentScape or print the token in CI logs.
3. Add an `imports:` entry to the `main.push` job in `.cnb.yml`, at the same indentation as `stages:`, pointing to that private secret file (see CNB documentation on imported environment variables). This must be set up on BOTH CNB copies, or with a shared private secret file that both CI identities can read.
4. Push to CNB1 (not GitHub) and verify CNB's `notify-github-reconcile` stage, GitHub Actions `Reconcile CNB to GitHub` with event `repository_dispatch`, and the four remote `main` SHAs.

The CNB job intentionally skips dispatch when no token is injected, so ordinary pushes are not broken during setup. That also means near-real-time synchronization **is not enabled merely by merging this change**. If CNB1 and CNB2 develop divergent histories, GitHub reconciliation stops without force-pushing; resolve divergence explicitly.

GitHub does not normally re-trigger the GitHub `push` mirror workflow from pushes performed using its built-in `GITHUB_TOKEN`. CNB may run its own push pipeline on mirrored commits, but the SHA equality check avoids dispatching again when GitHub is already up-to-date.

References: https://docs.cnb.cool/zh/build/env.html ; https://docs.cnb.cool/zh/build/trigger-rule.html ; https://docs.github.com/en/rest/repos/repos#create-a-repository-dispatch-event

**CI after a reverse fast-forward:** only after changing GitHub main, the reconciler reads the remote tip again and sends a distinct `cnb-main-ci` repository event using its existing token. AgentScape Check validates the expected SHA against GitHub's own event SHA and runs full checks. It never checks out a SHA from the payload. This event does not trigger reconciliation, npm/Python publication, main-push release artifact creation, or the release gate. The repository event and manual recovery each have a separate concurrency group; neither can cancel the normal main push that supplies the release gate and its same-commit artifact. The 15-minute schedule and all mirror targets are unchanged. Unchanged tips produce no additional CI.

If the request fails after GitHub was updated, the reconciliation job reports an error; the next unchanged-tip poll does **not** retry the request. Inspect Actions first (a transport failure may follow delivery). If no run exists for the current main, manually run `gh workflow run agentscape-check.yml --ref main` and verify the run's exact head SHA and result. If main advanced again, do not label the older commit validated. CI dispatch is an additional check, not proof of a green run.

[GitHub token trigger exceptions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) · [repository dispatch permission](https://docs.github.com/en/rest/repos/repos#create-a-repository-dispatch-event).
