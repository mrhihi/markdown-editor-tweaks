// 內建 Markdown Editor (vscode.markdown.editor) 的 webview 不吃 markdown.styles，
// 其他擴充套件也無法把 CSS 注入它的 iframe，唯一能影響它的是它自己載入的 editor.css。
// 本套件負責在 editor.css 末尾維護一段覆寫區塊（淺色 + 內文寬度 + front matter 換行），
// 在 editor.js 末尾維護一段圖片放大程式（imageZoom.js），
// 並在 VS Code 更新蓋掉這兩個檔後於啟動時自動補回。
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { createExportPdfCommand } = require('./pdfOptions');

const VIEW_TYPE = 'vscode.markdown.editor';
const SECTION = 'markdownEditorTweaks';
const BEGIN = '/* >>> markdown-editor-light >>> */';
const END = '/* <<< markdown-editor-light <<< */';
const JS_BEGIN = '/* >>> markdown-editor-tweaks:image-zoom >>> */';
const JS_END = '/* <<< markdown-editor-tweaks:image-zoom <<< */';
let extensionPath = __dirname;
// imageZoom.js 在 webview 內執行，拿不到 vscode.l10n，所以由這裡翻譯後注入
const WEBVIEW_STRINGS = ["Current zoom", "Zoom out (-)", "Zoom in (+)", "Fit", "Fit to window (0)", "Actual size (1)", "Close (Esc)"];
const DEFAULT_WIDTH = '900';
// 寬度：正整數 (px)、1–100 的百分比 (例 80%)、或 full
const WIDTH_RE = /^(full|[1-9][0-9]*|([1-9][0-9]?|100)%)$/;
const t = vscode.l10n.t;
const widthLabel = (w) => (w === 'full' ? t('Fill window') : w.endsWith('%') ? t('{0} of tab width', w) : `${w}px`);

function editorOutPath(name) {
	return path.join(vscode.env.appRoot, 'extensions', 'markdown-language-features', 'markdown-editor-out', name);
}

const LIGHT_VARS = {
	'editor-background': '#ffffff',
	'editor-foreground': '#24292f',
	'foreground': '#24292f',
	'descriptionForeground': '#57606a',
	'disabledForeground': '#8c959f',
	'icon-foreground': '#424a53',
	'editorCursor-foreground': '#24292f',
	'editorWhitespace-foreground': '#d0d7de',
	'focusBorder': '#0969da',
	'textLink-foreground': '#0969da',
	'textLink-activeForeground': '#0550ae',
	'textPreformat-foreground': '#24292f',
	'textPreformat-background': '#eff1f3',
	'textCodeBlock-background': '#f6f8fa',
	'textBlockQuote-background': '#f6f8fa',
	'textBlockQuote-border': '#d0d7de',
	'textSeparator-foreground': '#d0d7de',
	'editorWidget-background': '#f6f8fa',
	'editorWidget-foreground': '#24292f',
	'editorWidget-border': '#d0d7de',
	'editorHoverWidget-background': '#ffffff',
	'editorHoverWidget-foreground': '#24292f',
	'editorHoverWidget-border': '#d0d7de',
	'editorSuggestWidget-background': '#ffffff',
	'editorSuggestWidget-foreground': '#24292f',
	'editorSuggestWidget-border': '#d0d7de',
	'editorSuggestWidget-selectedBackground': '#ddf4ff',
	'editorSuggestWidget-selectedForeground': '#24292f',
	'editorSuggestWidget-selectedIconForeground': '#24292f',
	'editorSuggestWidget-highlightForeground': '#0969da',
	'editorSuggestWidget-focusHighlightForeground': '#0969da',
	'editor-findMatchBackground': '#fff8c5',
	'editor-findMatchHighlightBackground': '#fff8c580',
	'editor-symbolHighlightBackground': '#ddf4ff',
	'widget-border': '#d0d7de',
	'widget-shadow': 'rgba(140, 149, 159, 0.3)',
	'menu-background': '#ffffff',
	'menu-border': '#d0d7de',
	'input-background': '#ffffff',
	'input-foreground': '#24292f',
	'input-border': '#d0d7de',
	'input-placeholderForeground': '#6e7781',
	'inputOption-activeBackground': '#ddf4ff',
	'inputOption-activeBorder': '#0969da',
	'inputOption-activeForeground': '#24292f',
	'inputOption-hoverBackground': '#eaeef2',
	'list-hoverBackground': '#eaeef2',
	'list-activeSelectionBackground': '#ddf4ff',
	'list-activeSelectionForeground': '#24292f',
	'toolbar-hoverBackground': '#eaeef2',
	'button-secondaryBackground': '#eaeef2',
	'button-secondaryForeground': '#24292f',
	'button-secondaryHoverBackground': '#d0d7de',
	'scrollbarSlider-background': 'rgba(100, 100, 100, 0.25)',
	'chat-requestBorder': '#d0d7de',
	'errorForeground': '#cf222e',
	'editorError-foreground': '#cf222e',
	'editorWarning-foreground': '#9a6700',
	'editorInfo-foreground': '#0969da',
	'editorHint-foreground': '#6e7781',
	'list-warningForeground': '#9a6700',
};

