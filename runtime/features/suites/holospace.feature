Feature: holospace

  The Prism application in app/ of this folder: the Holospace runtime kernel, loaded only when a holospace first
  runs a Node workload. One request is a kernel word followed by that kernel's fields, and one LexLean module decides
  each kernel. Each claim is every theorem of one module, named in model/ids.toml. The Holospace kernel and the work
  kernel decide the rest; this kernel answers their words invalid.

  @HK-17 @build
  Scenario: A process waits for a synchronous call by Atomics exactly when the page is cross-origin isolated; otherwise a WebAssembly caller waits by JSPI where the engine has it, and any caller by a synchronous request its service worker answers; JSPI never serves a JavaScript caller, and with no way to wait the call is refused, never spun on
    Given the model in app/src/HolospaceBlockingProofs.lex.tex
    When prism-code check proves its 8 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with blocking are answered by the runtime kernel, by HolospaceBlocking

  @HK-18 @build
  Scenario: A workload runs on the in-tab Node runtime only when it is JavaScript or WebAssembly and the runtime provides every built-in it uses; a native addon runs only as its named WebAssembly substitute; anything else goes to a Linux guest only when one is there, and otherwise is refused
    Given the model in app/src/HolospaceBuiltinProofs.lex.tex
    When prism-code check proves its 9 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with builtin are answered by the runtime kernel, by HolospaceBuiltin

  @HK-19 @build
  Scenario: A version comparison for package resolution: a larger major, else minor, else patch is the greater release version; the order is total, antisymmetric and transitive; greater and at most, and less and at least, are complements; a caret match is never below its base, keeps a major above 0 and is exact on 0.0.z; a tilde match lies within the caret match unless the base is 0.0.z; and on major 0 the caret match lies within the tilde match
    Given the model in app/src/HolospaceSemverProofs.lex.tex
    When prism-code check proves its 15 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with semver are answered by the runtime kernel, by HolospaceSemver, as npm's semver 7.7.3 answers them for release versions

  @HK-20 @build
  Scenario: A module resolves only where the runtime kernel allows: never from a URL, never outside the workspace, a built-in only when the runtime provides it, a bare name through node_modules unless the package's exports map hides that subpath, a # specifier only through its package's imports map, and a relative path only as a file
    Given the model in app/src/HolospaceResolveProofs.lex.tex
    When prism-code check proves its 9 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with resolve are answered by the runtime kernel, by HolospaceResolve

  @HK-21 @build
  Scenario: A tree from outside the holospace is taken in only entry by entry as the runtime kernel admits: never a name a file system does not hold (empty, '.', '..', one holding '/' or NUL, one over 255 bytes), never deeper than 256 folders, never a link that leads out of the tree or has no target, and a target only on a link
    Given the model in app/src/HolospaceTreeProofs.lex.tex
    When prism-code check proves its 13 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with tree are answered by the runtime kernel, by HolospaceTree

  @HK-22 @build
  Scenario: A package is fetched only as a version range from the registry, over HTTPS from the registry's own host, for this platform; it is taken into the tree only once its bytes match the registry's integrity; tampered bytes refuse the install, and an optional package that cannot be had is skipped
    Given the model in app/src/HolospaceInstallProofs.lex.tex
    When prism-code check proves its 13 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with install are answered by the runtime kernel, by HolospaceInstall

  @HK-40 @build
  Scenario: An install replaces a package only by its WebAssembly build, only esbuild or rollup; adds only beside next its compiler's WebAssembly build; leaves out only Next.js's native compiler packages; and does any of these only when asked for by a version range
    Given the model in app/src/HolospaceSubstituteProofs.lex.tex
    When prism-code check proves its 10 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with substitute are answered by the runtime kernel, by HolospaceSubstitute

  @HK-984 @build
  Scenario: Given the host's labels for the window's origin (self, declared, undeclared or none, from the grant's origins) and its room (from the count of open windows against the grant's windows), both computed by shell/electron/decide.mjs, decide whether an Electron app in a tab may open the window: only on its own files or a declared origin, and only with room
    Given the model in app/src/HolospaceAppwindowProofs.lex.tex
    When prism-code check proves its 5 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with appwindow are answered by the runtime kernel, by HolospaceAppwindow

  @HK-985 @build
  Scenario: Given the host's label for whether the grant declares dialogs (from the grant, by shell/electron/decide.mjs), decide whether an Electron app in a tab may show an open or save dialog: only when it does
    Given the model in app/src/HolospaceAppdialogProofs.lex.tex
    When prism-code check proves its 3 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with appdialog are answered by the runtime kernel, by HolospaceAppdialog

  @HK-986 @build
  Scenario: Given the host's label for a path (root, pick, escape, outside or none), computed by shell/electron/decide.mjs's normalisePath and the grant's roots and the person's picks in JavaScript, not proved here, decide whether an Electron app in a tab may read or write a file of the person's: only for a path labelled root or pick, never one labelled escape
    Given the model in app/src/HolospaceAppfileProofs.lex.tex
    When prism-code check proves its 5 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with appfile are answered by the runtime kernel, by HolospaceAppfile

  @HK-987 @build
  Scenario: Given the host's label for an origin (self, declared, undeclared or none, from the grant's origins, by shell/electron/decide.mjs), decide whether an Electron app's main process in a tab may fetch from it: only one labelled declared
    Given the model in app/src/HolospaceAppfetchProofs.lex.tex
    When prism-code check proves its 4 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with appfetch are answered by the runtime kernel, by HolospaceAppfetch

  @HK-988 @build
  Scenario: Given the host's label for whether the grant declares links out (by shell/electron/decide.mjs), decide whether an Electron app in a tab may open a link outside it: only when it does
    Given the model in app/src/HolospaceAppexternalProofs.lex.tex
    When prism-code check proves its 2 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with appexternal are answered by the runtime kernel, by HolospaceAppexternal

  @HK-989 @build
  Scenario: Given the host's label for an ipc channel (declared, undeclared or none, from the grant's channels, by shell/electron/decide.mjs), decide whether a message between an Electron app's windows and its main process in a tab may pass: only on one labelled declared
    Given the model in app/src/HolospaceAppipcProofs.lex.tex
    When prism-code check proves its 3 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with appipc are answered by the runtime kernel, by HolospaceAppipc

  @HK-990 @build
  Scenario: Refuse by name each Electron feature a browser cannot give: sendSync, custom protocols, autoUpdater, Tray, globalShortcut, native menus, the single-instance lock and native addons
    Given the model in app/src/HolospaceAppapiProofs.lex.tex
    When prism-code check proves its 8 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with appapi are answered by the runtime kernel, by HolospaceAppapi
