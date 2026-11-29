# jSFXile design principles

These came from a three-angle review of the first version's UI: what made it look default or AI-built, readability and usability, and identity. Use them for every UI change.

## What to avoid: tells that make a UI look default or AI-built

1. **The same card for everything.** Boxes inside boxes, each with a 1px border, an 8 to 10px radius, and a fill one step lighter than the page. Nothing stands out. Draw a container only where its edge means something.
2. **Stock slate dark mode with one accent.** Neutral dashboard grays plus a single accent color used only on buttons. Take the palette from the domain and use the accent in the structure too: frames, rules and labels.
3. **Uppercase, letter-spaced eyebrow labels.** "LIBRARY", "SLOTS", "SETTINGS" at 11px in muted gray. Give headings real size, a real typeface and sentence case.
4. **Every button weighing the same.** A row of identical bordered pills, or the same action button repeated on every row. Set a hierarchy (primary, secondary, quiet icon) and remove repeats.
5. **The system font stack and nothing else.** Pair one characterful display face with a readable body face.
6. **Uniform spacing.** The same gap and padding everywhere produces a flat grid. Keep groups tight and the space between groups generous.
7. **A placeholder logo.** A rounded app-icon square with a stock glyph. Make an emblem or wordmark that fits the theme.
8. **Rows that are a spreadsheet of identical states.** Items that mean different things but look the same. Give each meaningful item its own identity: color, tier, shape.
9. **Status-dot chips.** The 10px online/offline circle from admin panels. Show state through the object itself: filled, lit, waveform drawn.
10. **Empty states that are only instruction text.** Gray centered copy in a big empty box. The empty state is the onboarding: one big target and one clear action.
11. **Disabled controls on show.** A toolbar of 45% opacity buttons before anything exists. Hide controls until they apply.
12. **Fine-print hints everywhere.** Several small muted paragraphs explaining the UI. Fold guidance into labels, tooltips and the moment it's needed.
13. **Developer identifiers as headline text.** Monospace internal names (`1maybevaluable`) shown more prominently than the human name. Lead with the human label and show the ID as metadata.
14. **Toolbar with a vertical divider.** Group by task, and put rarely used actions in a menu.
15. **Flat with no material.** No depth, light or texture at all. Pick one restrained material treatment for the genre.
16. **Fluffy, try-hard copy.** Flavor lines, jokes, themed puns ("Go map.", "We'll sort the loot.") and sentences that explain what the UI already shows. Keep copy short and plain. Let the visuals carry the vibe.
17. **Ornament for its own sake.** Glows, flourishes and decorations that don't help the user read or act. Keep one material treatment and stop there.

## What to aim for

### Readability
- Body text at 15px minimum and helper text at 13px. Use muted color for metadata, never for instructions the user needs.
- Lead with the human name and show the technical name second.
- Every essential instruction appears once, where it's needed.

### Usability
- Make the workflow order visible: number the steps and highlight the current one based on the app's state.
- First run shows one obvious first action. Controls appear as they become relevant.
- Direct manipulation over buttons: click a sound, then click a slot. Drag and keys 1 to 7 also work, and each slot shows its shortcut.
- Every action gives visible feedback (animation and toast), and destructive or overwriting actions can be undone.
- Show what's playing, and let Space/Esc control playback.
- Adapt the primary action to the browser instead of hiding it with an apology.

### Wow factor
- One signature object: the 7 slots styled as loot drop labels with tier colors, the top tier filled solid.
- Audio you can see: waveforms on assigned slots with a moving playhead, and an equalizer on the playing sound.
- Short, physical motion (120 to 280ms) for a few moments only, with `prefers-reduced-motion` respected.

### Built for me
- Domain words where they're the natural label (Stash, Alerts, tier names). No themed jokes.
- Palette of warm stone, parchment and bronze. Evoke the genre, never copy its art.
- Copy is terse everywhere, including empty states and toasts. The look carries the personality.
