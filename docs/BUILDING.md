# Building the RC.15 community installer

The public repository contains plugin source, tests, installer code, and one cumulative Psycheros 1.1.6 patch. The full host tree is not redistributed. Preserve the historical RC.14 release and use a separate build directory for RC.15.

The source manifest at `scripts/rc15-source-manifest.json` pins all 68 plugin source and test files to the final development commit `ff25b5340d0f2bf270a2ec8456f234b582c4ab51`. The public packager checks their SHA-256 hashes after LF normalization, so Windows and Unix Git checkouts can reproduce the same archive. It creates a disabled runtime ZIP with no tests or state. From the repository root, with Deno 2 and `npm:jszip@3` available:

```sh
deno run -A --node-modules-dir=none scripts/package-plugin.ts
```

The installer packager requires an isolated, clean Psycheros checkout whose tree is `aac94c19367e4f5b7804deff8935d187134357fa` and whose history contains upstream `58b06cfaa32dfdffe0fd1dde8b8131db414f620e`. The verified development commit `1cb69998def0d076ebcdcdbcb36bfdc55fdd9a28` has that tree. A contributor can reproduce it in a fresh checkout of the exact upstream commit by applying only `patches/psycheros/1.1.6-58b06cf-rc15/psychopomp-compatibility.rc15.patch`, then making a local commit. The packager checks the tree and ancestry, cumulative patch SHA-256 `122abced387e1e643edbe621f9db067fa87dba2d36145c2a6fe867436df76e91`, plugin content against public source, and disabled manifest.

```sh
PSYCHEROS_DEV_CHECKOUT=/path/to/isolated/rc15-host deno run -A --node-modules-dir=none scripts/package-community-installer.ts
```

On Windows PowerShell 5.1, set `$env:PSYCHEROS_DEV_CHECKOUT` to the isolated checkout path, then run the same `deno` command. The script refuses to overwrite an existing output. `dist/` is intentionally untracked; the complete installer ZIP is a release asset, not a committed source file. Its `release.json` hashes every payload file, records the pinned base and compatible tree, and includes host-file hashes for Docker verification.

Archive entries have stable ordering, timestamps, compression settings, and line endings. Rebuild in a separate clean directory and compare the SHA-256 with [RC.15 release notes](../RELEASE_NOTES_RC15.md). All 20 runtime entries match the verified final disabled development ZIP after CRLF-to-LF normalization. Raw entry bytes and overall ZIP bytes differ because the public builder normalizes text and uses JSZip, while the development builder preserved local line endings and used PowerShell/.NET. The earlier development ZIP SHA-256 is `0dcf8cb14e05c657670db470b9b89a9c00961e070053eff1a2d1c61ec3980c22`; do not substitute one hash for the other.

These commands build archives only. They do not install or start a companion, contact Telegram, or configure speech providers. Installation and RC.14-to-RC.15 upgrade require the [community installer guide](../community-installer/README.md) and an owner-controlled restored-copy rehearsal.
