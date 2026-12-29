# OpenASRInput testing requirements

**English** | [简体中文](testing.zh-CN.md)

These are the product's development/release acceptance requirements; see the [executable scenarios](../tests/functional/manifest.json).
Tests must run from this repository alone, without parent/other-product sources or interpreters.

## Run inside this repository

Use Python 3.10+. Page/panel tests use Node/Playwright tooling (Node.js 22.13+). Linux UI runs under Xvfb, Windows on an isolated interactive desktop. Native tests require the relevant OS/input framework.

```bash
python scripts/test.py list --suite core
python scripts/test.py setup --suite unit
python scripts/test.py run --suite unit --allow-skips
python scripts/test.py setup --suite core
python scripts/test.py run --suite core
python scripts/test.py setup --suite ui
python scripts/test.py run --suite ui
```

`setup` creates this product's Python test environment in `.cache/functional/`; desktop dependencies belong in its node_modules/, browser tools in `.cache/test-lab/ui/`.
The application still uses its own runtime. Each run creates new reports/logs under test-results/functional/.
`--case <ID>` selects a case, not whole-product acceptance.

The `settings-workflow` UI case checks home navigation without draft loss, status polling, and settings API timing. A failed poll must show unknown status. When polling recovers, a heartbeat at least five seconds old must still show the input service as stopped. Only a fresh running heartbeat restores the green indicator.

The layout helper checks all visible categories in English/Chinese, light/dark, at desktop and 360-pixel narrow widths and 150% browser zoom, including a short 1280×720 window. It checks the selected tab's four edges against the scroll viewport and focus/center-point hit testing for Home, Reload and Save. Fresh `test-results/settings-layout-*/` directories retain layout measurements and SHA256-indexed screenshots of Appearance, Portal, Input method, Input panel and Shortcuts. Browser zoom is not native mixed-DPI acceptance.

### Windows editor compatibility

`windows-native` includes actual TextBox/RichTextBox/WebView2 journeys, injected Shift+Space start requests with a text caret, the same controls in a `POWERPNT`-named disposable fixture (`native-office-controls`), and headless target/native-range rules (`native-target-rules`). The named fixture catches process-wide misrouting; it is not Microsoft Office. Headless rules cover optional-provider failures, missing geometry, native Office selection fallback, explicit read-only rejection, focus changes, Unicode range replacement, and ambiguous setters.

The empty-editor matrix resets each control to empty, populated, then empty again. It covers WinForms, WPF, HTML input/textarea, CSS placeholders, nested editable paragraphs, real CodeMirror (widget and composer-style CSS placeholders), and ProseMirror. Check direct Unicode finals separately from preview/revision/final, cancellation, long finals, selected-position replacement, read-only transitions and cross-editor focus changes. Verify the first draft at a bare caret in `inline` and `both`, the absence of a preview row in `inline`, and the same draft in both locations in `both`. Legacy requests retain panel-only fallback at an unowned caret. A WebView2 library fixture is not acceptance of an installed OpenChamber, Office or WPS version.

Native test setup also needs Node.js/npm. `tests/windows_editor/web/package-lock.json` pins test-only editor libraries; `prepare_windows.ps1` installs them locally and bundles them into `.cache/functional/windows/editor-web/`. The fixture loads that local bundle without runtime network access. These dependencies are not included in the product runtime.

Also verify a caret between whitespace characters without losing surrounding spaces, panel preview at an existing-text caret, and resumed inline preview after the first confirmed final in the same recording. A text/value baseline containing a CSS placeholder is not proof of real editable text; the preview guard must work without editor-name or placeholder-string matching.

