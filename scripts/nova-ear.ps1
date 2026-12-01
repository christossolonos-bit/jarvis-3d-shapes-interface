# Listens on the default microphone for the workshop assistant and prints one line per sentence.
#   READY                      the listener is running
#   HEARD <confidence> [<list>] <text>  something said, such as "nova take it apart"
#   QUIET <confidence> [<list>] <text>  something too unclear to act on
#   <list> is which phrases matched: command, talk, free command or free talk
#   ERR <message>              the listener could not start, or lost the microphone
#
# -Sentences  a text file with one quick command per line, without the wake word
# -Flag       a file that exists while the open-palm "listen" gesture is held;
#             then no wake word is needed
# -Wave       a .wav file to listen to in place of the microphone (for tests)
# -Floor      the lowest confidence, from 0 to 1, that counts as heard
param(
  [string]$Sentences = '',
  [string]$Flag = '',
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

  $known = @()
  if ($Sentences -and (Test-Path -LiteralPath $Sentences)) {
    $known = @(Get-Content -LiteralPath $Sentences -Encoding UTF8 | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  }
  if ($known.Count -eq 0) { $known = @('take it apart', 'spin it', 'stop') }

  # Quick commands are a fixed list, heard far more reliably than free speech.
  # Anything else is free speech for Nova. Each comes in two forms:
  # with the wake word (always on), and without it (only while the palm is up).
  function Load([string]$name, [bool]$wake, [bool]$dictation, [int]$priority, [double]$weight) {
    $built = Builder
    if ($wake) { $built.Append((Words @('jarvis', 'hey jarvis', 'nova', 'hey nova'))) }
    if ($dictation) { $built.AppendDictation() } else { $built.Append((Words $known)) }
    $grammar = New-Object System.Speech.Recognition.Grammar -ArgumentList $built
    $grammar.Name = $name
    $grammar.Priority = $priority
    $grammar.Weight = $weight
    $grammar.Enabled = $wake
    $engine.LoadGrammar($grammar)
    return $grammar
  }

  $null = Load 'command' $true $false 10 1.0
  $null = Load 'talk' $true $true 0 0.6
  $freeCommand = Load 'free command' $false $false 9 1.0
  $freeTalk = Load 'free talk' $false $true 0 0.5

  if ($Wave) { $engine.SetInputToWaveFile($Wave) } else { $engine.SetInputToDefaultAudioDevice() }
} catch {
  Say ('ERR ' + $_.Exception.Message)
  exit 1
}

Say 'READY'

while ($true) {
  try {
    # The palm gesture switches on the phrases that need no wake word.
    $free = [bool]($Flag -and (Test-Path -LiteralPath $Flag))
    if ($freeCommand.Enabled -ne $free) {
      $freeCommand.Enabled = $free
      $freeTalk.Enabled = $free
    }
    # Short wait, so the palm switch takes effect quickly. A sentence already started is still heard in full.
    $result = $engine.Recognize([TimeSpan]::FromSeconds(1))
    if ($null -eq $result) {
      if ($Wave) { break }
      continue
    }
    $text = ([string]$result.Text).Trim()
    if (-not $text) { continue }
    $label = if ($result.Confidence -ge $Floor) { 'HEARD' } else { 'QUIET' }
    $list = if ($result.Grammar -and $result.Grammar.Name) { $result.Grammar.Name } else { 'talk' }
    Say ($label + ' ' + (Fixed $result.Confidence) + ' [' + $list + '] ' + $text)
  } catch {
    Say ('ERR ' + $_.Exception.Message)
    if ($Wave) { break }
    Start-Sleep -Seconds 2
  }
}
