# Markdown Editor Tweaks

English | [繁體中文](README.zh-TW.md)

Tweaks for VS Code's built-in **Markdown Editor** (`vscode.markdown.editor`):

- Keep it light, while the rest of VS Code keeps its own theme
- Adjust the content width (the built-in editor hard-codes 900px)
- Adjust the font size
- Click an image to open it in a zoomable lightbox, so large images are no longer shrunk past reading
- Export to PDF with the same look as the editor, including code highlighting and mermaid diagrams

Everything can be done from inside the editor: open a Markdown file in the Markdown Editor and use the gear and PDF buttons in the top-right corner.

The UI follows the VS Code display language (English and Traditional Chinese; the Simplified Chinese UI also shows Traditional Chinese).

## Install

Download the latest `.vsix` from [Releases](https://github.com/mrhihi/markdown-editor-tweaks/releases), then:

```sh
code --install-extension markdown-editor-tweaks-<version>.vsix
```

Or, in the Extensions view, choose **⋯ → Install from VSIX…**.

## Settings

| Setting | Default | Description |
|---|---|---|
| `markdownEditorTweaks.lightTheme` | `true` | Always use a light color scheme |
| `markdownEditorTweaks.width` | `"1200"` | Maximum content width: px (e.g. `"1200"`), a percentage of the tab width (e.g. `"80%"`), or `full`; `900` is the built-in default |
| `markdownEditorTweaks.imageZoom` | `true` | Click an image to open the lightbox |
| `markdownEditorTweaks.frontMatterWrap` | `true` | Wrap long lines in the YAML front matter |
| `markdownEditorTweaks.openLargeFiles` | `false` | Also use the Markdown Editor for files over its built-in size limit (64 KB in VS Code 1.151) |
| `markdownEditorTweaks.pdfBrowserPath` | `""` | Full path of the Chrome, Edge or Chromium executable used to export PDFs; empty finds it automatically. On macOS, use the file inside the app, e.g. `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` |
| `markdown.preview.fontSize` | — | Built-in setting; the Markdown Editor applies it immediately |

Commands:

- **Markdown Editor: Width / Font / Colors / Images**: opens the menu (same as the gear button)
- **Markdown Editor: Export PDF**: opens the export settings (same as the PDF button)
- **Markdown Editor Tweaks: Re-apply Styles**
- **Markdown Editor Tweaks: Restore Built-in Styles**

## Image zoom

- Click an image: opens the lightbox. Large images are fitted to the window; small images are shown at actual size
- Toolbar at the bottom: − / current zoom / + / Fit / 100% / close
- Keys: `+` or `=` zoom in, `-` zoom out, `0` fit to window, `1` actual size, `Esc` close
- Click the image: large images toggle between fit and 100%, small images between 100% and 200%, centred on the click
- Mouse wheel or trackpad pinch: zoom; drag: pan
- Click the backdrop: close

With this enabled, clicking an image in edit mode no longer moves the cursor there. To edit the image syntax, click next to the image or move there with the arrow keys. Math (KaTeX) images are not affected.

## Export to PDF

Click the PDF button in the top-right corner of the Markdown Editor, adjust the settings, then choose **Export PDF** and where to save the file. Unsaved changes are included.

- **Page**: paper size (A4, A3, A5, B5, Letter, Legal), orientation, margins, font size and scale
- **Content**: background colors, code highlighting, wrapping of long code lines, front matter, a new page for each H1
- **Header and footer**: file name, page numbers. Each needs a margin of at least 10 mm, so a smaller top or bottom margin is raised
- **Navigation**: PDF bookmarks made from the headings, shown in the PDF reader's sidebar, and how many heading levels they include

The settings are remembered when you export, and used for every file. **Restore Defaults** resets the form. The PDF is always light and fills the paper width, whatever the VS Code theme and the editor's content width are.

Limitations:

- It needs Chrome, Edge or Chromium, which it runs in the background. If yours is not found, set `markdownEditorTweaks.pdfBrowserPath`.
- Code colors are close to the editor's, but not identical.
- It relies on internals of the built-in editor, so a VS Code update may break it.
- Links to headings in the same document jump to them in the PDF. Links to custom HTML anchors (such as `<a id>`) and relative links to other files are not clickable.
- Collapsed `<details>` sections are always expanded in the PDF.
- With wrapping turned off, the part of a code line that does not fit the page is cut off.
- Only files on this computer are supported, not unsaved new files or remote windows.
- Tested on macOS only; Windows and Linux are untested.

## Large files

Even when the Markdown Editor is your default, VS Code opens files over 64 KB in the text editor. Turn on `markdownEditorTweaks.openLargeFiles` to switch those files to the Markdown Editor automatically.

- It applies only if `workbench.editorAssociations` maps the extension, e.g. `"*.md": "vscode.markdown.editor"`.
- The text editor may flash briefly first, and large files may be slow.
- If you switch a file back to the text editor, it stays there until you close it.
- Tabs already open when VS Code starts are left as they are, including a file passed on the command line.
- It uses an internal VS Code command, so a VS Code update may break it.

## How it works, and caveats

The built-in Markdown Editor ignores `markdown.styles`, and no extension can inject CSS into its webview. So this extension modifies files inside the VS Code installation, under `extensions/markdown-language-features/markdown-editor-out/`:

- It keeps a marked block at the end of `editor.css` (light colors and content width).
- For image zoom, it appends this repo's `imageZoom.js` to the end of `editor.js`.
- Before the first change it backs each file up as `editor.css.orig` / `editor.js.orig`.
- VS Code updates overwrite these files; the extension re-applies its changes on startup.
- After you change the width or colors, the current Markdown tab is reopened automatically. Other open Markdown tabs need to be reopened by hand.

Limitations:

- The VS Code installation must be writable. The Windows system installer (Program Files), Linux package installs (`/usr/share`) and snap installs usually are not. On macOS, if writes are blocked, allow Visual Studio Code under System Settings → Privacy & Security → App Management.
- Code blocks render in separate iframes that use the VS Code theme, so they may stay dark.
- It relies on internal class names and CSS variables of the built-in editor, so a VS Code update may break it.

## Localization

- `package.nls.json` / `package.nls.zh-tw.json`: command titles and setting descriptions
- `l10n/bundle.l10n.zh-tw.json`: messages and menus (keys are the English strings), including the image toolbar and the PDF export settings, whose strings are injected into their webviews in the VS Code display language
- The `zh-cn` files are copies of the `zh-tw` ones

## Development and releases

Every push to `main` runs GitHub Actions, which packages the `.vsix` with `vsce`. If there is no `v<version>` release yet for the version in `package.json`, it creates one with the `.vsix` attached. To publish a new version, bump `version` in `package.json` and push.

## License

MIT
