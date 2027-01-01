# Circuit Studio

Circuit Studio combines a 2D/3D circuit editor, a [two-layer PCB editor](#lay-out-a-pcb), a time-based electronics simulator, virtual instruments and an Arduino Uno sketch editor and emulator. For compilation, hardware access, debugging and one-click PCB routing, use the Windows x64 or macOS desktop app.

The development report ([PDF](docs/Circuit-Studio-Development-Report.pdf) · [Word](docs/Circuit-Studio-Development-Report.docx)) records the features and test results before publication. Its `circuit-studio/` paths start at the repository root. Browse the [screenshots](screenshots/) or open the [PCB demo projects and manufacturing files](samples/pcb/PCB-Demo/).

## Install on a Mac

The universal installer targets **macOS 13 Ventura or later**, on both Apple silicon and Intel. It includes Circuit Studio, Arduino CLI 1.6.1, Freerouting 2.6.0, the offline examples and optional mechanical physics. You don't need Node.js or the source project to run it.

1. Download the [universal installer](release/Circuit-Studio-1.0.0-mac-universal.pkg?raw=true) and its [checksum](release/Circuit-Studio-1.0.0-mac-universal.pkg.sha256?raw=true) into the same folder. If you cloned the repository, use `git lfs pull --include="release/*.pkg"` to fetch the installer into `release/`. In the folder containing both files, run `shasum -a 256 -c Circuit-Studio-1.0.0-mac-universal.pkg.sha256`. The result should be `OK`.
2. Double-click the `.pkg`, follow the installer and approve installation into **Applications**. Open **Applications → Circuit Studio**. This local build has an ad-hoc app signature; the installer is unsigned and has not been notarized by Apple. If macOS blocks a trusted copy, try opening it first, then use [System Settings → Privacy & Security → Open Anyway](https://support.apple.com/en-us/102445) for that item.
3. Open **Help → Guided Tutorials and Example Projects → Arduino Blink** and run the included firmware to try it offline. Double-click an existing `.csp` in Finder to open it, or use **File → Open Project**. Import `.csc` files through **+ Component**. Use **Command** for the canvas `Ctrl` shortcuts below, **Option** for `Alt`, and `fn` with function keys on keyboards that use them for media controls.

**Arduino:** The first **Verify** downloads the selected board's tools. Some packages, including the AVR compiler used for Uno, contain Intel-only tools. On Apple silicon, accept the [Rosetta](https://support.apple.com/en-us/102527) installation prompt if offered, or run `softwareupdate --install-rosetta` in Terminal. Connect your board, approve the USB accessory if prompted, then refresh ports and select the matching `/dev/cu.…` device. Reinstall board packages and libraries on each Mac; they live in the local app profile, along with history and preferences. The `.csp` carries the circuit, components, sketches and firmware.

**PCB:** Auto-route runs natively on macOS 15 and later. On 13 and 14, only Auto-route needs [Java 25 or newer](#auto-route-with-freerouting). All drawing, simulation, manual routing and export tools run without Java.

## Guided tutorials and example projects

Press `F1` on the canvas, click the book on the toolbar or open **Help → Guided Tutorials and Example Projects** on desktop. Search by topic and select a project to preview its drawing and steps. **Open example** gives you a complete, editable circuit. **Start tutorial** adds instructions and highlights the next control, part or pin. All seven examples work offline, including the supplied Uno firmware.

| Project | What to try |
| --- | --- |
| Light an LED | In the tutorial, wire D1's cathode to BAT1's negative terminal. Run the circuit and compare Breadboard and 3D in Split. |
| Voltage divider | Probe R2. Change it from 1 kΩ to 2 kΩ and watch the meter rise from 4.500 V to 6.000 V. |
| Square wave | Measure a 100 Hz generator on the scope, then change the waveform. |
| Arduino Blink | Read `Blink.ino`, run the included firmware and pause the simulation. |
| Switch and PWM | Double-click the body of SW1 and watch the active-low input in Serial while the other LEDs blink and dim. |
| Servo Finger | Send `2` and `c` in Serial to move a joint and test all three stops. |
| RC filter board | Follow C1 from the PCB into Schematic, tighten the track width rule and undo the change. This is a layout example. |

If the current project has edits, choose **Save and open**, **Discard and open** or **Back**. Each example starts as a new, unsaved project with its own history. The guide checks the actual circuit, controls and readings before enabling **Next** or **Finish**. **Back**, **Skip** and **Exit tutorial** keep your edits. Save the circuit with `Ctrl+S`; guide progress lasts for the current session.

## Draw and wire a circuit

Use **Parts → Search parts** to filter by name, category, ID, description, manufacturer or part number, then click **Place**. Switch between **Breadboard** and **Schematic** above the drawing, or choose **Split** to see the 3D workbench alongside it. All views share placement, rotation, wiring and simulation. You can start a wire by clicking a pin in one view and finish it in another. Press `Esc` to cancel.

- **Breadboard** shows physical parts. The **Mini breadboard** has 17 columns and 238 sockets. A1–E1 share one strip, F1–J1 share another, and the same pattern repeats in every column. Each of the four power rails runs independently across the board. Hover a socket to see its strip. Use one jumper per socket.
- **Schematic** shows electrical symbols for resistors, capacitors, diodes, transistors and other parts. The Uno and parts without a built-in symbol use labeled pin blocks. The lines inside the breadboard show its internal connections.
- **Nets:** Right-click a pin or wire in either drawing, or select the part and choose a pin in **Nets**. Enter a name and click **Apply label**. Identical, case-sensitive names connect electrically even without a drawn wire. Wire numbers such as `W1` stay separate from these names.
- **Buses:** In **Nets**, create a bus with 2–64 lanes. For example, create `DATA` with 8 lanes, then apply `DATA[3]` to each pin or wire on that signal. Other lanes stay independent. The schematic shows the `DATA[7:0]` bus and its taps. Click a bus to rename, resize or delete it. Remove taps on higher lanes before shrinking it.

## Edit and reuse parts

Drag a box on the 2D background to select parts and wires. `Shift`-click or `Ctrl`-click toggles individual items in 2D or 3D. Drag a selected part to move the selection. To pan the drawing, hold `Alt` while dragging the background or use the middle mouse button. Scroll to zoom; press `F` to fit the circuit.

| Action | Default shortcut or control |
| --- | --- |
| Select all / duplicate | `Ctrl+A` / `Ctrl+D` |
| Cut / copy / paste | `Ctrl+X` / `Ctrl+C` / `Ctrl+V` |
| Group / ungroup | `Ctrl+G` / `Ctrl+Shift+G` |
| Rotate clockwise / counterclockwise | `R` / `Shift+R` |
| Align edges or centers / distribute centers | **Properties** with at least 2 / 3 parts or groups selected |
| Undo / redo | `Ctrl+Z` / `Ctrl+Y` or `Ctrl+Shift+Z` |
| Run, pause or resume / stop | `F6` / `Shift+F6` |

Copies include the wiring between selected parts. Explicitly selecting a wire also copies both endpoint parts. Paste works across projects in the same session. Conflicting signal and bus names get a suffix, such as `DATA_2`, so copies stay electrically independent.

For a reusable circuit, select the parts, open **Blocks**, give it a name and click **Save selection as block**. **Place** inserts an independent, editable group. Ungroup to arrange its members. Blocks are stored on this device. Use **.csp** to export a block with its components, models and sketches, or **Import block (.csp)** to reuse a saved project.

## Component editor and pinouts

Choose **Pinout** in Parts, or select a placed part and open **Properties → Datasheet & pinout**. Search by pin name, ID, type or function (try `PWM` on the Uno). Select a row or a terminal to match it to the diagram. Dimensions, ratings, notes, the default footprint and pin descriptions are available offline. An optional **Publisher datasheet** link opens in your browser and requires an HTTPS URL without embedded credentials.

1. In **Parts**, choose **+ New component** or **Edit**. Enter a name, category, dimensions in millimetres, ratings and any manufacturer details. Keep the automatic symbol or choose **Import SVG**. A new part uses a box matching its dimensions in 3D. For a mesh, start with [3D Model / Servo Rig](#import-a-moving-model).
2. Open **Pins**. Add or select a pin to set its name, type and function. Drag it on the diagram or enter X/Y relative to the centre. Moving a pin also sets 3D X/Z; adjust the 3D coordinates separately for an offset terminal. Y is height in 3D.
3. Choose **Save component** to keep it in the local library or **Save & place** to add it to the circuit. Use **.csc** to share a part. A saved `.csp` includes the definitions and assets used by the circuit.

**Save revision** updates all linked instances in the current project in one undo step. **Save as copy** creates an independent part. Built-in edits always create a copy; **Use copy for …** also relinks the placed parts. Pin IDs preserve connections when you rename terminals. Built-in models and imported footprints have fixed pin layouts. You cannot remove a pin used by wiring, labels, probes, PCB placements or servo joints from a linked revision. A new pinout defines geometry and connections; adding ratings alone does not create a simulation model.

## Bill of materials

Open **Bill of materials** on the toolbar, in **Commands** (`Ctrl+K`) or in the desktop **File** menu. The list groups placed parts by definition, electrical value and footprint. For example, changing one of two identical resistors from 220 Ω to 330 Ω creates a second line. Moving a part or toggling a switch keeps the price.

Enter a unit price from `0` to `999999.9999` using a decimal point. A blank price counts as unpriced; `0` counts as free. The subtotal covers priced parts until every line has a price. Changing currency relabels the amounts without converting them. **Apply prices** makes one undoable edit; save the `.csp` to keep the prices and currency. **Export CSV** includes all rows and the total using the current entries, even when filtered or before applying changes.

## Export a drawing

Choose **Export drawing** on the toolbar, in **Commands** or under **File** on desktop. Select **Breadboard**, **Schematic** or **PCB layout** from any workspace. The preview fits the whole drawing, independent of zoom, grid, selection and live readings. Choose a light or dark background and, where available, pin names, wire numbers or silkscreen.

| Format | Output |
| --- | --- |
| PDF | One A4 or US Letter page, automatically oriented, with a lossless 300 dpi image and 10 mm margins. |
| PNG | A lossless image with a solid background and a 1200, 2400 or 4096 px long edge. |
| SVG | A standalone drawing with scalable paths, text and embedded symbol artwork. |

The PCB drawing shows both copper layers from above. A circuit without a saved layout gets an automatic placement preview. Use [Export PCB](#export-manufacturing-files-and-3d-models) for fabrication files and 3D models.

## Version history

Saving a `.csp` adds a local version. To record unsaved work, open **Version history** on the toolbar, in **Commands** or in the desktop **File** menu. Enter a name such as `Before rerouting` and click **Create checkpoint**. A checkpoint leaves the project file and its unsaved status alone.

1. Select a version on the left. **Compare with** defaults to the working copy; choose another saved version to compare two snapshots. Switch between Breadboard, Schematic and PCB layout. The aligned drawings highlight added, removed and changed parts, wires, placements and copper. The summary also reports edits such as sketch, firmware, price and design rule changes.
2. **Restore version** first stores the working copy as **Before restore**, then opens the selected snapshot with unsaved changes. Save to write it to disk. Restoring a different project clears the file path. Use the project list to find the previous project's backup.
3. **Delete version** removes the selected local snapshot after confirmation. Circuit Studio keeps the newest automatic saves and backups within 20 entries and 100 MiB per project. Named checkpoints stay until deleted.

History lives in the current browser or desktop profile. Renaming a project or using **Save As** keeps its history. Copies of the `.csp` carry the current design and project identity; the history itself stays on this device. Keep project files separately if you clear local app data. If local storage fills up, a successful file save still stands, and restore waits until it can back up your work.

## Commands and electrical checks

Press `Ctrl+K` on the canvas or click **Commands**. Search by action, category or shortcut, use the arrow keys to select an action and press `Enter`. Open **Keyboard shortcuts** (`Ctrl+,`) to record a new binding, clear it or restore defaults. Changes are saved on this device. Text fields and the Arduino editor retain their editing shortcuts.

Open **Checks** or search for `ERC` in Commands. Select a finding or use **Prev** and **Next** to center the affected part, pin or wire in the visible views. The list updates as you edit. Broken wires and detached labels can be removed directly from the report.

The checker uses the simulator's connectivity to find shorts, conflicting supplies, open connections, shorted bus lanes, bypassed parts, LED drive problems and direct voltage or resistor power violations. These are static checks. Run the simulator to examine firmware-driven pins, currents and voltage drops through components.

## Lay out a PCB

**Try a finished board:** Choose **PCB → Import KiCad**, select [RC_Filter.kicad_pcb](samples/pcb/RC_Filter.kicad_pcb) and click **Import board**. The 36 × 22 × 1.6 mm filter has six footprints, three nets, nine tracks, a through via, a cutout and a mounting slot. **DRC** should read **0**. Select **OUT** to follow the signal from R1 through the via to C1 on the back and J2. Choose **Export PCB → 3D assembly (.glb) → View back** to see C1.

**Start from a circuit:** Wire parts in Breadboard or Schematic and select **PCB**. The board uses the same pin connections, breadboard strips, named nets and bus lanes as the simulator. Breadboard sockets do not become PCB holes. Moving a footprint leaves the drawing in place. Switching views alone does not modify an older project. Save the project (`Ctrl+S`) to keep PCB edits, design rules and footprints in the `.csp` alongside the circuit.

1. **Place parts.** Drag a footprint to snap it to the grid. Use `R` / `Shift+R` to rotate, or set X, Y, rotation and side in **Properties**. Drag empty space to pan, scroll to zoom and press `F` to fit. Set thickness and, for rectangular boards, width and height under **Board**. Measurements are in millimetres, viewed from above with Y increasing downwards.
2. **Check the land patterns.** Select a footprint to change its pattern or a pad to adjust its local position, dimensions and drill. The Uno and ESP32 use signal headers. Common passives and LEDs have default through-hole patterns; other modules may use an off-board connector. Two-pin parts also offer an 0805 pattern. Match the pitch, drill and pin order to the parts you intend to fit.
3. **Route connections.** Dashed airwires show remaining connections. Choose the front (`F.Cu`, red) or back (`B.Cu`, blue), set **Width**, then click **Route** (`X`). Start on a connected pad, track or via. Click for corners; choose 45°, 90° or free bends and hold `Shift` to swap the bend. Choose **Via** (`V`) and click to place it and change layers. Finish on the same net or click **Finish** for a partial route. `Esc` cancels the draft. A completed route is one undo step.
4. **Check the board.** Click **DRC** or the unrouted count, then select a finding to locate it. Checks run after each edit and cover shorts, clearance, track width, drill size and spacing, annular rings, edges and cutouts, missing pads, orphaned or isolated copper and unrouted nets. Moving a part or changing a schematic connection can leave existing copper disconnected. Select a track or via to edit or delete it.

The default **Design rules** are 0.2 mm copper clearance, 0.3 mm edge clearance, 0.2 mm minimum track width, 0.3 mm minimum drill and 0.15 mm minimum annular ring. Set these to your fabricator's limits. PCB checks cover copper geometry and connectivity; use the circuit's **Checks** panel for electrical checks.

### Auto-route with Freerouting

**Auto-route** uses [Freerouting CLI 2.6.0](https://github.com/freerouting/freerouting/releases/tag/v2.6.0) ([GPL-3.0 source](https://github.com/freerouting/freerouting/tree/v2.6.0)). It runs as a separate local process.

**macOS:** The installer includes both the native CLI for macOS 15+ and a headless JAR for macOS 13–14. For 13–14, install a [Temurin 25 JDK](https://adoptium.net/temurin/releases/?os=mac&version=25&package=jdk) for the Mac's processor or run `brew install --cask temurin@25` with Homebrew. Check that `/usr/libexec/java_home -F -v '25+'` prints the JDK path. Freerouting can then run offline.

**Windows x64:** The native build needs no Java. From the project directory, after `npm ci`, install it once:

```powershell
npm run setup:router
```

For offline installation, download `freerouting-cli-2.6.0-windows-x64.zip` from the release and run `npm run setup:router -- "C:\Downloads\freerouting-cli-2.6.0-windows-x64.zip"`. The installer verifies the archive's SHA-256 and places the executable under `%LOCALAPPDATA%\Circuit Studio\tools\freerouting-2.6.0`. To use an existing installation, set `FREEROUTING_CLI` to the absolute executable path before launching the app.

- **Desktop:** Click **Auto-route**. Existing tracks and vias are protected. You can cancel the job; it times out after two minutes. The new copper is one undoable edit. Check DRC for any remaining connections.
- **Browser or desktop:** Open **Routing files** (the arrow next to **Auto-route**) → **Export DSN**. Route that file in Freerouting, save its `.ses` session, then choose **Import SES** on the same board. Export a fresh DSN after changing placement, connectivity, rules or copper. Editing, manual routing, checks, KiCad import and exports work without the CLI.

### Import a KiCad board

**Import KiCad** opens a `.kicad_pcb` (up to 16 MiB) as a new, unsaved project. Review the preview and import notes. If the current project has edits, choose **Save and import** to keep them. Save the result as a `.csp`.

- The importer reads `footprint` and legacy `module` entries, references, values, named nets, rotated front/back pads, through holes, oval slots, traces, through vias, thickness and a closed `Edge.Cuts` outline with cutouts. Arcs are approximated with short segments. A missing outline gets a fitted rectangle; open contours and multiple separate boards are unsupported.
- **Open schematic** shows generated pin blocks linked by net labels. A board file does not supply the original schematic or component simulation models. Project-specific rules, inner layers, zones, pours, keepouts, blind/buried/micro vias, artwork and external 3D models are omitted. Custom pads, drill offsets, chamfers and per-layer pad geometry may be simplified. Review the import notes and DRC, especially for connections that depended on a pour.

### Export manufacturing files and 3D models

Choose **Export PCB** and review the dimensions, import notes and DRC count. **Review checks** returns to the findings. Exporting does not save or modify the project.

| Format | Contents |
| --- | --- |
| **Gerber + drill (.zip)** | Metric RS-274X Gerbers (4.6) for both copper and solder mask layers, paste where used, optional generated silkscreen, closed board profile and cutouts. Includes separate drill files where needed and a `README.txt` with dimensions, settings, checks and file list. Default mask expansion is 0.05 mm per side, with vias covered. |
| **Plated / Non-plated drill (.drl)** | Metric decimal Excellon. Plated pads and vias go in `PTH`; mechanical holes go in `NPTH`. Slots use `G85`. The individual files match the ones in the ZIP. |
| **3D assembly (.glb)** | Self-contained glTF 2.0 in metres, Y up. The drilled board has embedded front/back copper, mask and silkscreen textures. Turn off **Include simplified component bodies and headers** for a bare board. Bodies are footprint-based approximations. |
| **3D bare board (.stl)** | Binary STL in millimetres, Z up. A solid board with the specified thickness, profile, cutouts, drills and slots. |

Gerbers and drills share the lower-left corner of the profile bounds as their origin, viewed from above with Y increasing upwards. Route the centreline of `Edge_Cuts.gko`. For 3D exports, drag to orbit, scroll to zoom or use **Fit preview** and **View back**. The preview reads the actual export; files over 4 MiB can be saved without a preview. Overlapping or out-of-board holes can prevent a solid model from being generated.

## Simulate over time

Click **Run** with or without an Arduino. The status bar shows simulated seconds and a speed selector (1×, 0.25×, 0.1× or 0.01×). The circuit, Uno firmware and instrument samples share a clock. **Pause** and simulator breakpoints freeze that clock. Complex circuits and fine timebases can run slower than the selected speed.

- **Try an RC circuit:** Wire a 5 V battery through a 1 kΩ resistor to one lead of a 100 µF capacitor. Return the other lead to battery negative. Probe the capacitor or select it in **Properties**. After 100 ms it should reach about 3.16 V. Pause, move the resistor's battery end from positive to negative, then resume to watch it discharge.
- **Diodes and transistors:** Adjust forward voltage, NPN/PNP polarity or current gain in **Properties**. Inspect conduction, cutoff, active operation or saturation. These are simplified piecewise-linear device models. Capacitors use backward Euler time steps.
- **Failures:** Sustained LED overcurrent, excessive LED reverse voltage or resistor overload can burn the part open. Short overloads can cool down. Look for the burnt marker and **Properties → Diagnostics**. Correct the circuit, then reset. The starter LED includes 220 Ω; set **Built-in resistor** to 0 for a bare LED with an external resistor. With a built-in resistor, **Simulation readout** breaks down the terminal voltage and total power. Compare the **LED** row to the LED limits.
- **Reset** returns to 0 s with discharged capacitors, fresh parts and reset Uno firmware, traces and simulator serial logs. **Stop** ends the run. Editing a running or paused circuit retains charge and failures on existing parts. Projects store component settings, wiring and firmware; charge, faults, button holds, probes and traces are session data.

## Virtual instruments

Open **Instruments** in the status bar. Click a channel's **Pick** button and a pin in either drawing, a 3D pin or a PCB pad, or use its pin list. Probe markers follow the same pins across views. They do not change the wiring or draw current. PCB readings use the simulated schematic connections, even on an unrouted board.

| Instrument | How to use it |
| --- | --- |
| Multimeter | Connect A and COM. Measure **V** as A minus COM. For **mA**, put them on opposite terminals of one two-terminal part; positive current enters A. **Stop** before measuring **Ω**. The passive network excludes active sources, capacitors and semiconductors. `OL` means open; below 30 Ω indicates continuity. |
| Oscilloscope | A and B show voltage, peak-to-peak swing and frequency. Leave COM at local 0 V or select a reference pin. An isolated reference or unstable solution leaves gaps. Use Auto or a fixed V/div. |
| Logic analyser | A–D show HIGH/LOW, edges, frequency and duty cycle. Set **Level** to the logic threshold in volts. Try the starter Uno's D9 with COM on GND at 1 ms/div. |
| Bench supply | Place and wire it like a battery. Set 0–30 V and 1–5000 mA in **Properties**. It holds voltage (CV), limits current (CC) or blocks reverse current. For example, 6 V limited to 10 mA across 220 Ω gives 2.20 V. |
| Signal generator | Wire OUT and COM. Choose sine, square or triangle, 0.1–1000 Hz, peak amplitude and DC offset. Square waves also have a duty control. The source has 50 Ω output resistance. |

Both traces support 0.1–500 ms/div, free run or rising/falling triggers and a selectable trigger channel. **Hold trace** freezes the display while the simulation runs. Hover or focus the graph and use `←` / `→` to inspect samples. The history is bounded to 4096 samples; use a faster timebase for narrow pulses.

**Try a low-pass filter:** Connect generator OUT through 220 Ω to a 10 µF capacitor, with its other lead on generator COM. Set a 50 Hz sine wave, 2.5 V peak and 2.5 V offset. Probe OUT with A, the resistor/capacitor junction with B and generator COM with COM. Select a rising trigger at 2.5 V and run. B should be smaller and delayed relative to A.

## Sensors, controls and modules

For a working Uno example, wire **VCC → 5V**, **GND → GND**, **OUT → A0** on any one sensor and connect a push button between **D2** and **GND**. In the Arduino IDE choose **Examples → 02. Plotter / Board Readings → Run in Simulator**. Open **Serial Monitor** with the simulator source. Change the sensor slider or numeric value in **Properties** while running. The sketch reads the actual simulated pin voltage and reports D2 as `0` while pressed.

| Part | Connections and behavior |
| --- | --- |
| Distance sensor | Analog, 2–300 cm, 3.3–5.5 V supply. OUT rises 10 mV/cm. |
| Temperature sensor (TMP36) | −40 to 125 °C, 2.7–5.5 V supply. OUT is 0.5 V + 10 mV/°C. Both buffered sensors have 100 Ω output resistance. |
| Light sensor (LDR) | 0–100,000 lx. A photoresistor and 10 kΩ pull-down give half the supply at 100 lx unloaded. More light raises OUT. |
| Potentiometer | A to ground, B to supply, W to an analog input. Set track resistance and move the wiper from A (0%) to B (100%). The connected load affects W. |
| Push button | Normally open. Hold it in the running circuit, or focus **Properties → Hold to press** and hold `Space` or `Enter`. |
| Relay module | Power at 5 V. HIGH on IN switches COM from NC to NO. Contacts are electrically isolated from the control side. |
| Motor driver | Connect a motor across OUT1/OUT2, VM to 2.5–12 V and GND to controller ground. Drive EN high or with PWM. IN1/IN2 = `10` forward, `01` reverse, equal to brake. EN low coasts. Both motor indicators show one turn per 40 simulated revolutions so you can see the direction. The RPM readout gives the motor speed. |
| Display | One common-cathode seven-segment digit. Ground COM and drive A–G or DP high. Each branch includes 330 Ω. |
| Servo (180°) | Connect SIG to a Servo-library output, V+ to 4.5–6 V and GND to shared ground. The horn and imported joints use the same pulse rules below. |
| ESP32 DevKit V1 | **Wiring only.** The 30-pin board has internally connected grounds and 3.3 V logic checks. It does not generate simulated power, GPIO or run firmware. |

## Try Blink

1. Select an Arduino in the circuit and click **Open Arduino IDE** in Properties, or right-click the board.
2. Select **Arduino Uno** and **Examples → 01. Basics / Blink**. Click **Verify**. The first build downloads Arduino AVR Boards and its tools. Later builds can use the local cache offline.
3. Click **Run in Simulator** to see D13 alternate every 500 ms. For serial output, run **Blink & Serial (multiple files)**, then open **Serial Monitor** or **Serial Plotter** with the simulator source.
4. To try the debugger, press **F9** on an executable line and choose **Tools → Debug in simulator**. Step through the sketch or continue to a breakpoint. The debug build is temporary.

**Save Project** (`Ctrl+S`) stores each board's source tabs, selected board and board options in the `.csp`. Opening a project never compiles, uploads or starts the simulator. Older `.csp` projects and `.csc` components remain supported.

**Older Blink projects:** If D1 is wired directly between D13 and GND, the bare LED now burns out from overcurrent. Select D1, set **Properties → Built-in resistor (Ω)** to `220` and click **Reset**. You can also insert a 220 Ω resistor in series and leave the built-in value at `0`.

### Watch variables

While paused, use **Watch → Add variable…** to pin a value. Step or continue to another breakpoint to refresh it. For example, set a breakpoint inside `showState` in `Report.ino` of **Blink & Serial (multiple files)** and watch `on` alternate between `true` and `false`.

The Uno debugger reads scalar globals and supported local variables from the paused AVR using compiler debug information. Raw SRAM globals remain available as unsigned numbers if type information is missing. Hardware watches use variables reported by GDB in the current frame. Optimized-out or out-of-scope values may be unavailable. Watches do not evaluate arbitrary expressions.

## Try the three-joint finger

[Watch the desktop recording](screenshots/ServoFinger.mp4) to see the automatic sweep, individual joints and travel limits.

1. Open [ServoFinger.csp](samples/ServoFinger/ServoFinger.csp) in Circuit Studio. It includes the wired Uno, sketch, compiled firmware and articulated model. You can run it offline without a compiler or hardware.
2. Select **F1** (the finger), switch to **3D** and click **Run**. The sketch curls and opens the finger. **Properties → Servo joints** shows the applied angles, the commands from the Uno and the stops. Hover over a command to see its measured pulse width.
3. In **Serial Monitor**, send `1`, `2` or `3` to bend one joint. Send `o` to open, `h` for a half curl, `c` for a full curl or `a` to resume the sweep. **Pause** holds the pose. **Stop** returns the model to rest.

| Uno output | Finger input | GLB node | Travel | `c` command → applied |
| --- | --- | --- | --- | --- |
| D9 | S1 (orange) | `Knuckle` | 0–75° | 90° → 75° |
| D10 | S2 (green) | `Middle` | 0–100° | 110° → 100° |
| D11 | S3 (blue) | `Tip` | 0–60° | 80° → 60° |

The model follows the Uno's simulated pin pulses through the actual wiring. Each signal needs one output, a shared ground and a 4.5–6 V supply. The receiver accepts 500–2500 µs pulses with 15–25 ms between rising edges, using the Arduino Servo library's default 544–2400 µs range for 0–180°. Ordinary `analogWrite` PWM does not drive these joints. A missing signal expires after 50 ms of simulated time. By default joints follow the clipped command immediately and return to rest on signal loss. With [mechanical physics](#mechanical-physics) enabled the drive releases instead, so a raised finger can fall.

**Reuse the finger:** Import [ServoFinger.csc](samples/ServoFinger/ServoFinger.csc) via **+ Component (.csc)**, or use the source files below to change the mapping.

**Recompile:** The [sketch](samples/ServoFinger/ServoFinger.ino) uses Arduino **Servo 1.3.0** to generate the pulses. Install it from the desktop IDE's **Libraries** manager and select **Arduino Uno**. For a separate Arduino CLI installation, run `arduino-cli core install arduino:avr` and `arduino-cli lib install Servo@1.3.0`.

## Mechanical physics

Select **F1**, another imported GLB servo rig, **Servo (180°)** or **DC Motor** and turn on **Properties → Mechanical physics**. It is off by default, including in older projects. The switch and settings are per instance, support Undo/Redo and save in the `.csp`. Click **Run** to see the loads and motion. **Pause**, speed changes and simulator breakpoints use the same clock as the Uno. **Reset** starts the mechanism at rest. **Stop** discards the run's poses, velocities and loads.

### Try a blocked finger

1. Run [ServoFinger.csp](samples/ServoFinger/ServoFinger.csp) with physics enabled on **F1**. Send `o` in Serial to hold it open. Switch to **3D**, turn on **Test stop** and send `1`.
2. In **Servo joints**, compare the 45° command on D9 with the actual knuckle angle. The tip touches the orange block. **Contact** marks the touching link; **Stalled** marks a joint that cannot reach its target for at least 150 simulated ms. **Limit** means only that the requested angle exceeded the allowed travel. Turn off **Test stop** to release the finger.
3. Send `o`, set **Torque limit** to `40` mN·m and enable **Attach string to tip** with **Length** `40` mm. The blue line shows slack. Send `1` again: the line straightens and turns amber under tension. Inspect the force in newtons and slack in millimetres. Detach the string or increase its length to let the finger rise.
4. With the string detached, try **Tip payload** `25` g and **Torque limit** `3` mN·m. Compare the motion with **Gravity** on and off, then restore `120` mN·m. Higher **Friction** increases resistance at bearings and contacts.

**DC motor:** At 6 V, try a `12` mN·m torque limit and raise **Shaft load** from `0` to `15` mN·m to stall it. Reduce the load to restart it. The RPM is signed; reversing the terminals reverses the drive. The motor can coast when power is removed. The indicators still show one turn per 40 simulated turns.

### Accuracy and limits

- Rapier steps the mechanisms every 2 ms of simulated time. Bases, wiring and other electronics stay in place. Collisions use a flat workbench, simple link and component bounds and a cylindrical motor shaft. Adjacent hinged links ignore each other. Fine details, cables and the motor's display cross have no collision surfaces. A misplaced or overlapping part can block motion.
- Servo speed is capped at about 400°/s. The torque limit applies **per joint**. Mass, inertia, friction, drive torque and stall thresholds are approximations. A vertical-axis horn has little gravitational torque. Actual angles can lag the command or settle short under load.
- The string is a massless, pull-only spring with damping. It runs to the bench directly below the unbent tip; the anchor moves with placement. A moving GLB node named `Contact` defines the attachment and payload point. Otherwise the last listed link's box centre is used, or its pivot for an empty link. The slack bow is illustrative. There is no wrapping, pulley routing or string collision.
- The electrical simulation drives the motion in one direction. Servo inputs draw no motor current; the DC motor keeps its fixed resistance and simplified torque–speed curve. Stall current, back EMF, heating, gearbox play and structural stress are not predicted. Use the results to explore behaviour rather than size a real motor, load or power supply.

## Import a moving model

1. Export a self-contained **GLB** with separate named nodes. Put each node's origin at its hinge and parent the moving parts in order. In [model.glb](samples/ServoFinger/model.glb) this is `Mount → Knuckle → Middle → Tip`. Each rotation is relative to the authored local rest pose and carries its descendants.
2. Choose **Parts → + 3D Model / Servo Rig → Choose model**. Select the GLB and joint JSON together, or use **Attach joint JSON** after loading the GLB. Optionally include a 2D SVG. To try the full finger, select `model.glb`, [component.json](samples/ServoFinger/component.json) and [symbol.svg](samples/ServoFinger/symbol.svg) together.
3. Check the connector and move each slider. **Rest pose** resets the preview. Choose **Add & Place** or **Save .csc & Place** to create a reusable component. Wire the generated signal pins to the desired Uno outputs, then connect power and common ground.

This standalone joint JSON works with the sample GLB and generates a stationary connector:

```json
{
  "powerPin": "vcc",
  "groundPin": "gnd",
  "joints": [
    { "node": "Knuckle", "servoPin": "s1", "axis": { "x": 0, "y": 0, "z": 1 }, "minDeg": 0, "maxDeg": 75 },
    { "node": "Middle", "servoPin": "s2", "axis": { "x": 0, "y": 0, "z": 1 }, "minDeg": 0, "maxDeg": 100 },
    { "node": "Tip", "servoPin": "s3", "axis": { "x": 0, "y": 0, "z": 1 }, "minDeg": 0, "maxDeg": 60 }
  ]
}
```

Use 1–16 unique, case-sensitive hinge names and unit-length local axes. Set `0 ≤ minDeg < maxDeg ≤ 180`. `servoPin` is a component pin ID; wiring determines which Uno pin drives it. Reuse a signal ID to move several joints together with independent stops. For exact connector positions, scale, rotation and offset, use a full `component.json` with the same object under `model3D.servoRig`. Signal pins must be `digital` or `pwm`; power and ground must have their matching types.

For a static GLB, glTF, OBJ or STL, choose the model without joint JSON. Supply any missing glTF buffers or textures, set the transform, then click the model surface or **+ Add Pin** to create and name connections.

## Editing and hardware

- **Open folder** reads up to 32 UTF-8 files in one directory (`.ino`, `.h`, `.hpp`, `.c`, `.cpp`, up to 256 KiB each). With multiple `.ino` files, name the main file after the folder. **Export folder** and **Sketchbook → Save a copy** create a new folder.
- Press **Ctrl+Space** for suggestions, **F12** to follow a sketch definition or header, and **Ctrl+T** to format the active file. Click a compiler message in **Problems** to jump to its source.
- Use **Boards** and **Libraries** to install the target core and any libraries before working offline. Package downloads and index updates require internet. **Libraries → Install ZIP** accepts a local library.
- Connect a physical board, click **Refresh**, select its board and port, then click **Upload**. For a two-way check, upload **Serial Echo**, select **Serial Monitor → Board Port**, choose **9600 baud**, click **Connect** and send a line.
- **Tools** provides board-specific options, binary export and external programmers. **Upload and debug** writes a debug build and requires a supported GCC/OpenOCD target and probe. The classic Uno uses the simulator debugger.

### Live readings from a physical board

Upload **02. Plotter / Board Readings** to a connected Uno. Choose its port, open **Live readings**, select **9600 baud** and click **Connect**. This tab uses the hardware serial stream. The sketch must print the values to monitor, one sample per line. Examples: `A0:512,volts:2.502,D2:HIGH`, `temperature=23.5` or `{"temperature":23.5,"D2":0}`.

Each channel shows the latest number, a trend and the range over its last 80 samples. Channels without updates for three seconds are marked stale. **Hold readings** freezes the view while data continues arriving; **Release** catches up. **Clear** or reconnect to start a fresh history. The monitor keeps up to 32 labels and discards lines over 4096 characters.

## Development

From `circuit-studio/`, use Node.js 22.22 or later and install the locked dependencies. On a Mac, run `npm run setup:mac` once after `npm ci` to provision the development Arduino CLI and Freerouting for your CPU and macOS version.

```powershell
npm ci
npm run setup:mac    # macOS development only
npm run dev:electron
```

Use `npm run dev` for the browser. The component editor, BOM, drawing exports, version history and tutorials require no extra packages. They reuse the existing `idb` and `jszip` dependencies, native SVG, canvas, compression and Web Workers. The simulator uses `avr8js` and Three.js. Only one-click PCB routing needs the [optional router](#auto-route-with-freerouting).

**Physics dependency:** `npm ci` includes `@dimforge/rapier3d-compat` (0.21.0 in the lockfile). To add the dependency to an existing source checkout, run `npm install @dimforge/rapier3d-compat`. It provides the rigid bodies, contacts and motorized hinges. Its WebAssembly is bundled locally and loaded by the simulation worker only when a part has physics enabled. The packaged app needs no separate install or network connection for physics.

Run `npm run lint`, `npm test` and `npm run build` for checks. On Windows, `npm run build:electron:dir` builds `release/win-unpacked/Circuit Studio.exe` with its accompanying files and `npm run build:electron` builds the NSIS installer.

| IDE dependency | Purpose | Install command |
| --- | --- | --- |
| `monaco-editor`, `@monaco-editor/react` | Locally bundled editor, C++ syntax highlighting and worker, loaded when the IDE opens | `npm install monaco-editor @monaco-editor/react` |
| `@wasm-fmt/clang-format` | On-demand offline formatting in a WebAssembly worker | `npm install @wasm-fmt/clang-format` |

[Arduino CLI 1.6.1](https://github.com/arduino/arduino-cli/releases/tag/v1.6.1) ships with its [license](resources/arduino-cli/LICENSE.txt) in the application's resources. Only Electron's main process starts the CLI. It keeps board tools and libraries under the app profile's `arduino-cli` directory. No system-wide CLI installation is required.

### Build the universal Mac installer

Run `npm ci` and `npm run build:mac` from `circuit-studio/` on a Mac or Windows x64. The build writes a `.pkg` and SHA-256 file in `release/`. On Windows, the account needs permission to create symbolic links (for example, Windows Developer Mode). On macOS the script uses Apple's `codesign`, `pkgbuild` and `productbuild`.

`npm ci` installs the build-only dependencies: `@electron/asar` packages the application and workers, `plist` writes bundle metadata, and `tar` reads the tool distributions. To add these pins separately: `npm install -D -E @electron/asar@3.4.1 plist@3.1.0 tar@7.5.24`.

The build verifies SHA-256 pins in `scripts/release-assets.mjs` for [Electron](https://github.com/electron/electron/releases/tag/v45.8.3), Arduino CLI and Freerouting. Windows cross-builds also fetch [rcodesign 0.29.0](https://github.com/indygreg/apple-platform-rs/releases/tag/apple-codesign/0.29.0) for ad-hoc signing and [macospkg 0.8.0](https://github.com/deploymenttheory/go-macos-pkg/releases/tag/v0.8.0) for installer creation. Set `CIRCUIT_STUDIO_CACHE` to keep downloads across clean installs; the default is `node_modules/.cache/circuit-studio`. Both CPU slices, both V8 snapshots and the framework links are included in the same app. This build does not use a Developer ID certificate or submit anything to Apple.

To check an installed build on macOS, run `codesign --verify --deep --strict --verbose=2 "/Applications/Circuit Studio.app"` and `"/Applications/Circuit Studio.app/Contents/Resources/arduino-cli/arduino-cli" version`. Try [Blink](#try-blink), **PCB → Auto-route** on the starter circuit and [Servo Finger](#try-the-three-joint-finger). For a hardware check, use [Serial Echo](#editing-and-hardware) with an attached board.

## React + TypeScript + Vite

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
