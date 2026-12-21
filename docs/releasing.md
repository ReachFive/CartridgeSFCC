# Releasing

A release is a git tag (`20.12.0`, no `v` prefix) and a GitHub Release. Merchants download its source archive.

Once per repository: *Settings > Actions > General > Workflow permissions*, check **Allow GitHub Actions to create
and approve pull requests**.

## Steps

1. **Prepare.** *Actions > Prepare a release > Run workflow*, version `20.12.0` (patch for fixes only, minor
   otherwise). It bumps the version, rebuilds the JS, creates `release/20.12.0` and opens the *Release 20.12.0* pull
   request. The release is frozen from now on: what is merged into `main` afterwards ships in the next release.
2. **Write the release notes** in the description of the pull request, above `<!-- release-notes-end -->`: required
   upgrade steps (metadata to import, site preferences, templates), features, fixes. Replace every `<!-- ... -->`.
   These comments only show when editing: *⋯ > Edit* on the description.
3. **Test on a sandbox:**

   ```sh
   git fetch && git switch release/20.12.0
   make auth
   make deploy CARTRIDGES="int_reachfive int_reachfive_sfra int_reachfive_sg"
   make activate
   ```

   Import `Metadata/site_template` if it changed. See [Deploying to a sandbox](deployment.md).
4. **Merge the pull request with "Create a merge commit"** (not squash, not rebase). The pull request was opened by
   a bot, so *Verify build artifacts are up to date* waits for **Approve and run** first. The workflow then tags the
   last commit of the release branch, publishes the GitHub Release with the notes, and deletes the branch.
5. **Check:** `gh release view 20.12.0`.

If the publish fails on the notes: edit the description, then re-run the failed job.

## A fix during QA

1. `git switch -c fix/<ticket> origin/release/20.12.0`
2. Pull request against `release/20.12.0`, not `main`.
3. Merge it, test again.

It reaches `main` with the release pull request.

## A conflict when merging the release

Do not use *Resolve conflicts* in GitHub: it merges `main` into the release branch. Merge the other way, locally:

```sh
git switch main && git pull
git merge --no-ff origin/release/20.12.0   # resolve the conflicts here
git push origin main
```

GitHub marks the pull request as merged and the release is published. The tested commit is tagged, so no new test
of the release; check `main` on a sandbox, the resolution ships in the next release.

## Never

- Merge `main` into a release branch (*Update branch*, *Resolve conflicts* or locally): untested code would ship.
- Squash or rebase the release pull request: the tag would be outside the history of `main`.
