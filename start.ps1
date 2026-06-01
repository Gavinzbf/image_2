param(
  [int]$Port = 5177
)

if (-not $env:KIE_API_KEY) {
  $secureKey = Read-Host "请输入 KIE API Key" -AsSecureString
  $plainKeyPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
  try {
    $env:KIE_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($plainKeyPtr)
  }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($plainKeyPtr)
  }
}

$env:PORT = "$Port"
npm start
