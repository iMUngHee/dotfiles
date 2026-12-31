# windows/tests/config-link.ps1 - New-ConfigLink keeps a real folder or file and
# replaces its own links. CI runs it on Windows in both PowerShells, because the
# first deploy runs in 5.1.

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\..\lib\common.ps1"

function Assert {
    param([Parameter(Mandatory)][bool]$Condition, [Parameter(Mandatory)][string]$Message)
    if (-not $Condition) { throw "FAILED: $Message" }
}

function Get-Kept {
    param([Parameter(Mandatory)][string]$Name)
    Get-ChildItem $local -Force | Where-Object { $_.Name -like "$Name.bak.*" }
}

$root = Join-Path ([System.IO.Path]::GetTempPath()) "config-link-$([guid]::NewGuid())"
$repo = Join-Path $root 'repo'
$local = Join-Path $root 'local'
$links = 'nvim', 'ideavimrc', 'junction', 'hardlink', 'open'
try {
    foreach ($side in $repo, $local) {
        foreach ($folder in 'nvim', 'junction', 'open') {
            New-Item -ItemType Directory -Path (Join-Path $side $folder) -Force | Out-Null
            Set-Content (Join-Path $side "$folder\init.lua") (Split-Path $side -Leaf)
        }
        foreach ($file in 'ideavimrc', 'hardlink') { Set-Content (Join-Path $side $file) (Split-Path $side -Leaf) }
    }

    foreach ($case in @(@('nvim', '\init.lua'), @('ideavimrc', ''))) {
        $name, $inside = $case
        $link = Join-Path $local $name
        # The second round finds the link of the first one.
        foreach ($round in 1, 2) {
            Assert (New-ConfigLink -Link $link -Target (Join-Path $repo $name)) "$name, round ${round}: linked"
            Assert ((Get-Item $link -Force).LinkType -eq 'SymbolicLink') "$name, round ${round}: is a link"
            $kept = @(Get-Kept $name)
            Assert ($kept.Count -eq 1) "$name, round ${round}: one copy kept, found $($kept.Count)"
            Assert ((Get-Content ($kept[0].FullName + $inside)) -eq 'local') "$name, round ${round}: the copy holds the local settings"
            Assert ((Get-Content ((Join-Path $repo $name) + $inside)) -eq 'repo') "$name, round ${round}: the target is untouched"
        }
    }

    # A junction is what the deploy falls back to without Developer Mode.
    $link = Join-Path $local 'junction'
    $elsewhere = Join-Path $root 'elsewhere'
    Move-Item $link $elsewhere
    cmd /c mklink /J $link $elsewhere | Out-Null
    Assert (New-ConfigLink -Link $link -Target (Join-Path $repo 'junction')) 'junction: linked'
    Assert (@(Get-Kept 'junction').Count -eq 0) 'junction: replaced without a copy'
    Assert ((Get-Content "$link\init.lua") -eq 'repo') 'junction: leads to the new target'
    Assert ((Get-Content "$elsewhere\init.lua") -eq 'local') 'junction: the old target is untouched'

    # A second name does not make a file the deploy's own link.
    $link = Join-Path $local 'hardlink'
    cmd /c mklink /H (Join-Path $root 'second-name') $link | Out-Null
    Assert (New-ConfigLink -Link $link -Target (Join-Path $repo 'hardlink')) 'hardlink: linked'
    Assert (@(Get-Kept 'hardlink').Count -eq 1) 'hardlink: one copy kept'
    Assert ($global:CfgWarnings.Count -eq 0) "no warnings, found: $($global:CfgWarnings -join '; ')"

    # A folder that a program has open cannot be renamed.
    $link = Join-Path $local 'open'
    $stream = [System.IO.File]::Open("$link\init.lua", 'Open', 'Read', 'None')
    try {
        Assert (-not (New-ConfigLink -Link $link -Target (Join-Path $repo 'open'))) 'open: reported as not linked'
    } finally {
        $stream.Dispose()
    }
    Assert ($global:CfgWarnings.Count -eq 1) 'open: one warning'
    Assert ((Get-Content "$link\init.lua") -eq 'local') 'open: the folder is whole'
    Assert (-not (Get-Item $link -Force).LinkType) 'open: the folder is still real'

    Write-Host "config-link: ok on PowerShell $($PSVersionTable.PSVersion)"
} finally {
    # Links first: 5.1 can follow one into its target while deleting a tree.
    foreach ($name in $links) {
        $item = Get-Item (Join-Path $local $name) -Force -ErrorAction SilentlyContinue
        if ($item -and $item.LinkType) { $item.Delete() }
    }
    Remove-Item $root -Recurse -Force -ErrorAction SilentlyContinue
}
