# Releasing Campus Walk

Develop on `main`. Never push, merge into, reset or delete `production` directly, including through the GitHub API. The only publication path is the manual [Release workflow](https://github.com/sustech-campus/sustech-campus-walk/actions/workflows/release.yml). Studio has independent checks and no deployment connection.

The canonical site is [sustech-campus.online](https://sustech-campus.online/). Before publishing, verify that the Pages custom domain is active and serves the current production site over HTTPS. Release verification and the links in release notes use this domain.

## Publish a version

1. Open **Actions → Release → Run workflow** and select **main**.
2. Enter **0.1.0** for the first viewer release. Use a higher stable `MAJOR.MINOR.PATCH` for each subsequent release. The workflow adds the `v` prefix.
3. Select **Check only** for a rehearsal with a read-only GitHub token. Leave it unchecked only when ready to publish. Click **Run workflow** once.

The workflow locks in the selected source SHA. It runs the full [Viewer CI](.github/workflows/ci.yml) suite on that checkout, including browser tests. A rehearsal signs and validates a temporary copy and discards it. It also reads the active production rules and assembles the snapshot commit in the runner’s local Git object database. The check job has no access to the deployment key. It never updates refs, publishes a release or triggers Pages.

For a live run, the workflow signs a manifest with the version, source commit and digest of every path and file in `public/`. For the first release it creates `production`. Subsequent releases advance it without force. Each signed snapshot is a commit containing the exact public Git tree, verifier, manifest, signature and notices. Cloudflare publishes only `public/` after verification. The workflow waits for the matching live `/version.json`, compares sample assets and checks desktop and touch rendering. Only then does it tag the tested **source** revision and create a GitHub Release with the production commit in the notes. The release carries no additional attachments. Keep geographic source archives out of both the site and release assets.

## Protect production

On each new checkout enable the pre-push guard. If you already use custom hooks, integrate the [guard](.githooks/pre-push) with them.

```sh
git config --local core.hooksPath .githooks
```

Two active [repository rulesets](https://github.com/sustech-campus/sustech-campus-walk/settings/rules) protect only `refs/heads/production`. One restricts creation and updates to deploy keys. The other blocks deletion and force pushes for everyone. GitHub applies the deploy-key exception to **all** writable deploy keys for this repository. Keep exactly one. Never use a personal key or add an administrator exception.

The only job using the `walk-release` environment is the manual Release workflow’s live publish job. The environment permits only the `main` branch. Its sole credential, `WALK_RELEASE_SSH_KEY`, authorizes a fast-forward push of the signed snapshot. The workflow token creates the source tag and GitHub Release after live checks pass. The signing key and deployment key are distinct.

GitHub checks branch and credential identity, not workflow filenames. Treat changes to main, workflows, environment policies, deploy keys and rulesets as changes to the release boundary. For key rotation, remove the old writable key, provision a fresh repository key and replace the environment secret in a maintenance window. Keep the pinned GitHub SSH host key in `scripts/release.py` aligned with [GitHub’s published keys](https://api.github.com/meta). Never print or retain the private key. Test access on an isolated ref before relying on the new credential. A rehearsal alone does not test write access.

Pages follows `production` with previews disabled, `SKIP_DEPENDENCY_INSTALL=1` and output directory `public`. A branch change may start a build. The build command checks SHA-256 pins for [the verifier](scripts/pages_build.py) and [public key](scripts/release-key.pem) before running `python3 -I -S scripts/pages_build.py`. Unsigned or altered site files fail the build. Keep the private key in the Actions secret `PAGES_RELEASE_SIGNING_KEY`. Never include it in the repository or the Pages environment. When rotating keys or updating the verifier, review both pins, coordinate the Pages command change and rehearse before publishing. Get the public pins with `sha256sum scripts/pages_build.py scripts/release-key.pem`.

## Recovery

Inspect the Release run, the production build and the `release.json` on `production`. A failed Pages build can leave the previous site live even after the branch has advanced.

- If the first run stopped before updating `production`, the first version is still `0.1.0`.
- Once `production` advances, the snapshot reserves its version even if no tag was created. To retry verification of the same version, source commit and asset digest, rerun the original workflow. This skips the branch update. An existing tag or GitHub Release blocks reuse.
- If the fix requires a new commit, use a version higher than the production snapshot and all viewer tags and releases. For example, if `production` contains an untagged `0.1.0`, run **Release** on the corrected `main` with `0.1.1`. Rehearse with **Check only** first.

Investigate unexpected production history before running another release.

## Local checks

Use Python 3.11+, Node 24, Git and OpenSSL 3. The first four commands need no additional packages. Use a virtual environment for Chromium. On Linux, install the Playwright system dependencies if needed.

```sh
python3 tests/check_docs.py
node --test tests/flight.test.mjs
python3 -m unittest discover -s tests -v
python3 scripts/check-site.py
python3 -m pip install -r tests/requirements.txt
python3 -m playwright install chromium --only-shell
python3 tests/browser_smoke.py
```

The browser test starts a short-lived local server. It exercises the entry timer, both languages, keyboard and touch input, the viewpoint strip, streaming, daylight controls and shared poses. It also accepts `--executable /path/to/chromium`. Use the [flight checklist](.agents/skills/sustech-flight-check/SKILL.md) for actual device performance.

For geometry changes, run Studio’s `python3 build.py --check-only` on a trusted machine with both repositories. Compare matched views and exercise rapid turns on a laptop and phone. Keep the Blender scene, geographic archive and intermediate exports outside the viewer. Record the exact model checksum and Studio commit when updating exported assets.
