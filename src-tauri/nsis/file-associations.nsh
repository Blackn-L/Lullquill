; Lullquill - per-user, additive "Open with" / Default Apps registration.
;
; This hook owns the complete Markdown registration on Windows. We deliberately
; do NOT declare bundle.fileAssociations: Tauri's APP_ASSOCIATE macro also
; overwrites HKCU\Software\Classes\.<ext> default values, and its unconditional
; backup on reinstall can leave a dangling ProgID after uninstall. The macros
; below never write an extension's default value or the protected UserChoice
; hash; they only add Lullquill as an available handler. The user stays in
; control of which app opens Markdown files by default.
;
; Loaded through bundle.windows.nsis.installerHooks. Tauri's SetContext has
; already selected the current-user shell context for our currentUser install
; mode, so SHCTX is HKEY_CURRENT_USER. MAINBINARYNAME is defined by Tauri's
; template before this hook is invoked (the installed binary is lullquill.exe).

!macro NSIS_HOOK_POSTINSTALL
  ; 1. Create our private ProgID (the file class Explorer resolves once the
  ;    user picks Lullquill). Only Lullquill.Markdown lives under this key.
  WriteRegStr SHCTX "Software\Classes\Lullquill.Markdown" "" "Lullquill Markdown 文档"
  WriteRegStr SHCTX "Software\Classes\Lullquill.Markdown\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\Lullquill.Markdown\shell" "" "open"
  WriteRegStr SHCTX "Software\Classes\Lullquill.Markdown\shell\open" "" "Open with Lullquill"
  WriteRegStr SHCTX "Software\Classes\Lullquill.Markdown\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""

  ; 2. List that ProgID as an "Open with" candidate for each Markdown
  ;    extension. The value name is the ProgID and the data is empty. We never
  ;    write the extension's own default value, so existing handlers stay put.
  WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "Lullquill.Markdown" ""
  WriteRegStr SHCTX "Software\Classes\.markdown\OpenWithProgids" "Lullquill.Markdown" ""
  WriteRegStr SHCTX "Software\Classes\.mdown\OpenWithProgids" "Lullquill.Markdown" ""
  WriteRegStr SHCTX "Software\Classes\.mkd\OpenWithProgids" "Lullquill.Markdown" ""

  ; 3. Register the executable itself as a per-user application handler.
  ;    SupportedTypes uses ".ext" value names with empty data.
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "Lullquill"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".md" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".markdown" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".mdown" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".mkd" ""

  ; 4. Advertise the same ProgID in the per-user Default Apps capabilities so
  ;    Settings > Default apps can list Lullquill as a Markdown handler.
  WriteRegStr SHCTX "Software\Lullquill\Capabilities" "ApplicationName" "Lullquill"
  WriteRegStr SHCTX "Software\Lullquill\Capabilities" "ApplicationDescription" "Lullquill Markdown editor"
  WriteRegStr SHCTX "Software\Lullquill\Capabilities\FileAssociations" ".md" "Lullquill.Markdown"
  WriteRegStr SHCTX "Software\Lullquill\Capabilities\FileAssociations" ".markdown" "Lullquill.Markdown"
  WriteRegStr SHCTX "Software\Lullquill\Capabilities\FileAssociations" ".mdown" "Lullquill.Markdown"
  WriteRegStr SHCTX "Software\Lullquill\Capabilities\FileAssociations" ".mkd" "Lullquill.Markdown"
  WriteRegStr SHCTX "Software\Lullquill\Capabilities" "ApplicationIcon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Lullquill" "Software\Lullquill\Capabilities"

  ; Ask Explorer to re-read file associations (macro from FileAssociation.nsh).
  !insertmacro UPDATEFILEASSOC
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Remove only what this hook created. Extension defaults and other apps'
  ; OpenWithProgids/OpenWithList values are never touched.

  ; Drop only Lullquill's candidate under each extension's OpenWithProgids.
  DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "Lullquill.Markdown"
  DeleteRegValue SHCTX "Software\Classes\.markdown\OpenWithProgids" "Lullquill.Markdown"
  DeleteRegValue SHCTX "Software\Classes\.mdown\OpenWithProgids" "Lullquill.Markdown"
  DeleteRegValue SHCTX "Software\Classes\.mkd\OpenWithProgids" "Lullquill.Markdown"

  ; Remove the OpenWithProgids container only if nothing else lives in it now.
  DeleteRegKey /ifempty SHCTX "Software\Classes\.md\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.markdown\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.mdown\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.mkd\OpenWithProgids"

  ; The ProgID and Applications trees are created only by this hook.
  DeleteRegKey SHCTX "Software\Classes\Lullquill.Markdown"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"

  ; Remove our Default Apps advertisement and its capability tree, then the
  ; vendor key only if it is empty (other Lullquill settings would survive).
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Lullquill"
  DeleteRegKey SHCTX "Software\Lullquill\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\Lullquill"

  !insertmacro UPDATEFILEASSOC
!macroend
