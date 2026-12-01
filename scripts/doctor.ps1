# Run in Windows PowerShell (STA). Only inspect capabilities and window handles.
$ErrorActionPreference = 'Stop'
$checks = [ordered]@{}
$wechat = Get-Process -Name Weixin -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1
$checks['WeChat 4.x window'] = if ($wechat -and $wechat.MainModule.FileVersionInfo.ProductMajorPart -eq 4) { 'OK' } else { 'Open the WeChat 4.x main window.' }
try {
    Add-Type -AssemblyName UIAutomationClient
    if (!$wechat) { throw 'No window' }
    $element = [System.Windows.Automation.AutomationElement]::FromHandle($wechat.MainWindowHandle)
    if (!$element.Current.ProcessId) { throw 'No automation element' }
    $checks['UI Automation'] = 'OK'
} catch { $checks['UI Automation'] = 'Open WeChat and run both programs at the same privilege level.' }
try {
    # The Windows Runtime projection used by the plugin lives in Windows PowerShell.
    $probe = {
        $ErrorActionPreference = 'Stop'
        [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime] | Out-Null
        [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
        foreach ($tag in @('zh-Hans-CN', 'zh-CN', 'en-US')) {
            $language = New-Object Windows.Globalization.Language($tag)
            if ([Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)) { exit 0 }
        }
        if ([Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()) { exit 0 }
        exit 1
    }
    & powershell.exe -NoProfile -NonInteractive -Command $probe.ToString()
    if ($LASTEXITCODE -ne 0) { throw 'Unavailable' }
    $checks['Windows OCR'] = 'OK'
} catch { $checks['Windows OCR'] = 'Could not query an OCR language. Check Windows OCR support and language settings.' }
try {
    Add-Type -AssemblyName System.Windows.Forms
    $null = [System.Windows.Forms.Clipboard]::ContainsText()
    $checks['Clipboard access'] = 'OK'
} catch { $checks['Clipboard access'] = 'Run in an interactive Windows session and retry.' }
$checks.GetEnumerator() | ForEach-Object { Write-Output ("{0}: {1}" -f $_.Key,$_.Value) }
if (@($checks.Values | Where-Object { $_ -ne 'OK' }).Count -eq 0) { exit 0 }
exit 1
