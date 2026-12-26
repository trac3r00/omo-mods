$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
$app = $request.app
$image = @{ Word = 'WINWORD'; Excel = 'EXCEL'; PowerPoint = 'POWERPNT' }[$app]
$gate = New-Object Threading.Mutex $false, "Local\omo-moffice-$app"
$gateHeld = $false
$office = $null
$document = $null
$process = $null
$none = [Type]::Missing

function Encode([string]$value) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($value)) }

function ConvertTo-Paragraphs([string]$value) { $value -replace "`r`n|`n", "`r" }

function Get-ErrorText($record) {
    $cause = $record.Exception.GetBaseException()
    if ($cause -is [Runtime.InteropServices.ExternalException]) {
        return '{0} (0x{1:X8})' -f $cause.Message.Trim(), $cause.ErrorCode
    }
    $cause.Message
}

function Enter-Gate {
    try { $script:gateHeld = $gate.WaitOne(20000) }
    catch [Threading.AbandonedMutexException] { $script:gateHeld = $true }
    if (-not $gateHeld) { throw "another moffice command is still using $app" }
}

function Exit-Gate {
    if ($gateHeld) { $gate.ReleaseMutex() }
    $script:gateHeld = $false
}

function Start-Office {
    Enter-Gate
    $session = [Diagnostics.Process]::GetCurrentProcess().SessionId
    $before = @(Get-Process -Name $image -ErrorAction SilentlyContinue)
    if ($app -eq 'PowerPoint' -and @($before | Where-Object SessionId -eq $session)) {
        throw 'PowerPoint is already open and Windows runs only one PowerPoint; close it, then try again'
    }
    $script:office = New-Object -ComObject "$app.Application"
    $started = @(Get-CimInstance Win32_Process -Filter "Name='$image.EXE'" |
        Where-Object { $_.ProcessId -notin $before.Id -and $_.CommandLine -match '-Embedding' })
    if ($started.Count -ne 1) {
        $script:office = $null
        throw "could not start a separate $app; close $app, then try again"
    }
    $script:process = Get-Process -Id $started[0].ProcessId
    [Console]::Out.WriteLine("PID $($process.Id)")
    if ($app -ne 'PowerPoint') { Exit-Gate }
    $office.AutomationSecurity = 3
    $office.DisplayAlerts = @{ Word = 0; Excel = $false; PowerPoint = 1 }[$app]
}

function Close-Document {
    if ($app -eq 'PowerPoint') {
        $document.Saved = -1
        $document.Close()
    } elseif ($app -eq 'Excel') {
        $document.Close($false)
    } else {
        $document.Close(0)
    }
    $script:document = $null
}

function Get-DocumentCount {
    switch ($app) {
        'Word' { $office.Documents.Count }
        'Excel' { $office.Workbooks.Count }
        'PowerPoint' { $office.Presentations.Count }
    }
}

function Remove-StagedRecovery {
    $folder = (Split-Path -Parent $request.file) + '\'
    foreach ($key in Get-Item "HKCU:\Software\Microsoft\Office\*\$app\Resiliency\DocumentRecovery\*" -ErrorAction SilentlyContinue) {
        $entries = $key.GetValueNames() | ForEach-Object { [Text.Encoding]::Unicode.GetString([byte[]]$key.GetValue($_)) }
        if ("$entries".IndexOf($folder, [StringComparison]::OrdinalIgnoreCase) -ge 0) { Remove-Item -LiteralPath $key.PSPath -Recurse }
    }
}

function Stop-Office {
    if ($null -eq $process) { return }
    $adopted = $false
    try {
        if ($null -ne $document) { Close-Document }
        $adopted = (Get-DocumentCount) -gt 0
        if ($adopted) { $office.Visible = -1 } else { $office.Quit() }
    } catch {
        [Console]::Error.WriteLine((Get-ErrorText $_))
    }
    $script:document = $null
    $script:office = $null
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
    [GC]::Collect()
    if (-not $adopted -and -not $process.WaitForExit(8000)) {
        $process.Kill()
        $process.WaitForExit()
        Remove-StagedRecovery
    }
}

function Set-WordTitle {
    $access = [Reflection.BindingFlags]
    $properties = $document.BuiltInDocumentProperties
    $title = [__ComObject].InvokeMember('Item', $access::GetProperty, $null, $properties, @(1))
    [__ComObject].InvokeMember('Value', $access::SetProperty, $null, $title, @([string]$request.title))
}

function Invoke-Word {
    if ($request.action -eq 'create') {
        $script:document = $office.Documents.Add($none, $none, $none, $false)
        $content = ConvertTo-Paragraphs $request.text
        if ($request.title) {
            $document.Content.Text = (ConvertTo-Paragraphs $request.title) + "`r" + $content
            $document.Paragraphs.Item(1).Style = -2
            $document.Paragraphs.Item(2).Style = -1
            Set-WordTitle
        } else {
            $document.Content.Text = $content
        }
        $document.SaveAs2($request.file, 12)
        return
    }
    $script:document = $office.Documents.Open($request.file, $false, $false, $false, 'moffice', $none, $none, $none, $none, $none, $none, $false)
    switch ($request.action) {
        'read' { "$(Encode $document.Content.Text)`t$($document.Paragraphs.Count)" }
        'append' {
            $document.Content.InsertAfter("`r" + (ConvertTo-Paragraphs $request.text))
            $document.Save()
        }
        'replace' {
            $find = $request.find.Replace('^', '^^') -replace "`r`n|`n", '^p'
            $replacement = $request.replacement.Replace('^', '^^') -replace "`r`n|`n", '^p'
            $count = if ($request.all) { 2 } else { 1 }
            [void]$document.Content.Find.Execute($find, $true, $false, $false, $false, $false, $true, 0, $false, $replacement, $count)
            $document.Save()
        }
        'export-pdf' { $document.ExportAsFixedFormat($request.out, 17) }
    }
}

