# Changelog

All notable changes to the Integrated Browser MCP extension are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Fixed
- **Discord no longer asks for a login in every new tab.** Discord compares the size of the window with the size of the page, and takes a large difference for open developer tools. It then hides its login from other tabs. In VS Code a page is one panel of a larger window, so the check was often wrong. In tabs that the bridge opens, `window.outerWidth` and `window.outerHeight` now return the size of the page. In a tab that a page opens itself, such as a popup, this can start at the second page. Context: [#32](https://github.com/thimo/vscode-integrated-browser-mcp/issues/32).
- **Without the proposed browser API, the first `browser_navigate` no longer loads the page twice.** The bridge opened its tab on the page and then navigated to it again. It now opens an empty tab first.

## [0.11.0] — 2026-12-25

### Added
- **Agents can answer JavaScript dialogs with the new `browser_dialog` tool (`POST /dialog`).** An `alert`, `confirm` or `prompt` stops the page until it is answered. Before, `browser_click` reported success without mentioning the dialog, and a script that opened one waited until someone answered it on screen or the call timed out. `browser_click`, `browser_drag`, `browser_type` and `browser_press_key` now return an open dialog as `dialog`, every other call that needs the page fails at once with the text of the dialog, and `browser_tab_list` shows it. A `prompt` only opens in VS Code 1.148 and newer.

### Changed
- **The note that `browser_press_key` returns for Escape now names the VS Code versions it applies to.** VS Code [fixed](https://github.com/microsoft/vscode/pull/354628) that Escape does not close popovers and dialogs, but the fix is not in 1.151. Escape together with Ctrl, Cmd or Alt gets the general note about shortcuts.

### Fixed
- **`browser_click` and `browser_drag` are no longer slow in a tab that is not visible.** A page that does not render confirms a mouse move only after 5 seconds in VS Code 1.151, so a click in a tab behind another one took 5 seconds and a drag took that long for every step. They now wait at most 50 milliseconds per move in such a tab.
- **`browser_click` and `browser_drag` no longer hang under `browser_emulate` with `mobile: true`.** Touch emulation turned the mouse press into a touch that the mouse release never ended. The page saw a long press, VS Code opened its context menu, and the call did not return. Under touch emulation both tools now send touch input: a click is a tap and a drag is a touch move, and both return `method: "touch"`. A right click is refused under touch emulation, because touch has no right button. Context: [#31](https://github.com/thimo/vscode-integrated-browser-mcp/issues/31).

## [0.10.1] — 2026-12-01

Contributed by [@d8xa](https://github.com/d8xa) (#28). Thanks!

### Fixed
- **MCP clients started by an extension now reach the browser of their own VS Code window.** The MCP server now finds that window through its parent processes. It looks them up in the background as soon as it starts, so a slow lookup (for example through PowerShell on Windows) does not block the server. A browser call only waits if the lookup is still running. Before, it could pick the wrong window in 3 cases. When the correct window had no folder open, it could take the newest window, or the window whose folder contains the `cwd` most narrowly. When the same folder was open in 2 windows, it could take the newer one. When another window's folder contained the `cwd` more narrowly than the own window's folder, it could take that window. Clients started from a terminal are still routed by working directory. Context: [#28](https://github.com/thimo/vscode-integrated-browser-mcp/pull/28).

## [0.10.0] — 2026-12-01

Contributed by [@devbartwagner](https://github.com/devbartwagner) (#29). Thanks!

### Added
- **`browser_click` / `POST /click` can right-click.** The new optional `button` parameter takes `left` (default) or `right`. A right click sends real mouse input with button 2, so the page receives trusted `mousedown`, `contextmenu` and `mouseup` events and can open its own context menu. On a page without its own menu, VS Code's browser menu opens and stays open until the next click. `script: true` cannot right-click and returns an error when combined with `button: "right"`.

## [0.9.3] — 2026-11-28

Contributed by [@d8xa](https://github.com/d8xa) (#27). Thanks!

### Added
- **New setting `integratedBrowserMcp.nodePath`.** It sets the Node binary that MCP clients inside VS Code start the MCP server with, for when `node` is not on VS Code's PATH (for example with nvm, asdf or a conda env).

### Changed
- **An existing MCP server entry in `~/.claude.json` is no longer overwritten.** The extension adds the entry when it is missing and leaves an existing one alone, as it already did for Codex. A hand-edited entry, for example one with the absolute path of a Node binary, was previously reset to `node` on every start.

## [0.9.2] — 2026-11-21

Contributed by [@Dunigan](https://github.com/Dunigan) (#25, #26). Thanks!

### Security
- **Web pages can no longer call the HTTP API.** Binding to `127.0.0.1` does not stop a web page from reaching a TCP port on the same machine: a page whose hostname is rebound to loopback (DNS rebinding) is same-origin to the browser, and could reach `/eval`, `/navigate` and `/download/set`. The bridge now answers 403 to any request with an `Origin` header, a `Host` that is not `127.0.0.1`, `localhost` or `[::1]`, or a `Sec-Fetch-Site` header other than `none`. The bundled MCP server, curl and scripts send none of these and are unaffected; a page that called the API from its own JavaScript on purpose is now refused. This matters on `integratedBrowserMcp.transport: "tcp"` and on the TCP fallback; the default unix socket was never reachable from a page. Context: [#26](https://github.com/thimo/vscode-integrated-browser-mcp/pull/26).

### Fixed
- **`~/.claude.json` could be replaced by a file holding only the bridge's own MCP entry.** On startup the extension reads that file, adds its entry and writes it back. Any read or parse failure was treated as "the file does not exist yet", so a file caught mid-write by Claude Code, or one with a trailing comma or a BOM, was overwritten and the user's projects and other MCP servers were gone. Only a missing file now starts fresh; in every other case the file is left untouched and the reason is logged. Context: [#25](https://github.com/thimo/vscode-integrated-browser-mcp/pull/25).
- **A tab whose CDP session failed to start or closed stayed registered.** On the proposed-API path there is no reconnect, so such a tab kept the bridge from opening a new one and every call returned "CDP not connected" until the window was reloaded. The tab is now dropped, and a tab the bridge opened itself is closed when it cannot be driven.
- **The fallback path could attach to the root debug session.** Only the child session carries the CDP proxy; attaching to a focused root launcher session spent about a minute on failing retries. The active session is now resolved to its child first.
- **`browser_network` lost the status of redirect hops.** Chromium reuses one request id across a redirect chain, so only the last hop got a status, and once the first hop left the 200-entry buffer the last hop no longer recorded its response either. Every hop now reports its own status.
- **A download announced under both `Page.*` and `Browser.*` appeared twice in `browser_downloads`**, with one copy stuck on `inProgress`.
- **`browser_emulate` with `mobile: true` fell back to the deprecated `Page.*` override on pages without a viewport meta tag.** The check compared the requested width to `innerWidth`, which in mobile mode is the layout viewport (980 or more on such a page). It now reads the visual viewport.

### Changed
- **`browser_scroll` / `POST /scroll` with a `selector` that matches nothing now fails with `Element not found`** instead of answering `scrolled: true`, in line with `browser_click` and `browser_type`.

## [0.9.1] — 2026-10-16

Contributed by [@tianlang0704](https://github.com/tianlang0704) (#24), including the Windows verification. Thanks!

### Fixed
- **Window selection and workspace-scoped paths now match a workspace by real path and with a case-insensitive drive letter.** The bundled MCP server picks the VS Code window whose workspace contains its working directory by comparing path strings. Node reports the Windows drive letter in uppercase (`D:\…`) while VS Code stores the workspace with it lowercased (`d:\…`), and a workspace opened through a symlink (`/tmp` → `/private/tmp` on macOS) never string-matched either. With two windows open that compare failed and the server silently fell back to the newest window, driving a browser in the wrong one. The same compare guards `outputPath` on `browser_markdown` and the directory of `browser_download_set`, so an absolute path built from the caller's cwd was rejected as outside the workspace for the same reason. Both now resolve symlinks and normalise the drive letter before comparing; on a case-insensitive volume a window is also matched by folded case as a fallback. The write-scope check does not guess at case beyond the drive letter for paths that do not exist yet; an existing folder passes under any casing because its real path is compared, which is the same folder. Context: [#24](https://github.com/thimo/vscode-integrated-browser-mcp/pull/24).

## [0.9.0] — 2026-10-04

Contributed by [@Balestrino](https://github.com/Balestrino) (#23). Thanks!

### Added
- **Codex CLI is configured automatically.** Codex reads neither the VS Code MCP provider nor `~/.claude.json`, so until now the bridge could be running while Codex had no browser tools. On bridge startup the extension runs `codex mcp list --json` and, if no `integrated-browser-mcp` entry exists, registers the bundled MCP server with `codex mcp add`. An existing entry with that name is left untouched. If the `codex` binary can't be found, this is logged and skipped; the README has the manual command, including a PowerShell variant for Windows, where automatic registration with an npm `codex.cmd` install is not verified. Restart a running Codex session to pick up the new server.

## [0.8.0] — 2026-10-01

### Added
- New `browser_drag` tool and `POST /drag` endpoint: drags from one point/element to another with the mouse button genuinely held down (`Input.dispatchMouseEvent` press → interpolated `mouseMoved` with `buttons:1` → release at the target), so pointer-capture-based drag interactions — sliders, sortable lists, resize handles — actually engage. `from`/`to` accept a CSS selector or `{x, y}`; `steps` (default 10, 1-100) controls how many intermediate moves are dispatched. Context: [#21](https://github.com/thimo/vscode-integrated-browser-mcp/issues/21).
- New `browser_press_key` tool and `POST /press` endpoint: dispatches a real `keyDown`/`keyUp` pair for Escape, Enter, Tab, arrow keys, Home/End/PageUp/PageDown, F1-F12, or any single printable character, with optional `modifiers` (Alt/Control/Meta/Shift) and an optional `selector` to focus first. There was previously no way to send a bare keypress at all — `browser_type` only inserts text and optionally an Enter on submit — so a custom widget driven by arrow keys, or a page that handles Escape itself, was simply unreachable. One limit is VS Code's, not the bridge's: the integrated browser's preload intercepts trusted Escape, F-keys and most Ctrl/Cmd/Alt chords at window level and forwards them to the workbench, after page listeners have run but before the browser's native default — so Escape reaches your `keydown` handler yet does not light-dismiss a popover or close a `<dialog>`, for a physical key press just as for this tool. The response says so in a `note`; `browser_eval` with `hidePopover()` / `requestClose()` covers that case. Context: [#21](https://github.com/thimo/vscode-integrated-browser-mcp/issues/21).
- `browser_emulate` / `POST /emulate` gain `colorScheme` (`dark` / `light` / `none`) to emulate `prefers-color-scheme`, independent of the width/height metrics override — pass either, both, or `{reset:true}` to clear everything. The response includes `colorSchemeApplied`, verified with a `matchMedia` probe rather than assumed: VS Code's `BrowserTab` CDP surface has silently dropped `Emulation.*` parameters before (that's why `/emulate`'s width/height path already falls back from `Emulation.setDeviceMetricsOverride` to the deprecated `Page.*` equivalent), so a dark-mode screenshot test needs a way to tell "the override didn't take" apart from "the page genuinely renders like this". Context: [#21](https://github.com/thimo/vscode-integrated-browser-mcp/issues/21).
- Uncaught exceptions now flow into the console buffer. `Runtime.exceptionThrown` was the one CDP console-adjacent event the bridge didn't listen for — a page crashing with an unhandled error left `browser_console` silent, so an agent debugging a broken page had to notice the breakage some other way and guess at the cause. Entries carry `type: "exception"`, and `text` is the full message + stack trace when Chromium provides one (`exceptionDetails.exception.description`), falling back to the bare thrown value otherwise. Context: [#21](https://github.com/thimo/vscode-integrated-browser-mcp/issues/21).
- **Per-session tab isolation.** Several Claude Code sessions talking to the same bridge no longer share one global "active tab": each bundled MCP server process now sends a per-process `X-Bridge-Client` id on every request, and the bridge tracks each session's own active tab and tab ownership separately. Previously, a tabId-less call from one session could load over another session's page, and opening a tab in one session silently redirected the other's next tabId-less call. Omitting `tabId` now always targets your own session's tab; passing an explicit `tabId` still reaches any tab, which is how a tab gets handed from one session to another. `browser_navigate` with no `tabId` opens a fresh tab for a session that doesn't have one yet, instead of hijacking another session's. Direct HTTP callers that don't send the header are unaffected ("legacy", global-pointer behaviour as before). On the debug-session fallback path (no proposed API), where there is only ever one tab and per-session tabs are impossible, that tab is instead locked to whichever session is using it — a lease refreshed by that session's own requests and released when it exits or after 5 minutes idle; a controlling call from another session is refused with a clear "in use" error, while reads stay unblocked. `browser_console`, `browser_network`, `browser_downloads` and `browser_network_clear` without `tabId` likewise cover only your session's own tabs. New `POST /client/release` endpoint for a session to announce it is done. See [Per-session tab isolation](README.md#per-session-tab-isolation).

### Fixed
- **`browser_emulate` at a browser or window zoom other than 100% produced a scaled viewport.** At 125% zoom, `{ width: 1440, height: 900 }` gave the page `innerWidth` 1152 (= 1440 / 1.25) and `devicePixelRatio` 1.25: Chromium applies the override in device pixels, so the zoom factor multiplied into both. The bridge then also misread the mismatch as "the transport dropped the width" and fell back to the deprecated `Page.*` path, which is scaled the same way. The zoom factor is recoverable from the probe (`devicePixelRatio / requested deviceScaleFactor`, cross-checked against `width / innerWidth`), so the override is now re-applied pre-scaled and the page sees exactly what was asked for; the response carries `zoom` when compensation kicked in. Reported in [#21](https://github.com/thimo/vscode-integrated-browser-mcp/issues/21), tracked as [#22](https://github.com/thimo/vscode-integrated-browser-mcp/issues/22).

### Changed
- **`browser_click` / `POST /click` sends real mouse input instead of calling `el.click()` in JS.** A scripted click never fires the browser's own pointer-capture or light-dismiss machinery: `setPointerCapture` only takes effect while a real button is held, and clicking outside a popover to close it did nothing because no real pointer event ever reached the document ([#21](https://github.com/thimo/vscode-integrated-browser-mcp/issues/21)). The element is scrolled into view, then `Input.dispatchMouseEvent` moves, presses, and releases at its centre point; the response reports `{ x, y, method: "input", covered }`, where `covered: true` flags that another element was on top of the click point (a real click still lands there, same as a user's would — this is information, not a failure). Pass `script: true` to restore the previous `el.click()` behaviour, still needed for a zero-size/undisplayed element or a deliberate click-through.

## [0.7.0] — 2026-08-23

Most of this release was contributed by [@RyanEwen](https://github.com/RyanEwen) (#6, #8) — sharing enforcement, the socket transport, and a series of fixes from live testing. Thanks!

### Breaking changes
- **Agents can no longer drive tabs you opened yourself.** See *Security* below for the reasoning. Set `integratedBrowserMcp.allowAllExistingTabs` to `true` for the old behaviour. This replaces the never-released `enforceSharing`, which said the same thing inverted; an explicit `enforceSharing: false` migrates to `allowAllExistingTabs: true`, so anyone who deliberately chose the permissive mode keeps it.
- **The bridge now listens on a unix socket (named pipe on Windows) instead of a TCP port.** Access control becomes filesystem permissions (owner-only socket in a `0700` directory under `~/.integrated-browser-mcp/sockets/`) rather than "we bound to loopback": nothing is network-bound, there is no port to scan, and no unauthenticated `/eval` endpoint reachable by every local process. The bundled MCP server discovers the socket automatically, so **Claude Code and other MCP clients are unaffected**. Direct HTTP callers change from `curl http://127.0.0.1:3788/status` to `curl --unix-socket ~/.integrated-browser-mcp/sockets/<id>.sock http://localhost/status` (the exact path is in the instance file). Set `integratedBrowserMcp.transport` to `"tcp"` to restore the old behavior wholesale; `"auto"` (default) falls back to TCP where a socket cannot be created.
- **`browser_snapshot` returns a compact, pruned projection instead of the raw AX tree.** A single ordinary SPA page previously produced ~291k characters, blowing the model's token ceiling. Ignored nodes, unnamed non-actionable wrappers, and duplicate `InlineTextBox`/`LineBreak` nodes are dropped; each node is flattened to `{ nodeId, role, name, value?, … }` — ~98% smaller on a representative tree. New params: `selector`, `interactiveOnly`, `limit` (default 1500), `includeIgnored`, and `full: true` to get the old raw dump back.

### Added
- `browser_pixel` MCP tool and `POST /pixel` endpoint: sample on-screen colours at a point or an element's centre, returned as `{ hex, r, g, b, a }`. Sampled from the composited screenshot, so it works on WebGL canvases where in-page readback silently returns black (cleared drawing buffer) — a trap, not an error, since the in-page call succeeds with plausible-looking data.
- The buffered console, network, and download logs — the capabilities VS Code's own browser toolset lacks — are contributed as VS Code language model tools (`integratedBrowser_console` / `_network` / `_downloads` / `_tabs`), so Copilot can use them alongside its native browser tools. Feature-detected and non-fatal on older builds.
- The bundled MCP server is also offered to VS Code-hosted MCP clients via `lm.registerMcpServerDefinitionProvider`, instead of relying solely on writing `~/.claude.json`.
- `integratedBrowserMcp.transport` setting: `auto` (socket, TCP fallback) / `socket` (fail rather than open a port) / `tcp`.
- `browser_tab_open` accepts `beside: true` to open in a split editor group; `browser_tab_list` entries carry the tab's favicon as `icon` — a theme-icon id, a URL, or `data:<media type>` for one inlined in the page. The payload of an inlined favicon is dropped: they run to 8 KB of base64 per tab, which dwarfed every other field in the listing and buys an agent nothing, since it cannot look at an image it can only copy.

### Changed
- **Settings and commands moved from the `browserBridge.*` namespace to `integratedBrowserMcp.*`**, to match the extension name. The three settings that shipped under the old name (`httpPort`, `autoStart`, `browserType`) migrate transparently: an existing `browserBridge.*` value in your settings.json still takes effect (read as a fallback) and the old keys are marked deprecated pointing to the new ones. The old command ids (`browserBridge.start` / `.stop` / `.status` / `.openInBrowser`) stay registered as aliases so existing keybindings keep working. Move settings to the new keys at your convenience; the legacy keys will be removed in a future release.
- **Tab marking is now scoped to tabs the bridge opened, and configurable via `integratedBrowserMcp.tabIndicator`** (`number` (default) / `marker` / `off`). Previously the `(N) ` prefix was applied on adoption — and since the bridge attaches to *every* integrated browser tab in the window, that stamped a prefix onto pages the user had opened themselves. Pages you open are now never touched, and only bridge-opened tabs consume a number (so the agent's first tab is `(1)` even with your own tabs open). `marker` shows a fixed symbol (`integratedBrowserMcp.tabIndicatorMarker`) without implying an ordering; setting changes apply immediately, and switching to `off` restores the original titles.
- **A tab's number now means "an agent has worked here", not "the bridge opened this".** A tab is numbered and marked the first time an agent acts on it — navigate, click, type, scroll, eval — and keeps that number until it closes. Reading a page claims nothing; a screenshot leaves no trace. Access is unaffected and still follows who opened the tab: marking and permission are separate flags, so an agent can never mark its way into a page it is not allowed to drive. (Releasing the number again when the user navigates the tab themselves was built and then dropped: the number is an address — "reload browser 2" — so letting the user's own interaction dissolve it removes the label exactly when it is being used, and it made a visible label depend on guessing who caused a navigation, which CDP does not report.)
- A tab opened *from* a bridge-owned tab via a `target="_blank"` link or `window.open()` inherits bridge-ownership: it gets a number and stays drivable. Only children of the bridge's own tabs inherit, so a page in one of your tabs cannot spawn a drivable one. (The right-click "Open link in new tab" gesture carries no opener in Chromium, so tabs opened that way are not covered.)
- `/navigate` now returns `{ tabId, url, title }` alongside the CDP result.

### Security
- **Agents no longer reach the tabs you opened yourself.** The bridge attaches over CDP to every `BrowserTab` in the window, so an agent could read and drive pages you had merely left open — and VS Code's share/unshare could not stop it, because the proposed `browser` API exposes no sharing state at all. Installing an extension should not silently widen what an agent can see, so the restriction is now the default: tabs the bridge did not open are detached and calls on their `tabId` fail, while `browser_tab_open` / `browser_navigate` keep working, so agents are not blocked. `integratedBrowserMcp.allowAllExistingTabs` turns it off when you *do* want an agent in your own tabs, and `/status` reports `tabAccess: { allowAllExistingTabs, mode, note }`. (URL-matching against VS Code's shared-page listing was considered and dropped: a URL identifies content, not a principal, so a page could navigate itself to a "shared" URL to acquire access.) The same rule holds on the fallback path used by a normally-installed build: a browser debug session the bridge did not launch is no longer adopted as its own — with the setting off it is not attached at all, and the bridge launches its own browser on first use instead.

### Fixed
- **A call that lands in another VS Code window now says so.** When no window is registered for the MCP client's working directory — the folder is not open anywhere, or its bridge did not start — discovery falls back to the most recently started window. That fallback is right with one window open and silently wrong with six: `browser_navigate` reported a plain success while the tab appeared in an unrelated window, and nothing in `browser_status` named the window being driven. `browser_navigate` and `browser_tab_open` now return a `Bridge note:` line whenever the target was picked by fallback and more than one window is running a bridge, and `browser_status` always reports `bridge: { workspace, pid, endpoint, matchedBy, cwd, windowsRunningBridge }`. Routing is unchanged — the fallback still works, it is just no longer invisible. `/status` also reports the answering window's `workspace` for direct HTTP callers.
- **The MCP server VS Code spawns is pinned to the window that offered it.** The server definition carried no endpoint, so the spawned process fell back to discovery — which matches on working directory, and the extension host's is not the workspace. With more than one window open the match failed and the newest bridge won, so an agent could drive another window's browser and have `browser_download_set` resolve paths against that window's workspace, all reporting success. The definition now passes the live socket path (or port) in the environment.
- **The bridge no longer wedges itself after a lost connection.** When reconnection gave up it cleared the session identity that every cleanup path matches on, so the dead tab stayed in the list: `tabCount` never returned to zero, the lazy relaunch never fired, and every call answered "CDP not connected" until VS Code was restarted — while `browser_status` reported the same `cdp: disconnected` that is normal before the first call. The tab is now dropped, and a session the bridge launched is terminated with it.
- **`browser_eval` no longer fails on expressions that return nothing.** `JSON.stringify(undefined)` is not a string, so a void expression produced a tool result with no text and the client rejected the whole call as a protocol error instead of returning it.
- **"No attached page" no longer hides the real reason.** With the bridge restricted to its own tabs, the ordinary case is that pages *are* open and simply are not the agent's — but the no-tabs short-circuit fired before the code that explains a withdrawn `tabId`, so an agent reported "nothing is open" while the user was looking straight at their page. The response now names the withheld page count and both ways forward, and repeats a revoked `tabId`'s reason even when that tab was the only one.
- **`allowAllExistingTabs` takes effect without a window reload.** Turning it off worked immediately, since enforcement runs before every call; turning it on did nothing, because the tabs had already been revoked and disposed and nothing re-adopted them. The window's tabs are now re-adopted when the setting changes.
- **The tab-title marker no longer outlives the extension.** It was installed with `Page.addScriptToEvaluateOnNewDocument`, and that registration survives the CDP session that created it. After an ungraceful shutdown — a window reload, an extension update, a crash — the orphaned script kept re-applying its prefix to every page that tab visited afterwards, showing a number from an instance that no longer existed and a title that no longer matched the page. No later instance could clean it up: `Page.removeScriptToEvaluateOnNewDocument` needs the identifier returned to the session that is gone. The marker is now re-applied per document by the running extension instead, so it appears a moment later after a navigation and disappears for good when the bridge stops. Tabs marked by an earlier version keep their orphaned script; closing the tab is the only way to clear it.
- **`makeActive: false` no longer steals focus.** `openBrowserTab` was called with only `preserveFocus`, which holds keyboard focus but still makes the new tab the visible editor — so an agent following the "open your own tab, don't disturb the user" practice flipped the user's screen anyway. Now also passes `background: !makeActive`.
- **`browser_tab_open` no longer returns stale metadata.** It answered immediately after `Page.navigate`, reporting `url: "about:blank"` and a title of `"about:blank (about:blank)"` for a page that loaded correctly a moment later. `openTab` now awaits `settleNavigation()`, and the `title` getter prefers the live `document.title` while VS Code is still seeding `BrowserTab.title` with the page URL — the cause of `browser_tab_list` and the real document title disagreeing.
- **The degraded (no-proposal) path is now loud instead of silent.** It looked healthy while lacking attachment, `browser_tab_open`, and clean titles, so a misconfiguration read as a pile of extension bugs. `/status` now returns `degraded: true` with a `warning` naming cause *and* remedy, and the same text is attached to no-attached-page errors.
- **Read-only tools no longer create pages or block on a human.** `/url`, `/dom`, `/snapshot`, `/screenshot`, `/markdown`, `/eval` and the interaction endpoints used a middleware that lazy-launched a browser when no tab existed. With no URL to launch at, that minted an `about:blank` page *and* raised VS Code's new-tab URL prompt — a read blocking on a person. Cancelling that prompt still produced a live, bridge-attached tab whose response was byte-identical to an accepted one, so an agent could read `about:blank` and confidently report it as the page's real state. Page creation is now confined to `/navigate` (which carries a URL, so it does not prompt) and `/tab/open`; everything else returns `{ ok: false, reason: 'no_attached_page', hint }` without touching browser state.
- **`browser_tab_close` now actually closes the tab.** On the websocket/debug-session path it only tore down the CDP connection: `tab.browserTab` is null there, so the close branch never ran and the browser editor stayed open in VS Code despite the call reporting `{ closed: … }` and the bridge dropping to `tabCount: 0`. The debug session backing the tab is now terminated, which closes the editor.
- `browser_tab_open` no longer surfaces a raw internal error (`CANNOT use API proposal: browser…`) when the proposal is ungranted. `CDPManager.openTab()` had the same false-positive `typeof` probe fixed elsewhere; it now uses the shared `hasProposedBrowserApi()` and fails with actionable guidance pointing at the `browser_navigate` fallback.
- `/status` now reports `capabilities: { tabOpen, attachExistingPages, multiTab, reason? }`, so an agent can tell what this build supports *before* a tool fails.
- Tab titles are no longer empty on the websocket/debug-session path. `_lastKnownTitle` was declared but never assigned, so `title` reported `''` indefinitely (not a race) and callers described real pages as untitled. Added `CDPTab.refreshTitle()`, called after `/navigate` (which now also returns `tabId`/`url`/`title`) and to backfill empty titles in `/tabs`.

Everything new is feature-detected at runtime, so `engines.vscode` stays at `^1.112.0` and older builds are unaffected. The CDP path backs every action. Context: [#5](https://github.com/thimo/vscode-integrated-browser-mcp/issues/5).

## [0.6.1] — 2026-07-26

### Fixed
- Bridge no longer crashes at startup on VS Code builds where the `browser` API proposal is declared but not granted (e.g. 1.130 stable, which strips non-allowlisted `enabledApiProposals` from Marketplace installs). Newer VS Code exposes the ungranted members as stubs that throw on access, so the old `typeof vscode.window.openBrowserTab` feature-detection false-positived and the startup event wiring then threw `CANNOT use API proposal: browser`, taking the whole bridge down (#7). Detection now probes an actual property access and treats any throw as "not available", and the startup wiring additionally downgrades to the debug-session fallback path on failure instead of failing to start.


## [0.6.0] — 2026-07-09

### Added
- `browser_type` now accepts `submit: true` to press Enter after typing — form fill + submit in one tool call instead of a `browser_type` + `browser_eval` round-trip. Mirrors the `submit` parameter Copilot's `typeInPage` tool gained in VS Code 1.124. Implemented as `Input.dispatchKeyEvent` keyDown (with `text: '\r'`, so form submission actually fires) + keyUp after the existing `Input.insertText`; response now reports `{ typed, submitted }`.

## [0.5.3] — 2026-05-20

### Changed
- Icon viewBox tightened to remove the ~10% transparent margin around the rounded square. The Marketplace doesn't mask icons into a safe-area, so the padding just made the artwork render smaller than its neighbors in the listing grid.

## [0.5.2] — 2026-05-20

### Changed
- Icon re-rendered at 1024×1024 (was 128×128) so the Marketplace listing and zoomed views stay sharp on retina displays. PNG source is `media/icon.svg`.

## [0.5.1] — 2026-04-27

### Added
- New `browser_download_set` and `browser_downloads` tools for headless downloads. By default the integrated browser shows a native save dialog when a page initiates a download — fine for a human, fatal for an agent. `browser_download_set` configures Chromium to save to a directory instead (default `<workspace>/tmp/downloads`, workspace-scoped exactly like `browser_markdown`'s `outputPath`); `browser_downloads` exposes a 50-entry circular buffer of `downloadWillBegin` / `downloadProgress` events so the agent learns the suggested filename and can poll for `state:"completed"`. Behavior is opt-in — no VS Code setting, no auto-call on activation — so humans using the integrated browser keep the normal save dialog until the agent flips the switch. Supports all four CDP behaviors (`allow`, `allowAndName`, `deny`, `default`); `default` restores the dialog when done.
  - Implementation notes worth recording, since the next person to touch download handling will hit the same surprises:
    1. **`Page.setDownloadBehavior`, not `Browser.setDownloadBehavior`.** The CDP spec marks `Page.*` deprecated in favor of `Browser.*`, but in VS Code's integrated browser the `Browser.*` command is silently ignored — the native save dialog still appears. The page-scoped, deprecated command is the only one that actually takes effect through the BrowserTab session multiplexer. We keep a best-effort `Browser.*` call as a second step for `allowAndName` (which `Page.*` doesn't support) and forward-compat; failures are swallowed.
    2. **`Page.downloadWillBegin` / `Page.downloadProgress`, not `Browser.*`.** Same story for events: only the `Page.*` variants fire on this transport. The handler listens to both and dedupes by GUID so future Chromium versions that emit both don't double-count.
    3. **`Browser.*` added to the `JsDebug.subscribe` allowlist** on the websocket-fallback transport too, so the best-effort `Browser.*` call's events would flow if the upstream proxy ever starts forwarding them.

## [0.5.0] — 2026-04-27

### Added
- `browser_screenshot` now accepts `fullPage: true` to capture the entire scrollable page (maps to CDP's `captureBeyondViewport`). The integrated browser pane is usually narrow, so viewport-only screenshots lose everything below the fold — full-page is what most agent workflows actually want.
- `browser_screenshot` now accepts `waitMs` to sleep before the capture. Handles the CSS-transition race where `className` changes synchronously (e.g. theme flip) but painted pixels lag by the transition duration; 400–600ms covers most Tailwind `transition-colors` defaults.
- New `browser_emulate` tool for viewport, DPR, mobile-flag, and User-Agent overrides. Pass `reset: true` to clear. Setting `mobile: true` also enables touch emulation so `(hover: none)` / `(pointer: coarse)` media queries fire — without that, mobile sites render their desktop fallback even at iPhone dimensions.
  - Uses the *deprecated* `Page.setDeviceMetricsOverride` rather than the modern `Emulation.setDeviceMetricsOverride`. In a normal Chrome process they're equivalent, but VS Code's `BrowserTab` surface silently drops the Emulation call's width/height/deviceScaleFactor (only the mobile flag sticks). The Page.* path isn't filtered and is the only way to get real viewport + DPR overrides inside the editor pane.
- New `browser_screenshot_slice` tool: captures one viewport-height slice of a long page plus metadata (`totalSlices`, `scrollHeight`, `viewportHeight`). Designed for AI consumers of tall pages where Chromium's single-PNG axis cap (~16,384 px) makes full-page capture fail, and where compressing 60k-px-tall content to a thumbnail loses the detail a vision model needs. Agents call once with no `slice` to learn the page shape, then request specific indices — `slice: 0` for the header, `slice: -1` for the footer (negative indices count from the end). Pairs naturally with `browser_emulate` (set the viewport, then slice through it).
- New `browser_markdown` tool: extracts page content as markdown via a pure-JS DOM walker injected into the page (~80 lines, no Readability/Turndown, no deps). Optional `selector` param scopes extraction (defaults to `main`, falls back to `body`). Headings, links, code, pre-blocks, lists, blockquotes, and images are all preserved. Two non-obvious refinements forced by real-world docs sites (Apple Developer in particular): (1) link text is trimmed before bracketing so `<a> View </a>` becomes `[View](...)` rather than `[ View ](...)`; (2) adjacent inline siblings with no source-side whitespace get a synthetic separator so platform-availability runs like `<span>iOS 13.0+</span><span>iPadOS 13.0+</span>` don't render as `iOS 13.0+iPadOS 13.0+`. Optional `outputPath` (absolute or workspace-relative) writes the markdown to disk and returns only `Saved N bytes to <path>` — built for bulk archival where the body would otherwise flow through the agent's context. Paths are scoped to the open workspace folder; outside-workspace paths are rejected. Symlinks inside the workspace are not followed.

## [0.4.1] — 2026-04-24

### Added
- MCP server now sends a top-level `instructions` field on connect describing the integration (browser lives inside VS Code, numbered tabs, which tool is cheap vs expensive). Clients that honour the MCP spec's instructions field surface this to the model automatically.
- Tool descriptions rewritten with concrete intra-MCP guidance. `browser_eval` is explicitly positioned as the preferred read path; `browser_dom` and `browser_screenshot` are flagged as heavier alternatives.
- README gains a "Briefing an AI agent" section with a CLAUDE.md snippet users can paste into their project — the place for prescriptive user preferences like "prefer this MCP over the system browser".

### Fixed
- Title-oscillation-and-crash on reload: when a VS Code window hosting browser tabs was reloaded, the freshly-activated 0.4.0 bridge installed its own title-prefix observer while the **previous extension version's observer was still alive in the page's JavaScript context** (the CDP session was torn down on reload, but the observer was injected via `Runtime.evaluate` and lives independently). The two observers fought — stripping and re-prepending each other's marker — until the page thread eventually crashed.
  - The new title script detects the pattern: if it sets the title more than 10 times within a second, it disconnects its own observer and backs off. The losing tab keeps whatever prefix the rival observer sets; the page stays responsive. Freshly-opened tabs (post-upgrade) are unaffected.
  - Also adds a per-process ownership marker (`window.__bridgeOwner`) used atomically at adopt time, as defence-in-depth for any future scenario where two 0.4.1+ instances could race on the same page. The marker is released on disconnect so a reloaded window cleanly reclaims its tabs.

## [0.4.0] — 2026-04-24

### Added
- **Multi-tab support** (proposed-API path only — requires `--enable-proposed-api=thimo.integrated-browser-mcp`).
  - New MCP tools: `browser_tab_open`, `browser_tab_close`, `browser_tab_list`, `browser_tab_activate`.
  - All existing interaction tools (`browser_navigate`, `browser_eval`, `browser_click`, `browser_type`, `browser_scroll`, `browser_screenshot`, `browser_snapshot`, `browser_dom`, `browser_url`, `browser_console`, `browser_network`, `browser_network_clear`) now accept an optional `tabId` parameter. Omit to target the active tab.
  - `browser_console` and `browser_network` aggregate across all tabs by default. Each entry carries its originating `tabId`. Pass `tabId` to filter to one tab.
  - The bridge tracks tabs opened via MCP, via the VS Code UI, or at startup (`window.browserTabs`). Active-tab changes in the VS Code UI sync to our internal default.
  - New HTTP endpoints: `POST /tab/open`, `POST /tab/close/:tabId`, `POST /tab/activate/:tabId`; `GET /tabs` now returns `[{ tabId, number, url, title, active, state, transport }]`.
  - Each tab gets a **stable display number** (1, 2, 3…) with reuse of vacated numbers (close tab 3 → next new tab gets 3; tab 4 stays tab 4). The number appears as a `(N) ` prefix on the tab title (auto-created if the page has no `<title>`) so you can refer to tabs conversationally ("reload browser 2") and match them against `browser_tab_list`'s `number` field.
- Status bar tooltip shows active tab URL and tab count when multiple tabs are open; label shows `Browser MCP (N)` when N > 1.

### Changed
- Internal refactor: `CDPConnection` split into `CDPTab` (per-tab state + CDP protocol) and `CDPManager` (multi-tab orchestration). No changes for existing single-tab callers.
- On the debug-session fallback path (no proposed API), the bridge exposes a single synthetic `tab-main`. `browser_tab_open` returns an error directing users to the proposed-API mode; other tools behave exactly as in 0.3.0.

### Removed
- `POST /tabs/:id/activate` legacy endpoint (used CDP target ids that weren't stable across restarts). Replaced by `POST /tab/activate/:tabId` with our tab ids.

## [0.3.0] — 2026-04-23

### Added
- Optional support for VS Code's proposed `browser` API ([microsoft/vscode#300319](https://github.com/microsoft/vscode/issues/300319)). When the extension is launched with `--enable-proposed-api=thimo.integrated-browser-mcp`, the bridge uses `vscode.window.openBrowserTab` + `BrowserTab.startCDPSession` instead of a debug session, bypassing `vscode-js-debug`'s CDP proxy. This makes web worker and service worker events (console + network) flow into `/console` and `/network`, tagged with `target: "worker"` / `"service_worker"`. No debug toolbar or Run & Debug badge in this mode.
- Feature-detects the proposal at startup. Without the flag, the bridge falls back to the existing debug-session path and works exactly like 0.2.0.
- `/status` exposes `transport`: `"browserTab"` when using the proposed API, `"websocket"` on the fallback path, `null` when idle.
- Status bar tooltip shows the active transport (`Browser MCP: Connected (proposed)` vs `(debug-session)`).

### Changed
- Status bar no longer shows the warning background on first startup when the bridge is simply idle (no browser requested yet). The warning style is reserved for unexpected disconnects after a connection was established.
- Tab-title marker changed from `🔴 ` (emoji-sized red dot) to `◉ ` (text-sized fisheye).

### Fixed
- Handshake-only CDP sessions (browser + primary page) are no longer reported as child sessions in `/status.children`, and their events no longer get a `target` field. Only true child sessions (workers, iframes) are tagged.

## [0.2.0] — 2026-04-23

### Fixed
- Console and network buffers were silently empty. vscode-js-debug's CDP proxy only forwards events the client has explicitly subscribed to; the bridge never subscribed. Now calls `JsDebug.subscribe` for `Runtime.*`, `Network.*`, `Target.*`, and `Page.*` on connect.

### Added
- Iframe console and network events are now captured via the primary page session.
- On VS Code 1.117+ with the [new browserView CDP multiplexer](https://github.com/microsoft/vscode/pull/311049), web worker and service worker targets auto-attach and appear in `/status.children`. Their own `Runtime`/`Network` events are **not** yet forwarded — js-debug's CDP proxy `subscribe` only dispatches events for the main session, so worker-originated logs and requests don't reach the buffers. Full worker event capture needs a migration to VS Code's proposed `browser` API (planned).
- Optional `target` field on `/console` and `/network` entries, set when events do originate in a tracked child session (currently: iframes on same-session, nothing else in practice).
- `/status` exposes diagnostic fields: `pageSessionId`, `children`, `consoleBufferSize`, `networkBufferSize`, and per-method `events` counters. Useful for troubleshooting event flow.
- CDP bootstrap performs an explicit `Target.attachToBrowserTarget` + `Target.attachToTarget` handshake to obtain a page session id, matching the protocol required by VS Code 1.117's integrated browser CDP proxy. Backwards-compatible with 1.112-1.116.

### Changed
- Minimum VS Code version bumped from 1.110 to 1.112, where [`editor-browser` became a first-class stable debug type](https://github.com/microsoft/vscode-js-debug/pull/2329) with supported `launch` + `attach`.

## [0.1.0] — 2026-04-10

Initial public release.

### Added
- Bridge from VS Code's integrated browser (`editor-browser` debug session) to external agents via the Chrome DevTools Protocol.
- Local HTTP API on `127.0.0.1:3788` with endpoints for navigation, JavaScript evaluation, clicking, typing, scrolling, screenshots, accessibility snapshots, DOM access, console buffering, network buffering, tab management, and status.
- Bundled MCP stdio server exposing the HTTP API as tools (`browser_navigate`, `browser_eval`, `browser_click`, `browser_type`, `browser_scroll`, `browser_screenshot`, `browser_snapshot`, `browser_dom`, `browser_console`, `browser_network`, `browser_url`, `browser_status`).
- Auto-configuration of the MCP server in `~/.claude.json` on activation so Claude Code picks it up without manual setup.
- Multi-window support: each VS Code window registers its port under `~/.integrated-browser-mcp/instances/`, and the MCP server routes requests to the window whose workspace best matches Claude Code's working directory. `BROWSER_BRIDGE_PORT` can override the routing.
- Circular buffers (200 entries) for `Runtime.consoleAPICalled` and network events to power `/console` and `/network`.
- Status bar item showing connection state, with a visible warning background when disconnected.
- `🔴` prefix on the automated browser tab title so it is easy to tell which tab is driven by the bridge.
- Optional external Chrome mode (`browserBridge.browserType: "chrome"`) for situations where the integrated browser's CDP behaviour is unreliable.
- Commands: `Browser Bridge: Start`, `Browser Bridge: Stop`, `Browser Bridge: Show Status`.
- Settings: `browserBridge.httpPort`, `browserBridge.autoStart`, `browserBridge.browserType`.
