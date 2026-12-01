# Listens on the default microphone and prints one line per spoken command.
#   READY                    the listener is running
#   HEARD <confidence> <text>  a command, such as "jarvis open calculator"
#   QUIET <confidence> <text>  a command that was too unclear to act on
#   ERR <message>            the listener could not start, or lost the microphone
#
# -Names  a text file with one app or page name per line
# -Wave   a .wav file to listen to in place of the microphone (for tests)
# -Floor  the lowest confidence, from 0 to 1, that counts as heard
param(
  [string]$Names = '',
  [string]$Wave = '',
  [double]$Floor = 0.6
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

  # A fixed set of sentences is far more accurate than free dictation.
  # Free dictation is used only for the words after "search for" and "remember".
  function CommandGrammar([string[]]$known) {
    $things = Words $known
    $the = Builder
    $the.Append((Words @('the', 'my')))

    $open = Builder
    $open.Append((Words @('open', 'launch', 'start', 'show', 'show me', 'bring up', 'pull up')))
    $open.Append($the, 0, 1)
    $open.Append($things)

    $close = Builder
    $close.Append((Words @('close', 'quit', 'remove', 'delete')))
    $close.Append($the, 0, 1)
    $close.Append($things)

    $move = Builder
    $move.Append('move')
    $move.Append($the, 0, 1)
    $move.Append($things)
    $move.Append((Words @('left', 'right', 'up', 'down')))

    $size = Builder
    $size.Append('make')
    $size.Append($the, 0, 1)
    $size.Append($things)
    $size.Append((Words @('bigger', 'larger', 'smaller')))

    $visit = Builder
    $visit.Append((Words @('go to', 'visit', 'take me to')))
    $visit.Append($the, 0, 1)
    $visit.Append($things)

    $search = Builder
    $search.Append((Words @('search for', 'look up', 'google')))
    $search.AppendDictation()

    $play = Builder
    $play.Append((Words @('play', 'watch')))
    $play.AppendDictation()

    $note = Builder
    $note.Append('remember')
    $note.AppendDictation()

    $fixed = Builder
    $fixed.Append((Words @('hello', 'help', 'what can you do', 'what do you remember')))

    $any = New-Object System.Speech.Recognition.Choices
    foreach ($item in @($open, $close, $move, $size, $visit, $search, $play, $note, $fixed)) {
      $any.Add([System.Speech.Recognition.GrammarBuilder[]]@($item))
    }

    $top = Builder
    $top.Append((Words @('jarvis', 'hey jarvis', 'lyra', 'hey lyra')))
    $top.Append($any)
    return New-Object System.Speech.Recognition.Grammar -ArgumentList $top
  }

  $known = @()
  if ($Names -and (Test-Path -LiteralPath $Names)) {
    $known = @(Get-Content -LiteralPath $Names -Encoding UTF8 | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  }
  if ($known.Count -eq 0) { $known = @('calculator', 'notepad') }

  try {
    $engine.LoadGrammar((CommandGrammar $known))
  } catch {
    # A name the recognizer cannot pronounce stops the whole list. Keep the plain ones.
    $plain = @($known | Where-Object { $_ -match '^[a-z ]+$' })
    if ($plain.Count -eq 0) { $plain = @('calculator', 'notepad') }
    $engine.LoadGrammar((CommandGrammar $plain))
  }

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
