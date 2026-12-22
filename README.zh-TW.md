# Markdown Editor Tweaks

[English](README.md) | 繁體中文

讓 VS Code 內建的 **Markdown Editor**（`vscode.markdown.editor`）：

- 固定使用淺色，VS Code 其他部分維持原本主題
- 調整內文寬度（內建寫死 900px）
- 調整字型大小
- 單擊圖片以彈出視窗放大檢視（大圖不再被縮到看不清楚）

介面文字跟隨 VS Code 的顯示語言（英文、繁體中文；簡體中文介面也顯示繁體中文）。

都可以直接在 Editor 裡切換：開啟 Markdown Editor 後，點右上角的齒輪按鈕。

## 安裝

到 [Releases](https://github.com/mrhihi/markdown-editor-tweaks/releases) 下載最新的 `.vsix`，然後：

```sh
code --install-extension markdown-editor-tweaks-<版本>.vsix
```

或在 VS Code 的擴充功能面板選 **⋯ → Install from VSIX…**。

## 設定

| 設定 | 預設 | 說明 |
|---|---|---|
| `markdownEditorTweaks.lightTheme` | `true` | 固定淺色 |
| `markdownEditorTweaks.width` | `"1200"` | 內文最大寬度：px 數字（例 `"1200"`）、分頁寬度百分比（例 `"80%"`）、或 `full` 填滿視窗；`900` 為內建預設 |
| `markdownEditorTweaks.imageZoom` | `true` | 單擊圖片開啟放大視窗 |
| `markdownEditorTweaks.frontMatterWrap` | `true` | YAML front matter 長行自動換行 |
| `markdownEditorTweaks.openLargeFiles` | `false` | 超過內建大小上限（VS Code 1.151 為 64 KB）的檔案也用 Markdown Editor 開啟 |
| `markdown.preview.fontSize` | — | 內建設定，Markdown Editor 會即時套用 |

指令：

- **Markdown Editor：寬度 / 字型 / 配色 / 圖片**：開啟選單（同齒輪按鈕）
- **Markdown Editor Tweaks：重新套用樣式**
- **Markdown Editor Tweaks：還原內建樣式**

## 圖片放大

- 單擊圖片：開啟彈出視窗，大圖縮放到符合視窗，小圖以原始大小顯示
- 下方工具列：− / 目前比例 / + / 符合視窗 / 100% / 關閉
- 快捷鍵：`+` 或 `=` 放大、`-` 縮小、`0` 符合視窗、`1` 原始大小、`Esc` 關閉
- 點圖片：大圖在「符合視窗 ↔ 100%」間切換，小圖在「100% ↔ 200%」間切換（以點擊處為中心）
- 滾輪或觸控板雙指開合：縮放；拖曳：移動
- 點背景：關閉

開啟此功能後，在編輯模式下點圖片不會再移動游標，要編輯圖片語法請點圖片旁邊或用方向鍵移過去。數學公式（KaTeX）不受影響。

## 大型檔案

即使已把 Markdown Editor 設為預設，VS Code 仍會用文字編輯器開啟超過 64 KB 的檔案。開啟 `markdownEditorTweaks.openLargeFiles` 後，會自動把這些檔案切到 Markdown Editor。

- `workbench.editorAssociations` 必須有對應副檔名的設定，例如 `"*.md": "vscode.markdown.editor"`，否則不會切換。
- 開檔時可能先閃過文字編輯器，大檔也可能變慢。
- 手動切回文字編輯器後會維持文字模式，直到關閉該檔案。
- VS Code 啟動時已開啟的分頁不會切換，包括從命令列帶入的檔案。
- 這項功能使用 VS Code 內部指令，VS Code 改版後可能失效。

## 運作方式與注意事項

內建 Markdown Editor 不讀 `markdown.styles`，其他擴充套件也無法把 CSS 注入它的 webview。所以本套件會修改 VS Code 安裝目錄裡的檔案：在
`extensions/markdown-language-features/markdown-editor-out/editor.css` 末尾維護一段標記區塊：

- 第一次修改前會備份成 `editor.css.orig`。
- 圖片放大功能則是在同目錄的 `editor.js` 末尾附加一段程式（本 repo 的 `imageZoom.js`），同樣會備份成 `editor.js.orig`。
- VS Code 更新會覆蓋這些檔案，本套件啟動時會自動補回。
- 改寬度或配色後，會自動重開目前的 Markdown 分頁；其他已開的分頁要手動重開才會套用。

限制：

- VS Code 安裝目錄必須可寫入。Windows 系統版（Program Files）、Linux 套件版（`/usr/share`）、snap 版通常無法寫入。macOS 若被擋，到「系統設定 → 隱私權與安全性 → App 管理」允許 Visual Studio Code。
- 程式碼區塊在獨立 iframe 內，沿用 VS Code 主題配色，可能仍是暗色。
- 依賴內建 Editor 的內部 class 與 CSS 變數，VS Code 改版後可能失效。

## 開發與發行

每次 push 到 `main`，GitHub Actions 會用 `vsce` 打包 `.vsix`；若 `package.json` 的版本號還沒有對應的 `v<版本>` Release，就自動建立 Release 並附上 `.vsix`。要發行新版，改 `package.json` 的 `version` 後 push 即可。

## License

MIT
