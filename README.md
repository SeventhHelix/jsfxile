# jSFXile

Manage custom loot filter sounds for Path of Exile, right in your browser.

**Use it:** https://seventhhelix.github.io/jsfxile/

No install, no account, no server. Your sound packs are stored in your own browser (IndexedDB), presets in local storage, and nothing is uploaded anywhere.

## How it works

1. **Get sounds.** Search from the app to open [The Sounds Resource](https://sounds.spriters-resource.com/), download a pack's zip, then drop it on the page (or use **Add zip** / **Add folder**). WAV, MP3, OGG, FLAC and M4A are supported.
2. **Make a preset.** Click a sound to hear it, then press **Assign** on a slot, drag it onto a slot, or press its number key. Clicking a slot just plays it. Most actions can be undone with **Ctrl+Z** or the Undo button in the message that appears.
3. **Send it to the game.**
   - **Save to game folder** (Chrome / Edge): pick your `Documents\My Games\Path of Exile` folder once and jSFXile writes the files straight in.
   - **Download zip** (any browser): extract it into that folder.

The slots map to these files, which your loot filter plays with `CustomAlertSound`:

| Slot | File |
|---|---|
| Maybe valuable | `1maybevaluable.mp3` |
| Currency | `2currency.mp3` |
| Uniques | `3uniques.mp3` |
| Maps | `4maps.mp3` |
| High tier maps | `5highmaps.mp3` |
| Very valuable | `6veryvaluable.mp3` |
| Chancing bases | `7chancing.mp3` |

Each slot can be **edited** (✂): trim with start/end handles on the waveform, plus **Low cut**, **High cut** (to soften harsh highs) and **Gain**. The result plays when you let go of a slider; double-click a slider to turn it off. **Even out loudness** (on by default) brings every alert to the same loudness without clipping, and **Volume** sets the overall level of the exported files. The ▶ on a slot plays exactly what will be exported.

Sounds are converted to MP3 in the browser. Saving to a folder also removes the file for any empty slot.

Design rules for the UI live in [docs/design-principles.md](docs/design-principles.md).

**Fields.** The ⚙ next to Alerts opens settings. Fields default to the 7 files above, and you can rename, add or remove them, or **Load .filter** to use every `CustomAlertSound` your item filter plays (`.mp3` or `.wav`, subfolders allowed). Assigned sounds are kept when fields change.

**Simulate drops.** **Loot** plays 2–4 random alerts and **Valuable loot** plays 5–8, picked by each field's weight (default 20/40/10/20/15/5/10) with a random delay between them. Counts, delay and weights are set in ⚙.

**Sharing presets.** **Export** downloads the current preset as a zip: a folder named after the preset holding its slot mp3s and a `.jsfxile.json`. The desktop jSFXile app writes the same layout. **Export all** puts every preset in one zip.

Import is flexible. Use **Import**, **Add zip** or **Add folder**, or drop files on the page. Any of these works:
- one preset folder, or a zip of one (`LOZLTP_2.zip`)
- a folder of preset folders, like the desktop app's `presets` dir, or a zip of it
- a flat zip of slot mp3s (like the game zip from **Download zip**)

A folder counts as a preset if it has a `.jsfxile.json` or files named after the slots. Any other audio in the import becomes a normal sound pack.

Browser storage belongs to one browser on one device, and clearing site data wipes it. Export your presets if you care about them.

## Development

Plain HTML, CSS and ES modules. No build step. Libraries come from jsDelivr: [fflate](https://github.com/101arrowz/fflate) for zips and [lamejs](https://github.com/zhuker/lamejs) for MP3 encoding.

```
py -m http.server 8765      # then open http://localhost:8765
npm test                    # core logic tests (Node 18+)
```

Use sounds you have the right to use.
