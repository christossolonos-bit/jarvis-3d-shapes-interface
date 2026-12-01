# Listens on the default microphone for the workshop assistant and prints one line per sentence.
#   READY                      the listener is running
#   HEARD <confidence> <text>  something said to the assistant, such as "nova take it apart"
#   QUIET <confidence> <text>  something too unclear to act on
#   ERR <message>              the listener could not start, or lost the microphone
#
# -Sentences  a text file with one quick command per line, without the wake word
# -Wave       a .wav file to listen to in place of the microphone (for tests)
# -Floor      the lowest confidence, from 0 to 1, that counts as heard
param(
  [string]$Sentences = '',
  [string]$Wave = '',
  [double]$Floor = 0.55
)

$ErrorActionPreference = 'Stop'

function Say([string]$line) {
  [Console]::Out.WriteLine($line)
  [Console]::Out.Flush()
}

function Fixed([double]$value) {
  return $value.ToString('0.00', [System.Globalization.CultureInfo]::InvariantCulture)
}

try {
  Add-Type -AssemblyName System.Speech
  # English is named here because the Windows default recognizer can be another language.
  $culture = [System.Globalization.CultureInfo]::GetCultureInfo('en-US')
  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine -ArgumentList $culture

  function Builder {
    $made = New-Object System.Speech.Recognition.GrammarBuilder
    $made.Culture = $culture
    return $made
  }

  function Words([string[]]$items) {
    return New-Object System.Speech.Recognition.Choices -ArgumentList (, $items)
  }

  $wake = Words @('jarvis', 'hey jarvis', 'nova', 'hey nova')

  $known = @()
  if ($Sentences -and (Test-Path -LiteralPath $Sentences)) {
    $known = @(Get-Content -LiteralPath $Sentences -Encoding UTF8 | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  }
  if ($known.Count -eq 0) { $known = @('take it apart', 'spin it', 'stop') }

  # Quick commands: a fixed list is heard far more reliably than free speech.
  $commands = Builder
  $commands.Append($wake)
  $commands.Append((Words $known))
  $commandGrammar = New-Object System.Speech.Recognition.Grammar -ArgumentList $commands
  $commandGrammar.Name = 'command'
  $commandGrammar.Priority = 10
  $engine.LoadGrammar($commandGrammar)

  # Anything else after the wake word is free speech for Nova to answer.
  $talk = Builder
  $talk.Append($wake)
  $talk.AppendDictation()
  $talkGrammar = New-Object System.Speech.Recognition.Grammar -ArgumentList $talk
  $talkGrammar.Name = 'talk'
  $talkGrammar.Priority = 0
  $talkGrammar.Weight = 0.6
  $engine.LoadGrammar($talkGrammar)

  if ($Wave) { $engine.SetInputToWaveFile($Wave) } else { $engine.SetInputToDefaultAudioDevice() }
} catch {
  Say ('ERR ' + $_.Exception.Message)
  exit 1
}

Say 'READY'

while ($true) {
  try {
    $result = $engine.Recognize([TimeSpan]::FromSeconds(8))
    if ($null -eq $result) {
      if ($Wave) { break }
      continue
    }
    $text = ([string]$result.Text).Trim()
    if (-not $text) { continue }
    $label = if ($result.Confidence -ge $Floor) { 'HEARD' } else { 'QUIET' }
    Say ($label + ' ' + (Fixed $result.Confidence) + ' ' + $text)
  } catch {
    Say ('ERR ' + $_.Exception.Message)
    if ($Wave) { break }
    Start-Sleep -Seconds 2
  }
}
