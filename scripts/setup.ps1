param([switch]$Optional)
$ErrorActionPreference = 'Stop'
$skillRoot = Split-Path -Parent $PSScriptRoot
$venvRoot = Join-Path $skillRoot '.venv'
$pythonExe = Join-Path $venvRoot 'Scripts\python.exe'
if (!(Test-Path -LiteralPath $pythonExe)) {
    python -m venv $venvRoot
    if ($LASTEXITCODE -ne 0) { throw 'Failed to create isolated Python environment' }
}
& $pythonExe -m pip install -r (Join-Path $skillRoot 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed' }
if ($Optional) {
    & $pythonExe -m pip install -r (Join-Path $skillRoot 'requirements-optional.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Optional dependency installation failed' }
}
& $pythonExe (Join-Path $PSScriptRoot 'facs.py') doctor
if ($LASTEXITCODE -ne 0) { throw 'Environment verification failed' }
