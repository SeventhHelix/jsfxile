# jSFXile

Manage custom loot filter sounds for Path of Exile, right in your browser.

**Use it:** https://seventhhelix.github.io/jsfxile/

No install, no account, no server. Your sound packs are stored in your own browser (IndexedDB), presets in local storage, and nothing is uploaded anywhere.

## How it works

1. **Get sounds.** Search from the app to open [The Sounds Resource](https://sounds.spriters-resource.com/), download a pack's zip, then drop it on the page (or use **Add zip** / **Add folder**). WAV, MP3, OGG, FLAC and M4A are supported.
2. **Make a preset.** Click a sound to hear it, then assign it to one of the 7 slots with **Assign**, by dragging it onto a slot, or by pressing keys `1` to `7`.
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

Non-MP3 sounds are converted to MP3 in the browser. Saving to a folder also removes the file for any empty slot.

**Presets** can be exported and imported as JSON to back them up or share them. A preset refers to sounds by pack name and file path, so whoever imports it needs the same pack added.

Browser storage belongs to one browser on one device, and clearing site data wipes it. Export your presets if you care about them.

## Development

Plain HTML, CSS and ES modules. No build step. Libraries come from jsDelivr: [fflate](https://github.com/101arrowz/fflate) for zips and [lamejs](https://github.com/zhuker/lamejs) for MP3 encoding.

```
py -m http.server 8765      # then open http://localhost:8765
npm test                    # core logic tests (Node 18+)
```

Use sounds you have the right to use.
