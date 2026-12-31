# Circuit Studio

Circuit Studio combines a 2D/3D circuit editor, an Arduino sketch editor and an Uno simulator. For compilation, hardware access and debugging, use the Windows x64 desktop app.

## Try Blink

1. Select an Arduino in the circuit and click **Open Arduino IDE** in Properties, or right-click the board.
2. Select **Arduino Uno** and **Examples → 01. Basics / Blink**. Click **Verify**. The first build downloads Arduino AVR Boards and its tools. Later builds can use the local cache offline.
3. Click **Run in Simulator** to see D13 alternate every 500 ms. For serial output, run **Blink & Serial (multiple files)**, then open **Serial Monitor** or **Serial Plotter** with the simulator source.
4. To try the debugger, press **F9** on an executable line and choose **Tools → Debug in simulator**. Step through the sketch or continue to a breakpoint. The debug build is temporary.

**Save Project** (`Ctrl+S`) stores each board's source tabs, selected board and board options in the `.csp`. Opening a project never compiles, uploads or starts the simulator. Older `.csp` projects and `.csc` components remain supported.

## Editing and hardware

- **Open folder** reads up to 32 UTF-8 files in one directory (`.ino`, `.h`, `.hpp`, `.c`, `.cpp`, up to 256 KiB each). With multiple `.ino` files, name the main file after the folder. **Export folder** and **Sketchbook → Save a copy** create a new folder.
- Press **Ctrl+Space** for suggestions, **F12** to follow a sketch definition or header, and **Ctrl+T** to format the active file. Click a compiler message in **Problems** to jump to its source.
- Use **Boards** and **Libraries** to install the target core and any libraries before working offline. Package downloads and index updates require internet. **Libraries → Install ZIP** accepts a local library.
- Connect a physical board, click **Refresh**, select its board and port, then click **Upload**. For a two-way check, upload **Serial Echo**, select **Serial Monitor → Board Port**, choose **9600 baud**, click **Connect** and send a line.
- **Tools** provides board-specific options, binary export and external programmers. **Upload and debug** writes a debug build and requires a supported GCC/OpenOCD target and probe. The classic Uno uses the simulator debugger.

## Development

Use `npm ci` to install the locked dependencies, then `npm run dev:electron` to launch. Run `npm run lint`, `npm test` and `npm run build` for checks. `npm run build:electron:dir` builds `release/win-unpacked/Circuit Studio.exe` with its accompanying files.

| IDE dependency | Purpose | Install command |
| --- | --- | --- |
| `monaco-editor`, `@monaco-editor/react` | Locally bundled editor, C++ syntax highlighting and worker, loaded when the IDE opens | `npm install monaco-editor @monaco-editor/react` |
| `@wasm-fmt/clang-format` | On-demand offline formatting in a WebAssembly worker | `npm install @wasm-fmt/clang-format` |

[Arduino CLI 1.6.1](https://github.com/arduino/arduino-cli/releases/tag/v1.6.1) ships with its [license](resources/arduino-cli/LICENSE.txt) in `resources/arduino-cli`. Only Electron's main process starts the CLI. It keeps board tools and libraries under the app profile's `arduino-cli` directory. No system-wide CLI installation is required.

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
