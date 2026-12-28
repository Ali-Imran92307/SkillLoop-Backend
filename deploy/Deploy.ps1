[CmdletBinding()]
param(
  [ValidateSet('Delivery','Download','Offline','Build')][string]$Mode='Delivery',
  [string]$ImageDirectory
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Set-Location $PSScriptRoot
if (!$ImageDirectory) { $ImageDirectory = Join-Path $PSScriptRoot '.images' }

function Invoke-SkillTool([string]$Tool, [string[]]$Arguments) {
  & $Tool @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Tool failed (exit $LASTEXITCODE)" }
}
function New-SkillSecret {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
}
function Initialize-SkillSettings {
  if (Test-Path -LiteralPath '.env') { return }
  $demo = [guid]::NewGuid().ToString()
  $settings = @(
    "POSTGRES_PASSWORD=$(New-SkillSecret)"
    "NEO4J_PASSWORD=$(New-SkillSecret)"
    "JWT_SECRET=$(New-SkillSecret)"
    "DEMO_ID=$demo"
    "TRUST_SEEDS=$demo"
    "DEMO_PASSWORD=$(New-SkillSecret)"
    'WEB_PORT=3200'
  )
  $settings | Set-Content -LiteralPath '.env' -Encoding Ascii
  Write-Host 'Created private settings in deploy\.env. Keep this file with your database volumes.'
}
function Receive-SkillImage([string]$Component) {
  $repo = "Ali-Imran92307/SkillLoop-$Component"
  $name = "skillloop-" + $Component.ToLowerInvariant()
  $runs = Invoke-SkillTool 'gh' @('run','list','-R',$repo,'--workflow','delivery.yml','--branch','main','--status','success','--limit','1','--json','databaseId,headSha,event') | ConvertFrom-Json
  $run = @($runs)[0]
  if (!$run -or $run.headSha -notmatch '^[a-f0-9]{40}$' -or $run.event -notin @('push','workflow_dispatch')) { throw "No successful main delivery for $repo" }
  $target = Join-Path $ImageDirectory "$name-$($run.headSha)"
  if (!(Test-Path -LiteralPath $target)) { New-Item -Path $target -ItemType Directory -Force | Out-Null }
  $archive = Join-Path $target "$name.tar.gz"
  if (!(Test-Path -LiteralPath $archive) -or !(Test-Path -LiteralPath (Join-Path $target "$name.sha256"))) {
    Invoke-SkillTool 'gh' @('run','download',"$($run.databaseId)",'-R',$repo,'--name',"$name-$($run.headSha)",'--dir',$target)
  }
  $entry = @{ name=$name; revision=$run.headSha }
  Test-SkillImage $entry
  return $entry
}
function Test-SkillImage($Entry) {
  if ($Entry.name -notin @('skillloop-frontend','skillloop-backend') -or $Entry.revision -notmatch '^[0-9a-f]{40}$') { throw 'Invalid image manifest' }
  $dir = Join-Path $ImageDirectory "$($Entry.name)-$($Entry.revision)"
  $digest = (Get-Content -LiteralPath (Join-Path $dir "$($Entry.name).sha256") -Raw).Split(' ')[0]
  $file = Join-Path $dir "$($Entry.name).tar.gz"
  if ($digest -notmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $digest) { throw "Image checksum failed for $file" }
  Write-Host "Checked $($Entry.name) $($Entry.revision)"
}

$manifest = Join-Path $ImageDirectory 'release.json'
if ($Mode -in @('Delivery','Download')) {
  $images = @(Receive-SkillImage 'Frontend'; Receive-SkillImage 'Backend')
  $images | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding Ascii
  if ($Mode -eq 'Download') { return }
}
$bin = Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin'
if (Test-Path -LiteralPath $bin) { $env:Path = "$bin;$env:Path" }
if (!(Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Install Docker Desktop first.' }
$state = docker desktop status --format json 2>$null
if ($LASTEXITCODE -ne 0 -or "$state" -notmatch '"running"') {
  Write-Host 'Waiting for Docker Desktop. Complete first-run setup if prompted.'
  Invoke-SkillTool 'docker' @('desktop','start','--timeout','150')
}
$os = Invoke-SkillTool 'docker' @('info','--format','{{.OSType}}')
if ($os -ne 'linux') { throw 'Switch Docker Desktop to Linux containers.' }
Initialize-SkillSettings
$composeArgs = @('compose','--env-file','.env','-f','compose.yaml')
if ($Mode -eq 'Build') {
  $env:FRONTEND_TAG = $env:BACKEND_TAG = 'local'
  $composeArgs += @('-f','compose.build.yaml')
  Invoke-SkillTool 'docker' ($composeArgs + @('build','api','web'))
} else {
  $images = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
  if (@($images).Count -ne 2 -or $images.name -notcontains 'skillloop-frontend' -or $images.name -notcontains 'skillloop-backend') { throw 'Incomplete release manifest' }
  foreach ($entry in $images) {
    Test-SkillImage $entry
    $tag = "$($entry.name):$($entry.revision)"
    $dir = Join-Path $ImageDirectory "$($entry.name)-$($entry.revision)"
    Invoke-SkillTool 'docker' @('load','--input',(Join-Path $dir "$($entry.name).tar.gz"))
    $labels = Invoke-SkillTool 'docker' @('image','inspect',$tag,'--format','{{json .Config.Labels}}') | ConvertFrom-Json
    if ($labels.'org.opencontainers.image.revision' -ne $entry.revision) { throw "Revision mismatch for $tag" }
    if ($entry.name -eq 'skillloop-frontend') { $env:FRONTEND_TAG=$entry.revision } else { $env:BACKEND_TAG=$entry.revision }
  }
}
Invoke-SkillTool 'docker' ($composeArgs + @('config','--quiet'))
Invoke-SkillTool 'docker' ($composeArgs + @('up','-d','--wait','--wait-timeout','300'))
$binding = Invoke-SkillTool 'docker' ($composeArgs + @('port','web','3100'))
$url = "http://$binding"
Invoke-RestMethod "$url/api/listings?limit=1" -TimeoutSec 15 | Out-Null
Write-Host "SkillLoop is ready at $url"
Write-Host 'The local demo email is local@skillloop.test. The demo password is in deploy\.env.'
