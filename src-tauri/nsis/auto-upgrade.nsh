; Lullquill - in-place replacement of a previously installed version.
;
; Tauri's stock NSIS template shows a maintenance page when it detects an
; existing installation. On upgrades that page offers "install before
; uninstalling" and "do not uninstall"; choosing the latter can leave stale
; files behind or allow side-by-side copies. Lullquill keeps exactly one
; installed version: before the new payload is written, the registered
; uninstaller is run silently in place, then the normal Tauri install
; continues at the selected directory.
;
; This file is included by the vendored template `nsis/installer.nsi` and is
; called before `SetOutPath $INSTDIR`, so removing an old directory that equals
; the new install directory is safe: the template recreates it immediately.
;
; History: the previous Lullquill uninstallers already accept `/S` (silent),
; `/UPDATE` (keep shortcuts, AppUserModelId and autostart registrations) and
; `_?=<dir>` (run in place so another installer may finish the cleanup).
; User documents and application data are never removed by this routine.

Var LullquillUpgradeDir
Var LullquillUpgradeExitCode
Var LullquillUpgradeError

LangString LullquillUpgradeRemoving ${LANG_SIMPCHINESE} "正在移除旧版本 Lullquill，请稍候…"
LangString LullquillUpgradeRemoving ${LANG_ENGLISH} "Removing the previous Lullquill version, please wait..."
LangString LullquillUpgradeFailed ${LANG_SIMPCHINESE} "无法自动移除旧版本 Lullquill。安装已取消，请稍后重试；如果仍然失败，请先手动卸载旧版本。"
LangString LullquillUpgradeFailed ${LANG_ENGLISH} "The previous Lullquill version could not be removed automatically. Setup was cancelled; try again, or uninstall the old version manually first."
LangString LullquillUpgradeMissingUninstaller ${LANG_SIMPCHINESE} "检测到旧版本 Lullquill 的文件，但找不到它的卸载程序。安装已取消，请重新安装旧版本并卸载，或手动清理旧版本后重试。"
LangString LullquillUpgradeMissingUninstaller ${LANG_ENGLISH} "Files from a previous Lullquill installation were found, but its uninstaller is missing. Setup was cancelled; reinstall the old version and uninstall it, or remove the old files manually, then try again."

Function LullquillUpgrade
  ; Fresh install: no registered uninstall command for this product.
  Call GetPreviousInstallLocation
  StrCpy $LullquillUpgradeDir "$PreviousInstallDir"
  ${If} $LullquillUpgradeDir == ""
    Return
  ${EndIf}

  ${IfNot} ${FileExists} "$LullquillUpgradeDir\uninstall.exe"
    ; A stale registry entry without program files is harmless: the new
    ; install overwrites the same product registry key. If an old executable
    ; is still present we cannot replace it safely, so stop instead of
    ; creating a second working copy.
    ${If} ${FileExists} "$LullquillUpgradeDir\${MAINBINARYNAME}.exe"
      StrCpy $LullquillUpgradeError "$(LullquillUpgradeMissingUninstaller)"
      Goto lullquill_upgrade_abort
    ${EndIf}
    Return
  ${EndIf}

  ; Never terminate a running editor without the user's consent in an
  ; interactive setup. This is the same Restart Manager prompt Tauri uses;
  ; silent installs (/S) still close it automatically as documented.
  !insertmacro CheckIfAppIsRunning "$LullquillUpgradeDir\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  DetailPrint "$(LullquillUpgradeRemoving)"
  StrCpy $LullquillUpgradeExitCode 0
  ClearErrors
  ExecWait '"$LullquillUpgradeDir\uninstall.exe" /S /UPDATE _?=$LullquillUpgradeDir' $LullquillUpgradeExitCode
  IfErrors lullquill_upgrade_exec_failed
  ${If} $LullquillUpgradeExitCode != 0
    Goto lullquill_upgrade_fail
  ${EndIf}
  ; Guard against an uninstaller that reports success but leaves the binary.
  ${If} ${FileExists} "$LullquillUpgradeDir\${MAINBINARYNAME}.exe"
    Goto lullquill_upgrade_fail
  ${EndIf}

  ; The old uninstaller ran in place (`_?=`), so it cannot delete itself or
  ; its directory. Finish that cleanup here; the template's SetOutPath that
  ; follows recreates $INSTDIR when the old and new locations are identical.
  Delete "$LullquillUpgradeDir\uninstall.exe"
  RMDir "$LullquillUpgradeDir"
  Return

lullquill_upgrade_exec_failed:
  StrCpy $LullquillUpgradeExitCode 2
lullquill_upgrade_fail:
  StrCpy $LullquillUpgradeError "$(LullquillUpgradeFailed)"
lullquill_upgrade_abort:
  IfSilent lullquill_upgrade_fail_silent
  Abort $LullquillUpgradeError
lullquill_upgrade_fail_silent:
  !insertmacro WriteErrorToConsole "$LullquillUpgradeError$\n"
  Abort
FunctionEnd
