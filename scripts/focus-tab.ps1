# Finds an open browser tab whose title contains -Match, selects it, and prints the window to bring forward.
#   FOUND <window handle>   the tab was selected in that window
#   NONE                    no open tab matched (or the browser is not running)
#   ERR <message>
#
# -Match    text in the tab title, such as "YouTube"
# -Process  the browser's process name, such as "brave", "chrome" or "msedge"
# -Count    only print how many tabs are open, for tests (titles are never printed)
param(
  [string]$Match = '',
  [string]$Process = 'brave',
  [switch]$Count
)

$ErrorActionPreference = 'Stop'

try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $A = [System.Windows.Automation.AutomationElement]
  $TreeScope = [System.Windows.Automation.TreeScope]

  $ids = @(Get-Process -Name $Process -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  if ($ids.Count -eq 0) { Write-Output 'NONE'; exit 0 }

  # The browser's top-level windows.
  $windows = $A::RootElement.FindAll($TreeScope::Children, [System.Windows.Automation.Condition]::TrueCondition) |
    Where-Object { $ids -contains $_.Current.ProcessId -and $_.Current.ClassName -like 'Chrome_WidgetWin*' }

  $tabType = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
  $total = 0
  foreach ($window in $windows) {
    $tabs = $window.FindAll($TreeScope::Descendants, $tabType)
    $total += $tabs.Count
    if ($Count) { continue }
    foreach ($tab in $tabs) {
      if ($tab.Current.Name -notlike "*$Match*") { continue }
      $done = $false
      try {
        $tab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
        $done = $true
      } catch {}
      if (-not $done) {
        try {
          $tab.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
          $done = $true
        } catch {}
      }
      if (-not $done) {
        # Last resort: click the middle of the tab.
        $point = $tab.GetClickablePoint()
        Add-Type -Namespace J -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e);'
        [J.Mouse]::SetCursorPos([int]$point.X, [int]$point.Y) | Out-Null
        [J.Mouse]::mouse_event(2, 0, 0, 0, 0); [J.Mouse]::mouse_event(4, 0, 0, 0, 0)
      }
      Write-Output ('FOUND ' + $window.Current.NativeWindowHandle)
      exit 0
    }
  }
  if ($Count) { Write-Output ("TABS $total in $(@($windows).Count) windows"); exit 0 }
  Write-Output 'NONE'
} catch {
  Write-Output ('ERR ' + $_.Exception.Message)
}
