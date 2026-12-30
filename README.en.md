<p align="center">
  <img src="docs/images/aurum-en.png" alt="Aurum — a music player for Navidrome on Windows 10 and 11 x64" width="100%">
</p>

<p align="center">
  <a href="https://github.com/DinHoshino/Aurum/releases/tag/v1.7.1"><strong>Download v1.7.1</strong></a> ·
  <a href="https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/Aurum-Preview.mp4">Watch the 20-second demo</a> ·
  <a href="docs/gallery.md">16 screenshots</a> ·
  <a href="README.md">Русский</a>
</p>

**Aurum** brings two Navidrome servers into one music library. As you like songs, skip tracks or listen to the end, the player updates your personal radio queue on your PC. The application interface and the detailed guide are in Russian.

[![Personal radio on the Aurum home screen](docs/images/player.png)](docs/images/player.png)

## Get started

| Windows 10 and 11 x64 | How to run |
| --- | --- |
| [Setup · EXE](https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/Aurum-Setup-1.7.1-x64.exe) | Choose an installation folder and create a shortcut. |
| [Portable · EXE](https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/Aurum-Portable-1.7.1-x64.exe) | Run a single file. It extracts to a temporary directory on each launch. |
| [Application folder · ZIP](https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/Aurum-Folder-1.7.1-x64.zip) | Extract the entire archive and open `Aurum.exe`. |

Version 1.7.1 is unsigned. [SHA-256 checksums](https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/SHA256SUMS.txt) · [Release notes](https://github.com/DinHoshino/Aurum/releases/tag/v1.7.1)

Select **Попробовать демо** to try three short tracks without a server. To use your own music, enter the Navidrome address, port and credentials. Use the **+** next to the sources to add a second server. Aurum retries temporary connection failures independently for each library.

## Listen

- **Personal radio.** Give recent likes more weight, explore unfamiliar songs or stay within a genre. The queue accounts for how much of a song you actually heard.
- **Visuals and EQ.** Press `F` to show artwork that reacts to the track. Pick one of four visual styles and tune eight frequency bands or choose from eleven presets.
- **Lyrics.** Press `L` to display lyrics from your server or drop an LRC or TXT file into the lyrics view. Click a timed line to seek. Press `F11` to focus on the lyrics and animated artwork.
- **Remote control.** Sign in to the same server on two PCs on your home network. Open **Устройства** and approve the pairing request. Control one computer from the other or continue the song at its current position.
- **Game audio.** Adjust music to the sound level of a selected game or to vehicle speed in Forza Horizon 6. The player starts from a fixed 30% base, with a separate trim inside the game panel. The main slider unlocks at 30% when you leave game mode.

| [Fullscreen lyrics](docs/images/fullscreen-lyrics.png) | [Game balance](docs/images/overdrive.png) |
| :---: | :---: |
| [![Voxel artwork beside synchronized lyrics](docs/images/fullscreen-lyrics.png)](docs/images/fullscreen-lyrics.png) | [![Overdrive preview at 240 km/h](docs/images/overdrive.png)](docs/images/overdrive.png) |

## Build on Windows x64

The release was built using Node.js 26 and npm 11. Run the following in PowerShell from the project root.

```powershell
npm.cmd ci
node node_modules/electron/install.js
npm.cmd test
npm.cmd run build
npm.cmd start
```

Use `npm.cmd run dist` to package the Windows builds. See the [build guide](docs/build.md) and [asset credits](ASSETS.md) for details.