function getSettings() {
	const cfg = vscode.workspace.getConfiguration(SECTION);
	let width = String(cfg.get('width', '1200')).trim();
	if (!WIDTH_RE.test(width)) {
		width = '1200';
	}
	return {
		light: cfg.get('lightTheme', true),
		width,
		imageZoom: cfg.get('imageZoom', true),
		frontMatterWrap: cfg.get('frontMatterWrap', true),
		openLargeFiles: cfg.get('openLargeFiles', false),
	};
}

function buildBlock({ light, width, frontMatterWrap }) {
	const parts = [];
	if (light) {
		const vars = Object.entries(LIGHT_VARS).map(([k, v]) => `  --vscode-${k}: ${v} !important;`).join('\n');
		parts.push(`:root, html:root {\n  color-scheme: light !important;\n${vars}\n}`);
		parts.push('html, body, body[data-vscode-theme-kind] { color-scheme: light !important; }');
	}
	if (width !== DEFAULT_WIDTH) {
		const maxw = width === 'full' || width === '100%' ? 'none' : width.endsWith('%') ? width : `${width}px`;
		parts.push(`/* content width (built-in default is a hard-coded 900px) */\n.md-editor-content { max-width: ${maxw} !important; }`);
	}
	if (frontMatterWrap) {
		// 內建編輯器把 front matter 畫成 <pre class="md-front-matter">，預設不換行只能橫向捲動
		parts.push('/* wrap long lines in YAML front matter */\npre.md-front-matter, pre.md-front-matter code { white-space: pre-wrap !important; overflow-wrap: anywhere !important; }');
	}
	return parts.length ? `${BEGIN}\n${parts.join('\n')}\n${END}\n` : '';
}

function buildJsBlock({ imageZoom }) {
	if (!imageZoom) {
		return '';
	}
	const code = fs.readFileSync(path.join(extensionPath, 'imageZoom.js'), 'utf8');
	// 依 VS Code 介面語言把圖片工具列的文字一起寫進去（語言改變時，下次啟動會重新套用）
	const strings = Object.fromEntries(WEBVIEW_STRINGS.map((s) => [s, t(s)]));
	const l10n = `window.__mdtL10n = ${JSON.stringify(strings)};`;
	return `${JS_BEGIN}\n${l10n}\n${code.replace(/\n*$/, '')}\n${JS_END}\n`;
}

function stripBlock(text, begin = BEGIN, end = END) {
	const start = text.indexOf(begin);
	if (start < 0) {
		return text;
	}
	const endIdx = text.indexOf(end, start);
	const tail = endIdx < 0 ? '' : text.slice(endIdx + end.length).replace(/^\n/, '');
	// 只拿掉插入時加的那一個空行分隔，保留原檔結尾
	return text.slice(0, start).replace(/\n$/, '') + tail;
}

