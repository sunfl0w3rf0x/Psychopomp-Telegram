# Building the RC.14 packages

The repository contains source and tests. Download the verified complete installer ZIP from the `v0.3.0-rc.14` pre-release when it is published. The historical plugin-only ZIP does not install the required host compatibility patch.

To reproduce the disabled plugin ZIP from this source, install Deno 2 and run from the repository root:

```sh
deno run -A --node-modules-dir=none scripts/package-plugin.ts
```

The expected `dist/psychopomp-0.3.0-rc.14.zip` SHA-256 is `0a1b50be301290d47ccdbd6988faf9a5ff25e56602332d4898c797caee4f55b9`.

The complete installer packager is a maintainer reproducibility tool. It requires an **isolated, clean RC.14 patched Psycheros checkout** at host commit `48e1490d1b6f8306816d5b3496645e91ca2fdd64`, whose tree is `7ddd6bd4b36cbbae41b3dac5a343eae098e637cb`. The script refuses other host states. Set `PSYCHEROS_DEV_CHECKOUT` to that checkout, then run:

```sh
deno run -A --node-modules-dir=none scripts/package-community-installer.ts
```

The expected `dist/psychopomp-0.3.0-rc.14-community-installer.zip` SHA-256 is `1f0f048046a79dd79ea8fae4b4466ee50d00807fbb0e648df827fb42b21bfd10`. The packager refuses to overwrite an existing output; use a clean build directory. It verifies the single cumulative patch and plugin ZIP hashes before packaging. `dist/` is intentionally untracked. The complete installer is the release asset; contributors do not need a copy of the Psycheros host source in this repository.

These commands build archives only. They do not install, start a companion, contact Telegram, or configure speech providers. For installation and backup requirements, use the [community installer guide](../community-installer/README.md).
