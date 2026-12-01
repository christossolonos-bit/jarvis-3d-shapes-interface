# Checks the voice listener without a microphone.
# Each phrase is spoken by the Windows voice into a .wav file, and the listener reads that file.
# This measures a clear computer voice. A real voice in a real room scores lower.
param([double]$Floor = 0.6)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

$ear = Join-Path $PSScriptRoot 'lyra-ear.ps1'
$work = Join-Path $env:TEMP 'jarvis-voice-check'
New-Item -ItemType Directory -Force -Path $work | Out-Null

$names = Join-Path $work 'names.txt'
@(
  'calculator', 'notepad', 'paint', 'file explorer', 'edge', 'google chrome', 'visual studio code',
  'youtube', 'google', 'gmail', 'github', 'wikipedia', 'netflix', 'reddit', 'news', 'weather', 'spotify'
) | Set-Content -LiteralPath $names -Encoding UTF8

# The second value is the text the listener should print, or '' when it should stay silent.
$cases = @(
  @('Jarvis, open calculator', 'jarvis open calculator'),
  @('Jarvis, open YouTube', 'jarvis open youtube'),
  @('Hey Jarvis, go to GitHub', 'hey jarvis go to github'),
  @('Jarvis, close notepad', 'jarvis close notepad'),
  @('Jarvis, move the calculator left', 'jarvis move the calculator left'),
  @('Jarvis, make youtube bigger', 'jarvis make youtube bigger'),
  @('Lyra, open notepad', 'lyra open notepad'),
  @('Jarvis, search for funny cat videos', 'jarvis search for funny cat videos'),
  @('The weather is nice today, so we should go for a walk.', ''),
  @('Can you open the window? It is warm in here.', ''),
  @('I started the calculator yesterday and it was fine.', '')
)

$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$failed = 0
$index = 0
foreach ($case in $cases) {
  $index += 1
  $wave = Join-Path $work ("case-$index.wav")
  $voice.SetOutputToWaveFile($wave)
  $voice.Speak($case[0])
  $voice.SetOutputToNull()

  $lines = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ear -Names $names -Wave $wave -Floor $Floor)
  $heard = @($lines | Where-Object { $_ -like 'HEARD *' })
  $got = if ($heard.Count) { ($heard[0] -replace '^HEARD \S+ ', '').ToLower() } else { '' }
  $ok = $got -eq $case[1]
  if (-not $ok) { $failed += 1 }
  $mark = if ($ok) { 'pass' } else { 'FAIL' }
  Write-Output ("{0}  said: {1}" -f $mark, $case[0])
  foreach ($line in $lines) { if ($line -ne 'READY') { Write-Output ("        " + $line) } }
}
$voice.Dispose()

Write-Output ''
Write-Output ("{0} of {1} passed" -f ($cases.Count - $failed), $cases.Count)
if ($failed) { exit 1 }
