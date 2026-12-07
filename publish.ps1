#requires -Version 5.1
<#
.SYNOPSIS
Build and publish the Android app and kitchen service for the version in AndroidManifest.xml.
.EXAMPLE
.\publish.ps1 -UpdateOrigin https://kitchen.example.com
.EXAMPLE
.\publish.ps1
.EXAMPLE
.\publish.ps1 -Preview
#>
[CmdletBinding()]
param(
    [string]$UpdateOrigin = $env:LEILEI_UPDATE_ORIGIN,
    [switch]$Preview
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-Checked([string]$Program, [string[]]$ArgumentList) {
    & $Program @ArgumentList
    if ($LASTEXITCODE -ne 0) {
        throw "$Program failed (exit $LASTEXITCODE)."
    }
}

function Invoke-Python([string[]]$ArgumentList) {
    Invoke-Checked $python.Source ($pythonPrefix + @('-B', '-X', 'utf8') + $ArgumentList)
}

if (-not $UpdateOrigin) { $UpdateOrigin = 'https://wwj-leileimenu.duckdns.org' }
# Use the local Android toolchain already provisioned for Life.
if (-not $env:JAVA_HOME -and (Test-Path 'D:/life/android/.tools/jdk/bin/java.exe')) { $env:JAVA_HOME='D:/life/android/.tools/jdk' }
if (-not $env:ANDROID_HOME -and -not $env:ANDROID_SDK_ROOT -and (Test-Path 'D:/life/android/.tools/android-sdk')) { $env:ANDROID_HOME='D:/life/android/.tools/android-sdk' }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { $env:Path="$env:ProgramFiles/GitHub CLI;$env:Path" }
if (-not $env:HTTPS_PROXY) {
    $net=Get-ItemProperty 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Internet Settings' -ErrorAction SilentlyContinue
    if ($net -and $net.ProxyEnable -and $net.ProxyServer -match '^(localhost|127\.0\.0\.1):[0-9]+$') { $env:HTTPS_PROXY='http://'+$net.ProxyServer }
}
function Initialize-Signing {
    if (-not $env:ANDROID_KEYSTORE) { $env:ANDROID_KEYSTORE=Join-Path $env:USERPROFILE 'AndroidSigning/leilei-menu/leilei-menu-release.p12' }
    if (-not $env:ANDROID_KEY_ALIAS) { $env:ANDROID_KEY_ALIAS='leilei-menu-release' }
    if (-not (Test-Path -LiteralPath $env:ANDROID_KEYSTORE -PathType Leaf)) { throw 'Release keystore missing.' }
    $cache=Join-Path $env:LOCALAPPDATA 'LeileiMenu/signing'
    $id=(Get-FileHash -LiteralPath $env:ANDROID_KEYSTORE).Hash
    $file=Join-Path $cache "$id.xml"
    if (-not $env:ANDROID_STORE_PASSWORD) {
        $secret=if (Test-Path -LiteralPath $file) { Import-Clixml -LiteralPath $file } else { Read-Host '首次配置：输入蕾蕾菜单正式签名密码' -AsSecureString }
        $env:ANDROID_STORE_PASSWORD=[Net.NetworkCredential]::new('', $secret).Password
    }
    if (-not $env:ANDROID_KEY_PASSWORD) { $env:ANDROID_KEY_PASSWORD=$env:ANDROID_STORE_PASSWORD }
    Invoke-Checked (Join-Path $env:JAVA_HOME 'bin/keytool.exe') @('-list','-keystore',$env:ANDROID_KEYSTORE,'-alias',$env:ANDROID_KEY_ALIAS,'-storepass:env','ANDROID_STORE_PASSWORD') | Out-Null
    if (-not (Test-Path -LiteralPath $file)) {
        [IO.Directory]::CreateDirectory($cache) | Out-Null
        ConvertTo-SecureString $env:ANDROID_STORE_PASSWORD -AsPlainText -Force | Export-Clixml -LiteralPath $file
    }
}
function Build-Bundle {
    if (-not $Preview) { Initialize-Signing }
    $required = @('JAVA_HOME')
    if (-not ($env:ANDROID_HOME -or $env:ANDROID_SDK_ROOT)) { $required += 'ANDROID_HOME' }
    if (-not $Preview) {
        if (-not $UpdateOrigin) { throw 'Set LEILEI_UPDATE_ORIGIN or pass -UpdateOrigin https://your-host.' }
        $required += 'ANDROID_KEYSTORE', 'ANDROID_KEY_ALIAS', 'ANDROID_STORE_PASSWORD', 'ANDROID_KEY_PASSWORD'
    }
    $missing = @($required | Where-Object { -not [Environment]::GetEnvironmentVariable($_) })
    if ($missing.Count) { throw "Missing build settings: $($missing -join ', ')." }
    if (-not $Preview -and -not (Test-Path -LiteralPath $env:ANDROID_KEYSTORE -PathType Leaf)) {
        throw 'ANDROID_KEYSTORE must point to the project release keystore.'
    }
    $nodeMajor = Invoke-Checked 'node' @('-p', "process.versions.node.split('.')[0]")
    if ([int]$nodeMajor -lt 24) { throw 'Node.js 24 or newer is required.' }
    $npm = if ($env:OS -eq 'Windows_NT') { 'npm.cmd' } else { 'npm' }
    Invoke-Checked $npm @('ci', '--include=dev', '--prefer-offline', '--no-audit', '--no-fund')
    $buildArgs = if ($Preview) { @('--preview','--update-origin',$UpdateOrigin) } else { @('--update-origin', $UpdateOrigin) }
    Invoke-Python (@('scripts/package_release.py') + $buildArgs)
}

function Write-DeployCommands($Index, [string]$Folder) {
    # Only validated identifiers go into shell source. Credentials stay in the VPS environment file.
    if ($Index.tag -cne $tag -or $Index.kind -cne 'release' -or $Index.sourceCommit -cne $state.commit -or
        $Index.sourceCommit -cnotmatch '\A(?:[0-9a-f]{40}|[0-9a-f]{64})\z' -or
        $Index.bundleSha256 -cnotmatch '\A[0-9a-f]{64}\z' -or $Index.sha256 -cnotmatch '\A[0-9a-f]{64}\z') { throw 'Unexpected published bundle identity.' }
    $commands = @'
#!/bin/sh
sudo bash <<'LEILEI_DEPLOY'
set -eu
if [ -f /etc/leilei-menu/github.env ]; then set -a; . /etc/leilei-menu/github.env; set +a; fi
dir=/opt/leilei-menu/releases/@TAG@
install -d "$dir"
for file in deploy.sh compose.yaml; do
    auth=()
    if [[ -n ${GH_TOKEN:-} ]]; then auth=(-H "Authorization: Bearer $GH_TOKEN"); fi
    curl -fsSL "${auth[@]}" -H 'Accept: application/vnd.github.raw+json' "https://api.github.com/repos/wangxiaojie-1205/leilei-menu/contents/deployment/$file?ref=@COMMIT@" -o "$dir/$file.tmp"
    mv "$dir/$file.tmp" "$dir/$file"
done
bash "$dir/deploy.sh" '@TAG@' '@COMMIT@' '@DIGEST@' '@BUNDLE@'
LEILEI_DEPLOY
'@
    $commands = $commands.Replace('@COMMIT@', $Index.sourceCommit).Replace('@TAG@', $tag).Replace('@DIGEST@', $Index.sha256).Replace('@BUNDLE@', $Index.bundleSha256)
    [IO.Directory]::CreateDirectory($Folder) | Out-Null
    $path = Join-Path $Folder 'deploy.sh'
    [IO.File]::WriteAllText($path, ($commands.Replace("`r`n", "`n") + "`n"), [Text.UTF8Encoding]::new($false))
    Write-Host "https://github.com/wangxiaojie-1205/leilei-menu/releases/tag/$tag"
    Write-Host "VPS commands ($path):"
    Write-Host $commands
}

Push-Location -LiteralPath $PSScriptRoot
$lock = $null
try {
    $python = Get-Command python -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $pythonPrefix = @()
    if (-not $python) {
        $python = Get-Command py -CommandType Application -ErrorAction Stop | Select-Object -First 1
        $pythonPrefix = @('-3')
    }
    $local = Join-Path $PSScriptRoot '.local'
    [IO.Directory]::CreateDirectory($local) | Out-Null
    try {
        $lock = [IO.File]::Open((Join-Path $local 'publish.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] { throw "Could not lock .local/publish.lock. $($_.Exception.Message)" }

    $manifest = [xml](Get-Content -LiteralPath 'android/AndroidManifest.xml' -Encoding UTF8 -Raw)
    $namespace = 'http://schemas.android.com/apk/res/android'
    $name = $manifest.DocumentElement.GetAttribute('versionName', $namespace)
    $code = $manifest.DocumentElement.GetAttribute('versionCode', $namespace)
    if ($name -cnotmatch '\A[0-9]+\.[0-9]+\.[0-9]+\z' -or $code -cnotmatch '\A[1-9][0-9]*\z') {
        throw 'Expected Android versionName X.Y.Z and a positive versionCode.'
    }
    $tag = "v$name-build$code"
    $channel = if ($Preview) { 'preview' } else { 'release' }
    $folder = Join-Path (Join-Path $local $channel) $tag
    if ($Preview) {
        Build-Bundle
        Invoke-Python @('deployment/sync_release.py', '--verify', $folder)
        Write-Host "Verified local preview: $folder"
        return
    }

    if ($UpdateOrigin) {
        $UpdateOrigin = $UpdateOrigin.TrimEnd('/')
        $uri = $null
        if ($UpdateOrigin -cnotmatch '\Ahttps://[A-Za-z0-9.\-:\[\]]+\z' -or
            -not [uri]::TryCreate($UpdateOrigin, [UriKind]::Absolute, [ref]$uri) -or -not $uri.Host) {
            throw '-UpdateOrigin must be an HTTPS origin with no credentials, path, query or fragment.'
        }
        $UpdateOrigin = $uri.GetLeftPart([UriPartial]::Authority)
    }
    Write-Host "Checking GitHub Release $tag..."
    $publisher = 'scripts/publish_release.py'
    $state = Invoke-Python @($publisher, '--inspect', $tag) | ConvertFrom-Json
    $index = $state.published
    if (-not $index) {
        $cache = $null
        $assets = @('bundle.json', 'leilei-menu.tar.gz', 'leilei-menu.apk')
        $missing = @($assets | Where-Object { -not (Test-Path -LiteralPath (Join-Path $folder $_) -PathType Leaf) })
        if (-not $missing.Count) {
            $cache = Get-Content -LiteralPath (Join-Path $folder 'bundle.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        }
        if ($cache -and $cache.kind -ceq 'release' -and $cache.tag -ceq $tag -and $cache.sourceCommit -ceq $state.commit -and
            $cache.PSObject.Properties['updateOrigin'] -and $cache.updateOrigin -and
            (-not $UpdateOrigin -or $cache.updateOrigin -ceq $UpdateOrigin)) {
            Write-Host "Resuming with the signed bundle in $folder"
        } else {
            Build-Bundle
        }
        $index = Invoke-Python @($publisher, $folder, '--json') | ConvertFrom-Json
    }
    if ($UpdateOrigin -and $index.PSObject.Properties['updateOrigin'] -and $index.updateOrigin -cne $UpdateOrigin) {
        throw "The published APK uses another update origin. Change versionCode for a new build."
    }
    Write-DeployCommands $index $folder
} finally {
    if ($lock) { $lock.Dispose() }
    Pop-Location
}
