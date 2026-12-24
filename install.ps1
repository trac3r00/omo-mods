# omo-mods installer for Windows PowerShell 5.1 and PowerShell 7. It needs neither Git nor Git Bash.
# Run again any time to update. Usage:
#   irm https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.ps1 | iex
#   .\install.ps1 [-Ref BRANCH|TAG] [-Dir PATH] [-Repo OWNER/NAME|URL|PATH] [-Uninstall]
# Environment: OMO_MODS_REPO, OMO_MODS_REF, OMO_MODS_DIR, OMO_MODS_BIN_DIR (same meaning as the flags).
# ASCII only: Windows PowerShell reads a script without a byte order mark in the local code page.
param([string]$Ref = $env:OMO_MODS_REF, [string]$Dir = $env:OMO_MODS_DIR, [string]$Repo = $env:OMO_MODS_REPO, [switch]$Uninstall)

& {
	$ErrorActionPreference = 'Stop'
	$ProgressPreference = 'SilentlyContinue'
	if (-not $Ref) { $Ref = 'main' }
	if (-not $Dir) { $Dir = Join-Path $env:USERPROFILE '.omo\mods\omo-mods' }
	if (-not $Repo) { $Repo = 'trac3r00/omo-mods' }
	$binDir = if ($env:OMO_MODS_BIN_DIR) { $env:OMO_MODS_BIN_DIR } else { Join-Path $env:USERPROFILE '.local\bin' }
	$api = if ($env:GITHUB_API_URL) { $env:GITHUB_API_URL } else { 'https://api.github.com' }

	function Say([string]$text) { Write-Host "omo-mods: $text" }
	function Find-Program([string]$name) { Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source }
	function Resolve-Full([string]$path) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($path).TrimEnd('\') }
	function Invoke-Native([string]$failure, [scriptblock]$call) {
		$ErrorActionPreference = 'Continue'
		& $call
		if ($LASTEXITCODE -ne 0) { throw "$failure (exit $LASTEXITCODE)" }
	}
	function Get-Token {
		$ErrorActionPreference = 'Continue'
		$gh = Find-Program gh
		$token = if ($gh) { & $gh auth token 2>$null }
		if ($token) { "$token".Trim() } else { $env:GITHUB_TOKEN }
	}

	function Update-Checkout {
		if (-not $git) { throw "$Dir is a Git checkout and git is not on Path; install Git, or pass -Dir for a separate copy" }
		$ErrorActionPreference = 'Continue'
		$current = & $git -C $Dir symbolic-ref --quiet --short HEAD
		if ($current -ne $Ref -and (& $git -C $Dir status --porcelain --untracked-files=no)) {
			throw "$Dir has uncommitted changes on another branch; commit or stash them (or pass -Dir for a separate copy), then run this again"
		}
		[void](& $git -C $Dir ls-remote --exit-code --heads origin "refs/heads/$Ref")
		if ($LASTEXITCODE -ne 0) {
			Invoke-Native "could not fetch $Ref" { & $git -C $Dir fetch --quiet --no-tags origin "refs/tags/$Ref" }
			Invoke-Native "could not check out $Ref" { & $git -C $Dir checkout --quiet --detach FETCH_HEAD }
			return
		}
		Invoke-Native "could not fetch $Ref" { & $git -C $Dir fetch --quiet --no-tags origin "refs/heads/$Ref" }
		& $git -C $Dir show-ref --verify --quiet "refs/heads/$Ref"
		if ($LASTEXITCODE -ne 0) {
			Invoke-Native "could not check out $Ref" { & $git -C $Dir checkout --quiet --no-track -b $Ref FETCH_HEAD }
			return
		}
		Invoke-Native "$Dir has local commits that block a fast-forward; resolve them, then run this again" { & $git -C $Dir merge-base --is-ancestor "refs/heads/$Ref" FETCH_HEAD }
		Invoke-Native "could not check out $Ref" { & $git -C $Dir checkout --quiet $Ref -- }
		Invoke-Native "$Dir has local changes that block a fast-forward; resolve them, then run this again" { & $git -C $Dir -c merge.autostash=false merge --quiet --ff-only FETCH_HEAD }
	}

	function Get-Release([string]$target) {
		if ($Repo -notmatch '^(?:https://github\.com/)?([\w.-]+/[\w.-]+?)(?:\.git)?/?$') {
			if (-not $git) { throw "$Repo is not a GitHub repository, so fetching it needs Git" }
			Invoke-Native "could not clone $Repo ($Ref)" { & $git clone --quiet --branch $Ref $Repo $target }
			return
		}
		$name = $Matches[1]
		$token = Get-Token
		$request = @{ UseBasicParsing = $true; Uri = "$api/repos/$name/zipball/$Ref"; TimeoutSec = 300 }
		$zip = Join-Path ([IO.Path]::GetTempPath()) "omo-mods-$([guid]::NewGuid()).zip"
		try {
			[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
			$signedIn = $false
			if ($token) { try { Invoke-WebRequest @request -OutFile $zip -Headers @{ Authorization = "Bearer $token" }; $signedIn = $true } catch { Say 'GitHub refused the saved sign-in; trying without it' } }
			try { if (-not $signedIn) { Invoke-WebRequest @request -OutFile $zip } }
			catch { throw "could not download $name ($Ref): $($_.Exception.Message) For a private repository run 'gh auth login' or set GITHUB_TOKEN, then try again" }
			Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
			$archive = [IO.Compression.ZipFile]::OpenRead($zip)
			try {
				foreach ($entry in $archive.Entries) {
					$path = $entry.FullName -replace '^[^/]+/', ''
					if (-not $entry.Name -or $path -match '^(bench|test)/') { continue }
					$file = [IO.Path]::Combine($target, $path.Replace('/', '\'))
					[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
					[IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $file)
				}
			} finally { $archive.Dispose() }
		} finally { [IO.File]::Delete($zip) }
	}

	function Install-Packages([string]$root) {
		Push-Location -LiteralPath $root
		try {
			$ErrorActionPreference = 'Continue'
			$registry = 'https://registry.npmjs.org/'
			if ($bun) {
				[void](& $bun install --production --frozen-lockfile --registry $registry)
				if ($LASTEXITCODE -ne 0 -and -not (Test-Path -LiteralPath "$root\.git")) { [IO.File]::Delete("$root\bun.lock") }
				if ($LASTEXITCODE -ne 0) { Invoke-Native 'bun install failed; omo-mods needs Bun 1.4 or newer (bun upgrade)' { [void](& $bun install --production --registry $registry) } }
			} else {
				$npm = Find-Program npm.cmd
				if (-not $npm) { throw "bun or npm is required to install omo-mods' runtime dependency" }
				Invoke-Native 'npm install failed' { [void](& $npm install --omit=dev --no-audit --no-fund --registry $registry) }
			}
		} finally { Pop-Location }
	}

	function Assert-Built([string]$root) {
		if (-not (Test-Path -LiteralPath "$root\dist\bin\omo-mods.js")) { throw "$Repo ($Ref) has no built CLI (dist/bin/omo-mods.js); is it an omo-mods release branch?" }
	}

	function Switch-Copy([string]$new) {
		if (-not (Test-Path -LiteralPath $Dir)) { [IO.Directory]::Move($new, $Dir); return }
		$old = "$Dir.old-$PID"
		try { [IO.Directory]::Move($Dir, $old) } catch { throw "$Dir is in use, so nothing was changed; close OmO and any terminal in that folder, then run this again" }
		try { [IO.Directory]::Move($new, $Dir) } catch { [IO.Directory]::Move($old, $Dir); throw }
		$previous = "$Dir.previous"
		if (Test-Path -LiteralPath $previous) { [IO.Directory]::Delete($previous, $true) }
		[IO.Directory]::Move($old, $previous)
		Say "the version before this one is kept in $previous"
	}

	function Write-Commands {
		$cli = "$Dir\dist\bin\omo-mods.js"
		$home_ = $env:USERPROFILE.TrimEnd('\') + '\'
		# cmd.exe reads batch files in the console code page, which cannot spell every user name.
		$portable = { param($path) if ($path.StartsWith($home_, 'OrdinalIgnoreCase')) { '%USERPROFILE%\' + $path.Substring($home_.Length) } else { $path } }
		$quoted = { param($path) "'" + $path.Replace('\', '/').Replace("'", "'\''") + "'" }
		[void][IO.Directory]::CreateDirectory($binDir)
		[IO.File]::WriteAllText("$binDir\omo-mods.cmd", "@`"$(& $portable $runtime)`" `"$(& $portable $cli)`" %*`r`n")
		[IO.File]::WriteAllText("$binDir\omo-mods", "#!/bin/sh`nexec $(& $quoted $runtime) $(& $quoted $cli) `"`$@`"`n")
	}

	try {
		$Dir = Resolve-Full $Dir
		$binDir = Resolve-Full $binDir
		$git = Find-Program git
		$bun = Find-Program bun
		$omo = Find-Program omo
		if (-not $omo) { throw 'omo is required (install OmO first: https://github.com/code-yeongyu/oh-my-openagent)' }

		if ($Uninstall) {
			if (Test-Path -LiteralPath $Dir) { & $omo remove $Dir }
			foreach ($command in "$binDir\omo-mods.cmd", "$binDir\omo-mods") { if (Test-Path -LiteralPath $command) { [IO.File]::Delete($command) } }
			Say "unregistered $Dir from OmO and removed $binDir\omo-mods.cmd."
			Say 'The folder and your data (~\.omo\agent\omo-mods) are kept; delete them by hand if you want them gone.'
			return
		}

		$runtime = $bun
		if (-not $runtime) {
			$node = Find-Program node
			if ($node -and [int](& $node -p 'process.versions.node.split(String.fromCharCode(46))[0]') -ge 24) { $runtime = $node }
		}
		if (-not $runtime) { throw 'Node.js 24+ or Bun is required to run the omo-mods CLI' }

		if (Test-Path -LiteralPath "$Dir\.git") {
			Say "updating $Dir"
			Update-Checkout
			Assert-Built $Dir
			Install-Packages $Dir
		} else {
			if (Test-Path -LiteralPath $Dir) {
				$manifest = "$Dir\package.json"
				if (-not (Test-Path -LiteralPath $manifest) -or ([IO.File]::ReadAllText($manifest) | ConvertFrom-Json).name -ne 'omo-mods') { throw "$Dir exists and is not omo-mods; move it aside or pass -Dir" }
				Say "updating $Dir"
			} else { Say "installing into $Dir" }
			$new = "$Dir.new-$PID"
			try {
				[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Dir))
				Get-Release $new
				Assert-Built $new
				Install-Packages $new
				Switch-Copy $new
			} finally { if (Test-Path -LiteralPath $new) { Remove-Item -LiteralPath $new -Recurse -Force } }
		}

		Write-Commands
		Invoke-Native 'omo-mods setup did not finish' { & $runtime "$Dir\dist\bin\omo-mods.js" setup --replace }
		if (($env:Path -split ';').TrimEnd('\') -notcontains $binDir) {
			Say "add $binDir to your user Path to use the omo-mods command (Settings > System > About > Advanced system settings > Environment Variables)"
		}
		Say "done: $(([IO.File]::ReadAllText("$Dir\package.json") | ConvertFrom-Json).version) at $Dir. Restart OmO (or /reload) to load it; /mods opens the console."
	} catch {
		[Console]::Error.WriteLine("omo-mods: $($_.Exception.Message)")
		if ($PSCommandPath) { exit 1 }
		$global:LASTEXITCODE = 1
	}
}
