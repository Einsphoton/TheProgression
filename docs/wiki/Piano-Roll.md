# Piano Roll ♪

> 📍 **In the app:** left menu → 🎹 Piano Roll (and the same piano roll under the tracks in the [[Studio]]) &nbsp;·&nbsp; [[Home]]

![Piano Roll](https://raw.githubusercontent.com/pierrecinema/ai-music-studio/main/docs/screenshots/piano-roll-v1.png)

Edit the notes of a MIDI clip. Open it with a double-click on a MIDI clip in the [[Studio]] (or **Shift+Tab** / **F12** in the Ableton layout, **Ctrl+E** in the Cubase layout). Double-click an empty MIDI track to make a clip first, or click into the empty grid of an empty track. In the Studio the same piano roll sits under the tracks (a bit smaller toolbar, no MIDI file buttons); everything else works the same.

Use the **↔** and **↕** sliders to zoom on either axis. Pinch over the grid for horizontal zoom or over the keys on the left for vertical zoom. Option (Alt) + two-finger scroll zooms vertically in both keyboard layouts.

### Options

<sub>Click a line to open the full description.</sub>

<details>
<summary><b>Tools: Draw, Select, Erase</b> &nbsp;<sub>the three tools at the left of the toolbar</sub></summary>

| Tool | What a click and a drag do |
|---|---|
| **Draw** | A **click** on an empty cell puts a note there (you hear it). The note starts at the grid line left of the click point and gets the length of the last note you changed (first: 1/8 note, never shorter than the grid step). A click behind the end of the clip makes the clip longer. A **drag** on empty space draws a selection frame instead of a note (move more than about 5 pixels). |
| **Select** | A click on empty space clears the selection, a drag draws a frame that selects every note it touches. Click a note to select it. |
| **Erase** | Click a note and it is removed at once (the pointer shows a "not allowed" sign over notes). |

**Shift + drag** draws a selection frame with any tool. Every change can be undone with **Ctrl+Z** (and **Ctrl+Y** to redo).

</details>

<details>
<summary><b>Draw a note</b> &nbsp;<sub>click to place, drag the edge for the length</sub></summary>

1. Choose **Draw**. Make sure a MIDI track is selected (otherwise the roll says *Select a MIDI track to edit its notes here*).
2. **Click** the cell where the note should start. The pitch is the row you clicked, the start is snapped to the grid (**Grid** in the toolbar). **Alt** held while clicking: the start is not snapped.
3. The new note is selected. Drag its **right edge** (with the keys below: its top edge) to make it longer or shorter; this length is used for the next notes you draw.
4. Every new note has the velocity 100; change it in the velocity lane or with *Velocity* in the toolbar.

Notes sound like the instrument of the track (built-in sound, sound pack, AI instrument or VST instrument).

</details>

<details>
<summary><b>Move notes</b> &nbsp;<sub>drag, or use the arrow keys</sub></summary>

- **Drag a note** to move it. With the keys on the left: sideways = time, up and down = pitch. With the keys below: up and down = time, sideways = pitch. The move snaps to the grid; hold **Alt** to move without snapping.
- If several notes are selected they move together (click one of the selected notes and drag).
- **Arrow left / right** move the selected notes one grid step in time, **arrow up / down** one semitone.

</details>

<details>
<summary><b>Resize notes</b> &nbsp;<sub>drag the right edge (or use Length)</sub></summary>

- Drag the **right edge** of a note (keys below: the top edge) to change its length. It snaps to the grid, **Alt** = free.
- With notes selected, the **Length** field in the toolbar sets their length in beats (1 = a quarter note, 0.5 = an eighth, 0.25 = a sixteenth ...). The choices run from 1/32 to 1/1 (a whole bar).

</details>

<details>
<summary><b>Select several notes</b> &nbsp;<sub>frame, Shift/Ctrl+click, Ctrl+A</sub></summary>

- Drag a **frame** around notes on empty space (also with the Draw tool: a click places a note, a drag selects).
- **Shift+click** or **Ctrl+click** adds a note to the selection or takes it out.
- Click into the piano roll and press **Ctrl+A**: all notes of the clip are selected.
- A click on empty space (Select or Draw tool) clears the selection.

Selected notes are drawn with a white outline. The toolbar fields *Velocity* and *Length* change all selected notes at once.

</details>

<details>
<summary><b>Delete notes</b> &nbsp;<sub>Del, Backspace or the Erase tool</sub></summary>

Select the notes and press **Del** (or **Backspace**), or choose the **Erase** tool and click a note. Only the notes are removed: the clip and the track stay. **Ctrl+Z** brings them back. If no note is selected and you press Del in the Studio, the selected clip is deleted (as in the timeline).

</details>

<details>
<summary><b>Quantize</b> &nbsp;<sub>Q, settings with the ⚙</sub></summary>

**Quantize** moves the starts of notes toward the grid. It works on the selected notes; with nothing selected it works on the whole clip of the selected track. The result is announced in green next to the button; **Ctrl+Z** undoes it.

The **⚙** (or **Ctrl+Shift+U**) opens the settings, which are remembered:

| Setting | Meaning |
|---|---|
| **Grid** | The raster the notes move to: 1 bar, 1/2, 1/4, 1/8, 1/8 triplet, 1/16, 1/16 triplet, 1/32 or 1/64. Default 1/16. |
| **Strength** | 0 to 100 %: how far toward the grid. 100 % = exactly on it, 50 % = half way (keeps some of the human feel). |
| **Swing** | 0 to 100 %: every second grid step is pushed later (up to a third of a step) for a shuffle feel. 0 = straight. |
| **Note ends** | If ticked, the ends of the notes are quantized as well (the notes change length). Otherwise only the starts move and each note keeps its length. |

**Apply** quantizes now, **Close** only saves the settings. On audio clips the same command snaps the clip start to the grid (the rhythm inside the recording is not changed).

</details>

<details>
<summary><b>Grid and snap</b> &nbsp;<sub>size, triplets, on/off</sub></summary>

- **Grid** in the toolbar chooses the step for drawing, moving and resizing: 1 bar, 1/2, 1/4 (beat), 1/8, 1/8 triplet, 1/16, 1/16 triplet, 1/32, 1/64, or *Off (free)*. **Ctrl+1** makes the grid narrower, **Ctrl+2** wider.
- The **magnet** button (Grid on / off, **Ctrl+4**) switches snapping off for everything; yellow means everything moves freely.
- Hold **Alt** while dragging to move freely once, without changing the setting.
- The same grid is used by the [[Studio]] timeline.

</details>

<details>
<summary><b>Velocity</b> &nbsp;<sub>how hard a note is played, 1 to 127</sub></summary>

- The lane under the notes shows one bar per note: **drag a bar up or down** to change the velocity. Selected notes move together.
- Or type a value from 1 to 127 into *Velocity* in the toolbar while notes are selected (Enter confirms).
- Louder notes are drawn stronger (more opaque) in the roll. New notes start at 100.

</details>

<details>
<summary><b>Record MIDI</b> &nbsp;<sub>● Rec or Ctrl+R</sub></summary>

Press **● Rec** (or **Ctrl+R**): the song plays from the playhead and what you play becomes notes in the clip: on the **keyboard on the left** (or below) of the roll, or on a **MIDI keyboard** ([[Settings]] → MIDI). Press the button again (or **Space**) to stop. Recording goes to the selected MIDI track. The button shows *Recording…* while it runs.

Use **◀ Oct ▶** if your keyboard does not reach the pitches you need.

</details>

<details>
<summary><b>Keyboard octave: ◀ Oct ▶</b> &nbsp;<sub>shift the notes of your MIDI keyboard</sub></summary>

Small MIDI keyboards (25 keys) only reach two octaves. **◀** and **▶** move everything you play on the MIDI keyboard one octave down or up (from −4 to +4, shown as *Oct +1*). It affects what you hear and what is recorded; the keys on the screen are not changed. The setting is remembered. A key that is held when you change the octave still stops correctly when you let go.

You can also learn two buttons of your device for it: [[Settings]] → MIDI → *Keyboard octave down / up*.

</details>

<details>
<summary><b>Hear a pitch</b> &nbsp;<sub>click a key of the keyboard</sub></summary>

Click a key of the keyboard (on the left, or below) to hear the pitch with the track's instrument. While recording, what you click there becomes notes too.

</details>

<details>
<summary><b>View: keys left or keys below</b> &nbsp;<sub>two ways to look at the notes</sub></summary>

- **Keys left** (default): the keys on the left, time runs to the right, like most DAWs.
- **🎹 Keys below**: the keyboard lies across the bottom like a real piano and the notes come down onto the keys from above (time runs upwards).
**Zoom** (slider, 0.25× to 4×) makes the time axis wider or narrower.

</details>

<details>
<summary><b>MIDI files</b> &nbsp;<sub>Export .mid and Import .mid…</sub></summary>

- **Export .mid** saves the clip as a standard MIDI file for other programs (full piano roll only).
- **Import .mid…** opens a MIDI file; each of its tracks becomes a MIDI track in the [[Studio]].

</details>

The built-in sound is a simple synthesizer; a master limiter keeps many notes at once from distorting. Notes can come from audio: **→ MIDI** in the [[Stem Splitter]]. Tools in the Ableton layout: **B** toggles draw mode; in the Cubase layout **1** select, **5** erase, **8** draw.