function Get-Sheet {
    if (-not $request.sheet) { return $document.Worksheets.Item(1) }
    foreach ($sheet in $document.Worksheets) {
        if ($sheet.Name -eq $request.sheet) { return $sheet }
    }
    throw "sheet not found: $($request.sheet)"
}

function ConvertTo-Cell($value) {
    $errors = @{
        2000 = '#NULL!'; 2007 = '#DIV/0!'; 2015 = '#VALUE!'; 2023 = '#REF!'; 2029 = '#NAME?'; 2036 = '#NUM!'; 2042 = '#N/A'
        2043 = '#GETTING_DATA'; 2045 = '#SPILL!'; 2046 = '#CONNECT!'; 2047 = '#BLOCKED!'; 2048 = '#UNKNOWN!'; 2049 = '#FIELD!'; 2050 = '#CALC!'
    }
    if ($null -eq $value -or ($value -is [string] -and $value -eq '')) { return 'Z' }
    if ($value -is [bool]) { return "B$("$value".ToLowerInvariant())" }
    if ($value -is [int]) {
        $name = $errors[$value + 2146828288]
        return 'S' + (Encode $(if ($name) { $name } else { '#ERROR' }))
    }
    if ($value -is [datetime]) { return 'S' + (Encode $value.ToString('s')) }
    if ($value -is [string]) { return 'S' + (Encode $value) }
    'N' + ([double]$value).ToString('G17', [Globalization.CultureInfo]::InvariantCulture)
}

function Read-Sheet {
    $sheet = Get-Sheet
    Encode $sheet.Name
    if ($request.range) { $grid = $sheet.Range($request.range).Value(10) } else { $grid = $sheet.UsedRange.Value(10) }
    if ($grid -isnot [array]) { return ConvertTo-Cell $grid }
    foreach ($row in 1..$grid.GetLength(0)) {
        $cells = foreach ($column in 1..$grid.GetLength(1)) { ConvertTo-Cell $grid.GetValue($row, $column) }
        $cells -join "`t"
    }
}

function Write-Sheet {
    if ($request.create) {
        $script:document = $office.Workbooks.Add()
        $document.Worksheets.Item(1).Name = $request.sheet
    }
    $sheet = Get-Sheet
    $rows = $request.values.Count
    $columns = $request.values[0].Count
    $grid = New-Object 'object[,]' $rows, $columns
    for ($row = 0; $row -lt $rows; $row++) {
        for ($column = 0; $column -lt $columns; $column++) {
            $value = $request.values[$row][$column]
            $grid[$row, $column] = if ($null -eq $value -or $value -is [string] -or $value -is [bool]) { $value } else { [double]$value }
        }
    }
    $sheet.Cells.Item($request.row, $request.column).Resize($rows, $columns).Value2 = $grid
    if ($request.create) { $document.SaveAs($request.file, 51) } else { $document.Save() }
}

function Invoke-Excel {
    if ($request.action -eq 'new') {
        $script:document = $office.Workbooks.Add()
        $document.SaveAs($request.file, 51)
        return
    }
    if (-not $request.create) {
        $script:document = $office.Workbooks.Open($request.file, 0, $false, $none, 'moffice', $none, $true)
    }
    switch ($request.action) {
        'sheets' { foreach ($sheet in $document.Worksheets) { Encode $sheet.Name } }
        'read' { Read-Sheet }
        'write' { Write-Sheet }
        'export-pdf' { $document.ExportAsFixedFormat(0, $request.out) }
    }
}

function Add-Slides {
    foreach ($entry in $request.slides) {
        $slide = $document.Slides.Add($document.Slides.Count + 1, 12)
        $slide.Shapes.AddTextbox(1, 40, 35, 600, 80).TextFrame.TextRange.Text = ConvertTo-Paragraphs $entry.title
        $slide.Shapes.AddTextbox(1, 40, 140, 600, 300).TextFrame.TextRange.Text = ConvertTo-Paragraphs $entry.body
    }
}

function Invoke-PowerPoint {
    if ($request.action -eq 'create') {
        $script:document = $office.Presentations.Add(0)
        Add-Slides
        $document.SaveAs($request.file, 24)
        return
    }
    $script:document = $office.Presentations.Open($request.file, 0, 0, 0)
    switch ($request.action) {
        'read' {
            foreach ($slide in $document.Slides) {
                $texts = foreach ($shape in $slide.Shapes) {
                    if ($shape.HasTextFrame -and $shape.TextFrame.HasText) { Encode $shape.TextFrame.TextRange.Text }
                }
                if ($texts) { $texts -join "`t" } else { '-' }
            }
        }
        'add-slide' {
            Add-Slides
            $document.Save()
        }
        'export-pdf' { $document.SaveAs($request.out, 32) }
    }
}

if ($request.action -eq 'stop') {
    $process = Get-Process -Id $request.pid -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq $image) {
        $process.Kill()
        $process.WaitForExit()
    }
    Remove-StagedRecovery
    'OK'
    exit
}

try {
    Start-Office
    $answer = @('OK') + @(& "Invoke-$app")
} catch {
    $answer = 'ERROR', (Encode (Get-ErrorText $_))
} finally {
    Stop-Office
    Exit-Gate
}
$answer | ForEach-Object { [Console]::Out.WriteLine($_) }
