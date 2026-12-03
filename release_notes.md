## What's New in v1.5.3

### 🐛 Fixes

- **Vimeo downloads failing with "only works when logged-in"**: Vimeo dropped anonymous access to vimeo.com/<id> pages. ArcDLP now rewrites Vimeo links to the embed endpoint internally before handing them to yt-dlp, so public videos keep downloading without signing in

Thanks to @donlodd2021-tool for reporting the Vimeo download issue and suggesting the fix that made this release possible.

### 🛠 Behind the scenes

- **Safer yt-dlp updates**: Settings > Dependencies > Update now test-runs a downloaded yt-dlp build before switching to it, instead of trusting the checksum alone. A broken upstream build can no longer get installed just because it matches the published checksum

### Platform Support

- macOS 13 Ventura or later, Apple Silicon (.dmg). On macOS 12, stay on v1.4.3
- Windows 10 or later (.exe)
- Linux x64 (.AppImage)

---

### Download

- macOS: `ArcDLP-1.5.3-arm64.dmg`
- Windows: `ArcDLP-Setup-1.5.3.exe`
- Linux: `ArcDLP-1.5.3.AppImage`

[Code signing policy](https://arcdlp.archisvaze.com/#code-signing)
