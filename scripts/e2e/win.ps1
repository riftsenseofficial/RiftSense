# What the tests need from Windows itself. Only windows of the process that is given are touched.
#   win.ps1 visible <pid>          -> True / False: is the main window on the screen
#   win.ps1 close   <pid>          -> what the X in the taskbar sends
#   win.ps1 quit    <pid>          -> Quit in the menu of the tray icon
#   win.ps1 pick    <pid> <file>   -> types a path into the open file dialog and presses Open
param([string]$What, [int]$Id, [string]$File)
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Win {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
  public static IntPtr Find(int pid, string cls, string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p); if (p != pid) return true;
      var c = new StringBuilder(200); GetClassName(h, c, 200); var t = new StringBuilder(200); GetWindowText(h, t, 200);
      if ((String.IsNullOrEmpty(cls) || c.ToString() == cls) && (String.IsNullOrEmpty(title) || t.ToString() == title)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
if ($What -eq 'pick') {
  $dlg = [IntPtr]::Zero
  for ($i = 0; $i -lt 100 -and $dlg -eq [IntPtr]::Zero; $i++) { Start-Sleep -Milliseconds 100; $dlg = [Win]::Find($Id, '#32770', $null) }
  if ($dlg -eq [IntPtr]::Zero) { throw 'no file dialog' }
  # The dialog is on the screen before its fields are.
  $edit = [IntPtr]::Zero
  for ($i = 0; $i -lt 50 -and $edit -eq [IntPtr]::Zero; $i++) {
    Start-Sleep -Milliseconds 200
    $box = [Win]::GetDlgItem($dlg, 0x47C)
    $combo = [Win]::FindWindowEx($box, [IntPtr]::Zero, 'ComboBox', $null)
    $edit = [Win]::FindWindowEx($combo, [IntPtr]::Zero, 'Edit', $null)
  }
  if ($edit -eq [IntPtr]::Zero) { throw 'no file name field' }
  [void][Win]::SendMessage($edit, 0x000C, [IntPtr]::Zero, $File)                     # WM_SETTEXT
  [void][Win]::PostMessage([Win]::GetDlgItem($dlg, 1), 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) # BM_CLICK on Open
  'picked'
  exit
}
if ($What -eq 'quit') {
  $tray = [Win]::Find($Id, 'tray_icon_app', $null)
  if ($tray -eq [IntPtr]::Zero) { throw 'no tray icon' }
  # The menu numbers its items from 1000 in the order they are made (tray.rs): Open, then Quit.
  [void][Win]::PostMessage($tray, 0x0111, [IntPtr]1001, [IntPtr]::Zero) # WM_COMMAND
  'sent'
  exit
}
$main = [Win]::Find($Id, $null, 'RiftSense E2E')
if ($main -eq [IntPtr]::Zero) { throw 'no main window' }
if ($What -eq 'visible') { [Win]::IsWindowVisible($main) }
elseif ($What -eq 'close') { [void][Win]::PostMessage($main, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero); 'sent' }
else { throw "unknown: $What" }
