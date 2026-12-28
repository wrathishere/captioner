# Limitations

## Not yet verified
Development and testing happened on Linux. These have **not** been run by the author:
- The Windows installer build, and the app inside real Electron. The GitHub workflow tests these.
- Transcription with a real speech model, and translation with a real language pack. The code was tested with
  stand-ins; the workflow tests the real `tiny` model and the English → Spanish pack.
- NVIDIA GPU transcription and NVENC encoding. Build machines have no GPU, so this needs a test on your own PC.
  Both fall back to the CPU if they fail.
- Windows 10 specifically (the build machine is Windows Server), and performance on 16 GB or smaller PCs.

## Known limits
- Transcription accuracy depends on the model and audio. Word times are good but not frame-exact.
- Translation is caption by caption, so sentences split across captions can read awkwardly. Word timing in
  translated tracks is estimated. Language pairs without a direct pack go through English. Packs that do not use a
  SentencePiece tokenizer are rejected with a message.
- Re-transcribing replaces all captions and translations (undo restores them).
- Undo history is not kept after closing a project.
- Exports are SDR 8-bit. HDR sources may look washed out or shifted.
- Only the first video stream is exported. Soft subtitle tracks in the source are dropped.
- Formats the built-in player cannot show (for example HEVC or AVI) get a 720p preview copy first; the export
  uses the original. Preview copies stay in the data folder until you delete them.
- One video per project; no batch processing; no SRT import.
- Right-to-left and East Asian captions rely on Windows fonts and have not been checked visually.
- No automatic updates: install a newer `.exe` over the old one.
- The installer is unsigned. With NVIDIA libraries it is large (about 1.5 GB, estimated).
