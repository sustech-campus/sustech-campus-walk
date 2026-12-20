---
name: sustech-pages-release
description: Check a SUSTech Campus Walk static release, validate its model indexes and compare Cloudflare Pages production bytes with the viewer checkout. Use for deployment, stale assets or broken public links.
---

# Verify the campus release

Work in the viewer repository. The [Studio](https://github.com/sustech-campus/sustech-campus-studio) checkout contains authoring tools. Pages deploys only `public/` from the viewer’s `production` branch. The [Blender scene](https://www.modelscope.cn/datasets/hanxudong159/sustech-campus) is distributed separately. The first manual publication creates the production branch.

## Before publishing

Run the local [asset verifier](../../../scripts/check-site.py) with Python 3.11+. It checks referenced regional meshes, detail tiles, vegetation cells, thumbnails and key boot files. Review new files in the actual Git diff as well. Do not put credentials, model archives, audit reports or offline export intermediates in the website.

```sh
git status --short
git diff --cached --check
python3 scripts/check-site.py
```

Keep matching tile sets and indexes together. For changed assets, check version keys in the import map, preload tags, module imports, worker URLs and fetch calls. Test a clean browser load and a reload with a warm cache. Model streams use their own compressed bytes. Do not set an HTTP content encoding to describe the application format.

## Release only through GitHub Actions

Never push, merge, delete or edit `production` directly, including through the API. Keep the local guard enabled with `git config --local core.hooksPath .githooks` on a fresh checkout. Inspect any existing local hooks before changing that setting.

Development pushes to `main` run CI only. Follow [RELEASING.md](../../../RELEASING.md). For a rehearsal, dispatch **Release** on `main` with **Check only** selected. For a requested publication, dispatch it once on `main` with the approved version and **Check only** cleared. The workflow tests that source revision, signs a static snapshot, advances `production`, verifies Pages and creates the GitHub Release. Never attach the master model or private archives.

## After an authorized release

Compare the deployed `/version.json` with the source revision and version selected by the Release run. Use the corresponding source tag for local checks. The [campus](https://sustech-campus.online/) can still serve an earlier successful deployment after a rejected build.

```sh
python3 scripts/check-site.py --live
```

Run this comparison against the published revision. It fetches a sample of scripts, styles and binary assets without credentials. A missing path can return the HTML fallback with status 200, so check the bytes. If the comparison fails, first inspect the deployment revision and output directory. Check browser rendering, consent, mobile controls and tile loading with [the flight workflow](../sustech-flight-check/SKILL.md).
