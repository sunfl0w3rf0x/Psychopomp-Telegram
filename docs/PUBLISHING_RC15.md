# Owner publication checklist for `v0.3.0-rc.15`

This is a handoff, not authorization to publish. Use the `sunfl0w3rf0x` account exclusively. Keep the private development repository separate. The historical `v0.3.0-rc.14` tag and release asset stay untouched.

1. Review branch `release/rc15-community`, its three local commits, [release notes](../RELEASE_NOTES_RC15.md), and the [installer guide](../community-installer/README.md). Check that the public diff and release ZIP contain no private data or credentials.
2. Verify the candidate on a clean checkout and complete owner-controlled restored-copy upgrade rehearsals, especially RC.14 / Psycheros 1.1.3 data migrations and service configuration. The automated installer tests do not replace that rehearsal.
3. In PowerShell 5.1, verify the archive and patch against the hashes in the release notes:

   ```powershell
   (Get-FileHash -Algorithm SHA256 -LiteralPath '.\dist\psychopomp-0.3.0-rc.15-community-installer.zip').Hash
   (Get-FileHash -Algorithm SHA256 -LiteralPath '.\patches\psycheros\1.1.6-58b06cf-rc15\psychopomp-compatibility.rc15.patch').Hash
   git status --short
   git ls-remote --tags origin refs/tags/v0.3.0-rc.15
   gh auth status
   ```

   The tag query must return no tag before creation. Confirm `gh auth status` identifies the intended account without copying its token into notes.
4. Only after approval, push the reviewed branch, open and review a public pull request, then merge it through the repository's normal process. Record the merged commit. Create the new `v0.3.0-rc.15` tag **on that merged commit**, not on RC.14. Create a prerelease using `RELEASE_NOTES_RC15.md`, attach only `dist/psychopomp-0.3.0-rc.15-community-installer.zip`, and verify the downloaded asset hash. Do not attach the earlier development ZIP or an entire host source tree.
5. Keep the source worktree, pinned host checkout, public ZIP, patch, release manifest, test evidence, and RC.14 rollback artifacts until the release can be rebuilt and recovered independently. No Docker or filesystem cleanup is part of publication.