/** 把 file 末尾的 begin…end 區塊換成 block（空字串則移除）；回傳是否有變更。 */
function patchFile(file, begin, end, block) {
	const current = fs.readFileSync(file, 'utf8');
	const hasBlock = current.includes(begin);
	const base = stripBlock(current, begin, end);
	const next = block ? `${base}${base.endsWith('\n') ? '' : '\n'}\n${block}` : base;
	if (next === current) {
		return false;
	}
	if (!hasBlock) {
		// 檔案是乾淨的（剛安裝或剛更新），先備份原檔
		fs.writeFileSync(file + '.orig', current);
	}
	fs.writeFileSync(file, next);
	return true;
}

/** 依設定改寫 editor.css 與 editor.js；回傳是否有任何變更。 */
function applyAll(settings) {
	const cssChanged = patchFile(editorOutPath('editor.css'), BEGIN, END, buildBlock(settings));
	const jsChanged = patchFile(editorOutPath('editor.js'), JS_BEGIN, JS_END, buildJsBlock(settings));
	return cssChanged || jsChanged;
}

function safeApply(settings, { quiet } = {}) {
	try {
		return applyAll(settings);
	} catch (err) {
		const hint = (err.code === 'EACCES' || err.code === 'EPERM')
			? t(' (macOS may be blocking changes to files inside the app: System Settings → Privacy & Security → App Management → allow Visual Studio Code)')
			: '';
		if (!quiet || hint) {
			vscode.window.showErrorMessage(t('Markdown Editor Tweaks: could not modify the built-in Markdown Editor files: {0}{1}', err.message, hint));
		}
		return false;
	}
}

/** CSS / JS 變更後，重開目前的 Markdown Editor 分頁讓 webview 重新載入樣式。 */
async function refreshActiveEditor() {
	const group = vscode.window.tabGroups.activeTabGroup;
	const tab = group.activeTab;
	if (!tab || !(tab.input instanceof vscode.TabInputCustom) || tab.input.viewType !== VIEW_TYPE) {
		return;
	}
	if (tab.isDirty) {
		await vscode.commands.executeCommand('workbench.action.webview.reloadWebviewAction');
		return;
	}
	const uri = tab.input.uri;
	const viewColumn = group.viewColumn;
	await vscode.window.tabGroups.close(tab, true);
	await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE, { viewColumn, preview: false });
}

function countOtherMarkdownTabs() {
	const active = vscode.window.tabGroups.activeTabGroup.activeTab;
	let n = 0;
	for (const g of vscode.window.tabGroups.all) {
		for (const t of g.tabs) {
			if (t !== active && t.input instanceof vscode.TabInputCustom && t.input.viewType === VIEW_TYPE) {
				n++;
			}
		}
	}
	return n;
}

async function afterPatchChange() {
	await refreshActiveEditor();
	const others = countOtherMarkdownTabs();
	if (others > 0) {
		vscode.window.setStatusBarMessage(t('Reopen the other {0} Markdown tab(s) to apply the new style', others), 5000);
	}
}

/** 內建 Markdown Editor 宣告的檔案大小上限；超過時 VS Code 會改用文字編輯器。讀不到則回傳 undefined。 */
function builtinMaxFileSize() {
	const ext = vscode.extensions.getExtension('vscode.markdown-language-features');
	const editors = ext?.packageJSON?.contributes?.customEditors;
	return Array.isArray(editors) ? editors.find((e) => e.viewType === VIEW_TYPE)?.maxFileSize : undefined;
}

/** 使用者是否把這個副檔名的預設編輯器設成內建 Markdown Editor。 */
function isDefaultMarkdownEditor(uri) {
	const associations = vscode.workspace.getConfiguration('workbench', uri).get('editorAssociations') || {};
	const ext = path.posix.extname(uri.path).toLowerCase();
	return !!ext && Object.entries(associations).some(([glob, id]) => id === VIEW_TYPE && glob.toLowerCase() === `*${ext}`);
}

/** 目前分頁若是可以切換的文字分頁，回傳它的 URI。 */
function activeCleanTextUri() {
	const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
	return tab && !tab.isDirty && tab.input instanceof vscode.TabInputText ? tab.input.uri : undefined;
}