The composer fixture follows [OpenChamber 2.7.1's editor](https://github.com/openchamber/openchamber/blob/v2.7.1/packages/ui/src/components/chat/composer/editor/ComposerEditor.tsx): CodeMirror view 6.43.15, `drawSelection()`, `aria-placeholder`, and an absolutely positioned `.cm-line::before` placeholder. This WebView2 regression checks the matching editor structure, not the complete installed desktop application.

For package-native acceptance, run `tests/functional/check_windows_editor.py --bridge '<candidate>/native/OpenASRInputBridge.exe'` with the product test Python and `PYTHONPATH=src;tests`; repeat with `--office-host`. The environment report records the actual bridge assembly hash.

Synthetic modifier tests first close the bridge and register a thread-local Shift+Space baseline. Preserve `native-editor-hotkeys.json` (or `native-editor-office-host-hotkeys.json`): registration errors, modifier state, and actual WM_HOTKEY delivery distinguish a desktop injection limitation from a bridge regression. A failed baseline is blocked/incomplete and keeps acceptance nonzero; it is never a pass. Bridge context diagnostics also expose registration and low-level-hook installation errors. Physical keys remain a separate acceptance step.

Panel tests must include a new bridge's very first SHOW, repeated SHOW and Hide/Show with unchanged caret geometry. Assert actual window bounds and retained target focus, not only the pure placement function. Include mixed DPI and negative monitor coordinates where available.

The disposable editor also hosts a real WPF text box whose optional Value getter can fail before or after insertion while TextPattern still works. Verify selected-position Unicode insertion, idempotent replay, panel-only preview and zero writes when all confirmation channels are unavailable, and read-only/recovery transitions across WinForms, WPF, and Chromium. Headless rules independently fault value/text/selection/count capabilities and trigger focus changes inside provider calls; they execute the actual evidence and continuation code. Missing capability is not permission to ignore explicit protection or to replay an uncertain write.

Windows installer acceptance must also use isolated, nondefault program and configuration directories. Exercise native uninstall with configuration retained, reinstallation, and explicit configuration deletion; verify both the custom application payload and requested data are removed. Package checks require current-user installation-directory discovery before directory costing, so maintenance does not silently fall back to the default path.

Extracted-runtime checks must set a disposable `OPENASR_DATA_ROOT` as well as the configuration file; an installed shared root can otherwise redirect runtime state outside APPDATA. Chromium read-only fixture commands acknowledge UIA publication (or the resulting focus loss), independently of bridge validity. A DOM mutation acknowledgement alone does not establish accessibility readiness.

For real Office, explicitly run on an isolated interactive desktop with Microsoft PowerPoint installed:

```powershell
python scripts/test.py setup --suite windows-office
python scripts/test.py run --suite windows-office --execution-host virtual-machine
# To check an extracted current candidate instead of the source-built bridge:
python tests/functional/check_windows_powerpoint.py --bridge '<candidate>/native/OpenASRInputBridge.exe'
```

The test creates its own disposable presentation under test-results/ and covers text boxes, empty title placeholders, table cells, normal/page notes, Unicode/paragraphs, selection-only replacement, preview revision/cancellation, long finals, and cross-shape/cell focus isolation. Missing PowerPoint is blocked with a nonzero exit, never a skip/pass. Keep `native-powerpoint-result.json`, the runner log, and the sandbox captures; record the exact Office version and bridge hashes. Permanent Office editions and Microsoft 365 require separate runs. Check physical Shift+Space with a blinking caret and real microphone separately from bridge-protocol tests.

The separate `powerpoint-comments` case opens the real Review → New Comment editor in another disposable local presentation. It checks Unicode insertion, selection replacement, idempotent finals, cancellation, and focus isolation from slide text. Speaker notes are not review comments. Preserve `native-powerpoint-comments-result.json` and the run log even when the installed Office edition cannot expose an editable comment. For a packaged bridge, use `check_windows_powerpoint.py --comments --bridge '<candidate>/native/OpenASRInputBridge.exe'`. Physical-machine runs use `--execution-host physical`.

`powerpoint-notes` (`check_windows_powerpoint.py --notes`) runs notes-page and normal-view speaker-note checks independently, preserving `native-powerpoint-notes-result.json` even if slide-text acceptance failed first.

After changing the notes view or selecting text through COM, establish fixture readiness by observing the expected UIA document/selection and a stable focus identity before BEGIN. A fixed delay alone can bind the previous editor. This precondition must not retry a stale SHOW/COMMIT or weaken the product's focus-change revocation.

`powerpoint-paragraphs` (`check_windows_powerpoint.py --paragraphs`) independently checks CR/LF/CRLF, exact surrounding text/formatting, and the actual Office selection backend. It also loads the supplied bridge assembly into the test process to exercise its native-range fallback against real COM proxies; these fallback checks are distinct from pipe-protocol commits. Verify replacement, caret collapse, and continuation without assuming COM proxy equality establishes owner identity. The headless rules cover stable owner IDs, same-text/different-owner isolation, independent selection capabilities, and ambiguous collapse without replay. Preserve `native-powerpoint-paragraphs-result.json` and its log.

## Required behavior

Run `sh tests/check_pipewire_sharing.sh` on Linux amd64 with bubblewrap, PipeWire, WirePlumber, D-Bus and PulseAudio utilities. It creates a private graph with virtual devices and checks simultaneous recording/playback before, during and after default and selected Input captures. On an isolated Windows audio desktop run `python tests/test_windows_package.py --shared-audio --package PATH_TO_MSI`. This explicitly starts WinMM recording and silent playback, checks that both clocks advance during WASAPI capture and discards all samples. A guest with no audio endpoints is blocked. Test physical microphones, Bluetooth profile changes and exclusive-device errors separately.

Fault recovery includes abrupt loopback TCP loss while recording and waiting for finals, application close in both states, and a subsequent successful round. Assert stopped capture, released native lease/preview, empty session tasks, and no late or duplicate commit. Synthetic capture and process termination do not establish physical microphone or power-loss behavior. Fresh-install runs begin with empty current and legacy data locations; create retained-data fixtures only within that run for reinstallation checks.

Recording-limit regressions include delayed ready, a deadline reached before ready, ordered prebuffer/tail upload, and complete-sample clipping at the cumulative 295-second limit, including stop-time tails. Use an injected clock or scaled sample budget for deterministic boundaries; keep these synthetic checks separate from real-time microphone acceptance.

Repeat with a shorter negotiated profile limit: creation/ready snapshots must match, oversized prebuffer must fail before upload, and a receive already waiting when audio.end is sent must adopt the finalization deadline. Test unknown legacy capabilities, all preview phases, direct/empty finals and ordered-prefix replacement. Settings UI must retain capabilities, show active limits/timing and preserve drafts through both languages. The public `tests/portal_contract_probe.py` runs against a disposable Portal with this product's own Python; it never imports Portal internals or touches a native input target.

| Layer                            | Coverage                                                                                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit / core                      | Recording rounds, connection cards/key isolation, preview/revision/final, focus loss/cancel, configuration reload, no duplicate shortcuts or swallowed ordinary input |
| UI                               | Settings, Portal cards, microphone calibration; synthetic audio/upstream fixtures                                                                                     |
| Native / installation / services | Linux Fcitx4/X11, Fcitx5/IBus with X11/Wayland; Windows UI Automation editors; use bridges from the current candidate                                                 |
| Performance                      | Start-to-ready, first partial, end-to-stable-commit, lost/duplicate events, long-recording memory                                                                     |

Package check example, after building the matching target:

```bash
python tests/test_portable_deb.py .cache/build/artifacts/linux/amd64/auto/openasrinput_1.4.0_amd64.deb
```

## Result rules

- Failures return nonzero. Missing environments/dependencies/devices are blocked, not passed.
- unittest skips appear as incomplete and normally return nonzero. `--allow-skips` permits daily success exits but remains incomplete, never platform release acceptance.
- Simulated upstreams/synthetic audio establish business/protocol checks only, not real recognition, microphones, or native hardware input.
- Accept every OS, CPU, desktop/input framework, and installation form independently. Never copy another platform's pass.
- Reconfirm source/candidate consistency after source, locks, or resources change. Old reports cannot stand in for current candidates.
- Use temporary HOME, ports, configuration, databases, and fictional keys; never production data or desktop/input-method restarts.

## Performance regressions

Fix machine/OS/interpreter/dependencies, inputs/resource hashes, CPU threads, and service configuration.
Warm up, then interleave at least five baseline and five candidate runs. Retain all samples, median, p95, error rate, and peak memory.
Functionality and accuracy must both hold. A median regression above 10% or p95 above 15% blocks a no-regression claim pending investigation; noisy/insufficient samples are unconfirmed.
Whole-core-suite duration measures regression runtime, not user-operation latency or real ASR RTF.
Store baselines, measurements, and samples in test-results/, not old release status in source.

## Test environment ownership

Dockerfiles, Compose templates, scripts, and locks are reproducible source and may be committed.
Container exports/layers, VM disks, ISOs, snapshots, secrets, recordings, and reports go to `.cache/` or test-results/, never Git.
Clean up only this run's processes/containers/volumes; isolate instances and production data in shared VMs.

## User-guide image provenance

`docs/images/linux-settings.png`: version 1.0 source settings service, Linux amd64/Chrome, without an input daemon. `windows-settings.png`: private Python settings service extracted from the 1.0.0 MSI, Windows 11 amd64/Edge. Both use temporary input.json and browser profiles, directly capture Input and Shortcuts, and do not alter interface pixels. These are capture-source versions, not claims of new-version acceptance.

The demonstration verifies configuration pages/platform layout only, without starting the user's input method, real microphone capture, or native commits. Windows retains the old Alt+Z hint; the guide explains actual Alt+X. Recapture with fresh temporary directories/loopback ports and check for paths/keys before publishing. Keep scripts/logs in test-results/.
