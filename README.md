# Caption Studio

Video transcription, caption editing, styling and rendering for Windows 10/11 (64-bit). Everything runs on your PC.
No account, API key or cloud service. Internet is used only when you download a speech or translation model.

## Get the installer

**Option A: GitHub (no tools on your PC)**
1. Create a GitHub repository and upload the contents of this folder, including the hidden `.github` folder
   (GitHub Desktop or `git push` keep it; drag-and-drop in the browser may skip it).
2. Open **Actions → Build Windows installer → Run workflow** (it also runs on each push to `main`).
3. When it is green, download the **CaptionStudio-Setup** artifact and run the `.exe` inside.

The workflow installs the app on a real Windows machine, starts it, reinstalls over it, then transcribes,
translates and renders a spoken test clip. A failed step means the build should not be shipped.
**Use a public repository if you want NVIDIA support.** Public repositories build the full installer. Private
ones build a CPU-only installer, because GitHub's free artifact storage for them is small, and they also use
your monthly Actions minutes. The download is kept for 3 days.

**Option B: build on a Windows PC** (needs Node.js 22+ and Python 3.13, on that PC only)

    powershell -ExecutionPolicy Bypass -File scripts\build.ps1

Add `-CpuOnly` to leave out the NVIDIA libraries (roughly 1.2 GB of downloads).
The installer appears in `release\`. It is not code-signed, so Windows SmartScreen will warn:
choose **More info → Run anyway**.

## Using it
1. **Import video** (or drop one on the window).
2. **Models**: download a speech model once. The app suggests one for your hardware.
3. **Transcribe**. Edit text and times in the transcript; drag or trim captions on the timeline.
4. Optional: download a language pack and **Translate**. Translations are separate, editable tracks.
5. Pick a preset or adjust **Style** and **Animation**. Shift+drag on the picture to position captions.
6. **Export** an SRT file or a video with burned-in captions.

Shortcuts: Space play/pause · ←/→ one frame (Shift: 5 s) · Del delete caption · Ctrl+Z/Y undo/redo · Ctrl+S save.

## Your data
Projects, settings, presets and models are in `%APPDATA%\Caption Studio\data`. Updating or uninstalling
leaves this folder in place. Projects refer to your video files; they do not copy them.

## Code layout
| Folder | Contents |
| --- | --- |
| `electron/` | Window, file dialogs, local file serving, backend process |
| `src/` | React editor; `lib/captions.js` holds the editing rules |
| `backend/captionstudio/` | One module each for transcription, translation, styling (ASS), rendering, models, storage |
| `scripts/` | Build, runtime bundling, tests |

The preview and the export use the same generated ASS file and font files (preview: libass in WebAssembly;
export: libass inside FFmpeg).

## Tests
    npm test                                   # editing logic + backend (needs ffmpeg on PATH, npm run assets)
    node scripts/dev/main_test.js some.mp4     # desktop shell with Electron stubbed
    python scripts/dev/browser_harness.py some.mp4 tmpdata   # UI at http://127.0.0.1:8765

See [LIMITATIONS.md](LIMITATIONS.md). FFmpeg (GPL), NVIDIA cuBLAS/cuDNN and the bundled fonts (OFL) have their own
licences; review them before distributing the installer to others.