/** 把因超過大小上限而用文字編輯器開啟的 Markdown 檔，切回內建 Markdown Editor。 */
function watchLargeFiles() {
	// 不再自動切換的 URI：已切換過，或曾用 Markdown Editor 開著（使用者可能手動切回文字編輯器）
	const handled = new Set();
	let pruneTimer;

	const openTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);
	const tabKey = (tab) => tab.input?.uri?.toString();

	const prune = () => {
		const open = new Set(openTabs().map(tabKey));
		for (const key of handled) {
			if (!open.has(key)) {
				handled.delete(key);
			}
		}
	};

	const check = async () => {
		for (const tab of openTabs()) {
			if (tab.input instanceof vscode.TabInputCustom && tab.input.viewType === VIEW_TYPE) {
				handled.add(tabKey(tab));
			}
		}
		// 切換編輯器時舊分頁可能先消失、新分頁才出現，等穩定後再清掉已關閉的 URI
		clearTimeout(pruneTimer);
		pruneTimer = setTimeout(prune, 500);

		const uri = activeCleanTextUri();
		if (!uri || !['file', 'vscode-remote'].includes(uri.scheme) || handled.has(uri.toString())
			|| !getSettings().openLargeFiles || !isDefaultMarkdownEditor(uri)) {
			return;
		}
		const maxSize = builtinMaxFileSize();
		if (typeof maxSize !== 'number') {
			return;
		}
		const key = uri.toString();
		try {
			const { size } = await vscode.workspace.fs.stat(uri);
			// 等待期間使用者可能已切到別的分頁，而下面的指令只作用在目前分頁
			if (size <= maxSize || handled.has(key) || activeCleanTextUri()?.toString() !== key) {
				return;
			}
			handled.add(key);
			// VS Code 內部指令：原地替換分頁（vscode.openWith 會另開一個分頁）
			await vscode.commands.executeCommand('reopenActiveEditorWith', VIEW_TYPE);
		} catch (err) {
			console.warn(`[${SECTION}] could not reopen ${key} in the Markdown Editor:`, err);
		}
	};

	// 啟動時還原的分頁維持原樣
	openTabs().map(tabKey).filter(Boolean).forEach((key) => handled.add(key));

	return vscode.Disposable.from(
		vscode.window.tabGroups.onDidChangeTabs(check),
		vscode.window.tabGroups.onDidChangeTabGroups(check),
		{ dispose: () => clearTimeout(pruneTimer) },
	);
}

