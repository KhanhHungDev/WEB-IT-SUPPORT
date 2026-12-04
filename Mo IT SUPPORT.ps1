$ErrorActionPreference = 'Stop'
$webUrl = 'http://127.0.0.1:8091/'
$pythonPath = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$logDirectory = Join-Path $PSScriptRoot 'demo-instance'
$outputLog = Join-Path $logDirectory 'launcher-output.log'
$errorLog = Join-Path $logDirectory 'launcher-error.log'

# Avoid starting two servers when the launcher is clicked repeatedly.
$startupLock = [Threading.Mutex]::new($false, 'Local\WebITSupport-Port8091')
$hasLock = $false

function Test-WebReady {
  try {
    $response = Invoke-WebRequest -Uri $webUrl -UseBasicParsing -TimeoutSec 2 -MaximumRedirection 0
    return ($response.StatusCode -eq 200 -and $response.Content -match '<title>IT Support Demo</title>')
  } catch {
    return $false
  }
}

try {
  try {
    $hasLock = $startupLock.WaitOne([TimeSpan]::FromSeconds(90))
  } catch [Threading.AbandonedMutexException] {
    $hasLock = $true
  }
  if (-not $hasLock) {
    throw 'Đang có một lần mở IT SUPPORT khác. Hãy đợi rồi thử lại.'
  }

  if (-not (Test-WebReady)) {
    $listener = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
      Where-Object { $_.Port -eq 8091 -and $_.Address.ToString() -in @('127.0.0.1', '0.0.0.0', '::') }
    if ($listener) {
      throw 'Cổng 8091 đang được sử dụng nhưng chưa trả về trang IT SUPPORT. Hãy thử lại sau vài giây hoặc kiểm tra tiến trình đang dùng cổng.'
    }
    if (-not (Test-Path -LiteralPath $pythonPath -PathType Leaf)) {
      throw 'Không tìm thấy Python trong .venv. Hãy thiết lập môi trường Python theo README.md.'
    }

    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
    $server = Start-Process -FilePath $pythonPath -ArgumentList '-u', 'server.py' `
      -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput $outputLog -RedirectStandardError $errorLog
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    while (-not (Test-WebReady)) {
      if ($server.HasExited -or [DateTime]::UtcNow -ge $deadline) {
        throw "IT SUPPORT chưa khởi động được. Xem nhật ký tại: $errorLog"
      }
      Start-Sleep -Milliseconds 500
    }
  }

  Start-Process $webUrl
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  exit 1
} finally {
  if ($hasLock) {
    $startupLock.ReleaseMutex()
  }
  $startupLock.Dispose()
}
