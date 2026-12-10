# PowerShell 5.1-compatible entry point. Run with preflight first.
param([Parameter(ValueFromRemainingArguments=$true)][string[]]$InstallerArgs)
$deno = Get-Command deno -ErrorAction SilentlyContinue
if (-not $deno) {
  [Console]::Error.WriteLine('Psychopomp installer: Deno 2 is required. Install Deno, then reopen PowerShell and retry.')
  exit 1
}
& $deno.Source run -A (Join-Path $PSScriptRoot 'install-core.ts') @InstallerArgs
exit $LASTEXITCODE