async function pick() {
	const s = getSettings();
	const fontCfg = vscode.workspace.getConfiguration('markdown.preview');
	const fontSize = fontCfg.get('fontSize');
	const mark = (cond) => (cond ? '$(check) ' : '$(blank) ');

	const sep = (label) => ({ label, kind: vscode.QuickPickItemKind.Separator });
	const items = [
		sep(t('Content width')),
		...['900', '1000', '1200', '1400', '80%', 'full'].map((w) => ({
			label: mark(s.width === w) + widthLabel(w),
			description: w === '900' ? t('built-in default') : undefined,
			action: { type: 'width', value: w },
		})),
		{ label: mark(!['900', '1000', '1200', '1400', '80%', 'full'].includes(s.width)) + t('Custom width…'), description: ['900', '1000', '1200', '1400', '80%', 'full'].includes(s.width) ? undefined : widthLabel(s.width), action: { type: 'width', value: 'custom' } },
		sep(t('Font size')),
		...[14, 16, 18, 20].map((n) => ({
			label: mark(fontSize === n) + `${n}px`,
			action: { type: 'font', value: n },
		})),
		{ label: '$(blank) ' + t('Custom font size…'), action: { type: 'font', value: 'custom' } },
		sep(t('Color scheme')),
		{ label: mark(s.light) + t('Always light'), action: { type: 'light', value: true } },
		{ label: mark(!s.light) + t('Follow VS Code theme'), action: { type: 'light', value: false } },
		sep(t('Images')),
		{ label: mark(s.imageZoom) + t('Click an image to zoom (lightbox)'), action: { type: 'imageZoom', value: !s.imageZoom } },
		sep(t('Front matter')),
		{ label: mark(s.frontMatterWrap) + t('Wrap long lines in front matter'), action: { type: 'frontMatterWrap', value: !s.frontMatterWrap } },
		sep(t('Large files')),
		{ label: mark(s.openLargeFiles) + t('Open files over the built-in size limit in the Markdown Editor'), action: { type: 'openLargeFiles', value: !s.openLargeFiles } },
	];

	const chosen = await vscode.window.showQuickPick(items, {
		title: t('Markdown Editor appearance'),
		placeHolder: t('Current: width {0}, font {1}px, {2}', widthLabel(s.width), fontSize, s.light ? t('light') : t('follows theme')),
	});
	if (!chosen || !chosen.action) {
		return;
	}
	const { type } = chosen.action;
	let { value } = chosen.action;
	const target = vscode.ConfigurationTarget.Global;

	if (type === 'width') {
		if (value === 'custom') {
			value = await vscode.window.showInputBox({
				title: t('Content width'),
				prompt: t('Enter a width: px (e.g. 1200), a percentage of the tab width (e.g. 80%), or full'),
				value: s.width,
				validateInput: (v) => (WIDTH_RE.test(v.trim()) ? undefined : t('Enter a positive integer (px), 1–100% or full')),
			});
			if (!value) {
				return;
			}
			value = value.trim();
		}
		await vscode.workspace.getConfiguration(SECTION).update('width', value, target);
	} else if (type === 'font') {
		if (value === 'custom') {
			const input = await vscode.window.showInputBox({
				title: t('Font size'),
				prompt: t('Enter a font size (px)'),
				value: String(fontSize),
				validateInput: (v) => (/^[1-9][0-9]*$/.test(v.trim()) ? undefined : t('Enter a positive integer')),
			});
			if (!input) {
				return;
			}
			value = Number(input.trim());
		}
		// 內建 Markdown Editor 會即時讀取這個設定，不必改 CSS
		await fontCfg.update('fontSize', value, target);
	} else if (type === 'light') {
		await vscode.workspace.getConfiguration(SECTION).update('lightTheme', value, target);
	} else if (type === 'imageZoom') {
		await vscode.workspace.getConfiguration(SECTION).update('imageZoom', value, target);
	} else if (type === 'frontMatterWrap') {
		await vscode.workspace.getConfiguration(SECTION).update('frontMatterWrap', value, target);
	} else if (type === 'openLargeFiles') {
		await vscode.workspace.getConfiguration(SECTION).update('openLargeFiles', value, target);
	}
	// width / lightTheme / frontMatterWrap 的 CSS 更新由 onDidChangeConfiguration 處理
}

function activate(context) {
	extensionPath = context.extensionPath;
	// 啟動時確保 editor.css 與設定一致（VS Code 更新後會自動補回）
	safeApply(getSettings(), { quiet: true });

	context.subscriptions.push(
		watchLargeFiles(),
		vscode.commands.registerCommand('markdownEditorTweaks.pick', pick),
		// PDF 固定淺色、內容填滿紙張寬度
		vscode.commands.registerCommand('markdownEditorTweaks.exportPdf', createExportPdfCommand(context,
			() => buildBlock({ light: true, width: 'full', frontMatterWrap: getSettings().frontMatterWrap }))),
		vscode.commands.registerCommand('markdownEditorTweaks.reapply', async () => {
			if (safeApply(getSettings())) {
				await afterPatchChange();
			}
			vscode.window.showInformationMessage(t('Markdown Editor Tweaks: current settings applied.'));
		}),
		vscode.commands.registerCommand('markdownEditorTweaks.restore', async () => {
			if (safeApply({ light: false, width: DEFAULT_WIDTH, imageZoom: false, frontMatterWrap: false })) {
				await afterPatchChange();
			}
			vscode.window.showInformationMessage(t('Markdown Editor Tweaks: built-in styles restored. They are re-applied from your settings the next time VS Code starts; disable this extension to turn them off for good.'));
		}),
		vscode.workspace.onDidChangeConfiguration(async (e) => {
			if (e.affectsConfiguration(SECTION) && safeApply(getSettings())) {
				await afterPatchChange();
			}
		}),
	);
}

function deactivate() {}

module.exports = { activate, deactivate, _test: { buildBlock, buildJsBlock, stripBlock, patchFile, applyAll } };
