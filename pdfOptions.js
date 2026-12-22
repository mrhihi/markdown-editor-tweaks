// 匯出 PDF 的設定畫面與匯出流程：調整參數 → 驗證並記住 → 選存檔位置 → 交給 pdfExport.js → 寫檔。
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pdfExport = require('./pdfExport');

const SECTION = 'markdownEditorTweaks';
const MARKDOWN_EDITOR = 'vscode.markdown.editor';
const STATE_KEY = 'pdfExportOptions';
const t = vscode.l10n.t;

const range = (label, min, max, value) => ({ label, min, max, value, error: t('Enter a whole number from {0} to {1}', min, max) });
const toggle = (label, value) => ({ label, value });

// 直向的寬 × 高 (mm) 與頁首頁尾需要的最小邊界，要和 pdfExport.js 的 PAPERS、MIN_HEADER_MARGIN_MM 一致
const PAPERS = {
	A4: [210, 297],
	A3: [297, 420],
	A5: [148, 210],
	B5: [176, 250],
	Letter: [215.9, 279.4],
	Legal: [215.9, 355.6],
};
const MIN_HEADER_MARGIN_MM = 10;
// value 是第一次使用時的預設；有 choices 的是下拉選單，有 min / max 的是整數，其餘是開關
const FIELDS = {
	paper: { label: t('Paper size'), value: 'A4', choices: Object.entries(PAPERS).map(([name, [w, h]]) => [name, `${name} (${w} × ${h} mm)`]) },
	landscape: { label: t('Orientation'), value: false, choices: [[false, t('Portrait')], [true, t('Landscape')]] },
	marginTop: range(t('Top'), 0, 50, 15),
	marginBottom: range(t('Bottom'), 0, 50, 15),
	marginLeft: range(t('Left'), 0, 50, 15),
	marginRight: range(t('Right'), 0, 50, 15),
	fontSize: range(t('Font size (px)'), 8, 32, 14),
	scale: range(t('Scale (%)'), 50, 200, 100),
	background: toggle(t('Print background colors'), true),
	highlight: toggle(t('Syntax highlighting in code blocks'), true),
	wrapCode: toggle(t('Wrap long lines in code blocks'), true),
	frontMatter: toggle(t('Include front matter'), true),
	h1PageBreak: toggle(t('Start each H1 on a new page'), false),
	headerFileName: toggle(t('File name in the header'), false),
	footerPageNumber: toggle(t('Page numbers in the footer'), true),
	bookmarks: toggle(t('Create PDF bookmarks (sidebar navigation)'), true),
	bookmarkDepth: { label: t('Heading levels in the bookmarks'), value: 3, choices: [1, 2, 3, 4, 5, 6].map((n) => [n, n === 1 ? 'H1' : `H1–H${n}`]) },
};
const RULES = {
	fields: FIELDS,
	invalid: t('Invalid value'),
};

/** 回傳 { 欄位: 錯誤訊息 }。設定畫面也用同一份（以 toString 嵌入），所以只能使用參數。 */
function findErrors(options, { fields, invalid }) {
	const errors = {};
	for (const [key, { choices, min, max, error }] of Object.entries(fields)) {
		const value = options[key];
		const valid = choices ? choices.some(([choice]) => choice === value)
			: max ? Number.isInteger(value) && value >= min && value <= max
				: typeof value === 'boolean';
		if (!valid) {
			errors[key] = error || invalid;
		}
	}
	return errors;
}

function defaultOptions(uri) {
	const options = Object.fromEntries(Object.entries(FIELDS).map(([key, field]) => [key, field.value]));
	const fontSize = vscode.workspace.getConfiguration('markdown.preview', uri).get('fontSize');
	if (Number.isFinite(fontSize)) {
		const { min, max } = FIELDS.fontSize;
		options.fontSize = Math.min(max, Math.max(min, Math.round(fontSize)));
	}
	return options;
}

/** 上次匯出的設定；缺少或不合法的欄位逐欄改用預設值。 */
function restoreOptions(stored, defaults) {
	const options = Object.fromEntries(Object.keys(FIELDS).map((key) => [key, stored?.[key]]));
	for (const key of Object.keys(findErrors(options, RULES))) {
		options[key] = defaults[key];
	}
	return options;
}

/** 字型設定的檢查方式和內建 Markdown Editor 相同，型別不對時 Editor 會畫不出內容。 */
function readTypography(uri) {
	const preview = vscode.workspace.getConfiguration('markdown.preview', uri);
	const fontFamily = preview.get('fontFamily');
	const lineHeight = preview.get('lineHeight');
	return {
		fontFamily: typeof fontFamily === 'string' && fontFamily.trim() ? fontFamily : undefined,
		lineHeight: Number.isFinite(lineHeight) ? Math.max(0.6, lineHeight) : undefined,
		editorFontFamily: vscode.workspace.getConfiguration('editor', uri).get('fontFamily'),
	};
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function fieldHtml(key) {
	const { label, choices, min, max } = FIELDS[key];
	if (!choices && !max) {
		return `<label class="toggle"><input type="checkbox" id="${key}"> ${escapeHtml(label)}</label>`;
	}
	const control = choices
		// 值用 JSON 表示，讀回來才能保留布林與數字型別
		? `<select id="${key}">${choices.map(([value, text]) => `<option value="${escapeHtml(JSON.stringify(value))}">${escapeHtml(text)}</option>`).join('')}</select>`
		: `<input type="number" id="${key}" min="${min}" max="${max}" step="1" aria-describedby="${key}-error"><div class="error" id="${key}-error"></div>`;
	return `<div class="field"><label for="${key}">${escapeHtml(label)}</label>${control}</div>`;
}

function buildHtml(data) {
	const nonce = crypto.randomBytes(16).toString('hex');
	const group = (legend, className, keys, hint) => `<fieldset><legend>${escapeHtml(legend)}</legend>
<div class="${className}">${keys.map(fieldHtml).join('\n')}</div>${hint ? `\n<p class="hint">${escapeHtml(hint)}</p>` : ''}</fieldset>`;
	return `<!DOCTYPE html>
<html lang="${escapeHtml(vscode.env.language)}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${nonce}">
body { margin: 0; padding: 20px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
main { max-width: 640px; }
h1 { margin: 0; font-size: 1.5em; font-weight: 600; overflow-wrap: anywhere; }
.hint { margin: 8px 0 0; color: var(--vscode-descriptionForeground); overflow-wrap: anywhere; }
fieldset { min-width: 0; margin: 20px 0 0; padding: 0; border: 0; }
legend { padding: 0 0 8px; font-weight: 600; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 12px; }
.margins { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 12px; }
.toggles { display: grid; gap: 8px; }
.field > label { display: block; margin-bottom: 4px; }
.toggle { display: flex; align-items: flex-start; gap: 6px; }
.toggle input { flex: none; margin: 2px 0 0; accent-color: var(--vscode-button-background); }
select, input[type=number] { box-sizing: border-box; width: 100%; padding: 4px 6px; font: inherit; border-radius: 2px; }
select { color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, transparent); }
input[type=number] { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
input[aria-invalid=true] { border-color: var(--vscode-inputValidation-errorBorder); }
:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
select:disabled, input:disabled, button:disabled { opacity: 0.5; }
.error { color: var(--vscode-errorForeground); overflow-wrap: anywhere; }
#options { margin-top: 0; }
#status { margin-top: 20px; }
#status > * { margin: 0 0 8px; }
.buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
button { padding: 6px 14px; font: inherit; border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; cursor: pointer; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
button:hover:enabled { background: var(--vscode-button-secondaryHoverBackground); }
button[type=submit] { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
button[type=submit]:hover:enabled { background: var(--vscode-button-hoverBackground); }
button:disabled { cursor: default; }
progress { width: 100%; height: 4px; accent-color: var(--vscode-progressBar-background); }
[hidden] { display: none; }
</style>
</head>
<body>
<main>
<h1 id="fileName"></h1>
<p class="hint" id="filePath"></p>
<form id="form" novalidate>
<fieldset id="options">
${group(t('Page'), 'grid', ['paper', 'landscape', 'fontSize', 'scale'])}
${group(t('Margins (mm)'), 'margins', ['marginTop', 'marginBottom', 'marginLeft', 'marginRight'], t('With the header on, the top margin is at least {0} mm; with page numbers on, so is the bottom margin.', MIN_HEADER_MARGIN_MM))}
${group(t('Content'), 'toggles', ['background', 'highlight', 'wrapCode', 'frontMatter', 'h1PageBreak'])}
${group(t('Header and footer'), 'toggles', ['headerFileName', 'footerPageNumber'])}
${group(t('Navigation'), 'toggles', ['bookmarks', 'bookmarkDepth'])}
</fieldset>
<div id="status">
<div id="notice" role="status"></div>
<progress id="progress" aria-label="${escapeHtml(t('Exporting PDF…'))}" hidden></progress>
<div id="error" class="error" role="alert"></div>
<button type="button" id="openSettings" hidden>${escapeHtml(t('Open Settings'))}</button>
</div>
<div class="buttons">
<button type="submit" id="export">${escapeHtml(t('Export PDF'))}</button>
<button type="button" id="reset">${escapeHtml(t('Restore Defaults'))}</button>
<button type="button" id="cancel"></button>
</div>
</form>
</main>
<script nonce="${nonce}">(${webviewMain})(${JSON.stringify(data).replace(/</g, '\\u003c')}, ${findErrors});</script>
</body>
</html>`;
}

/** 在設定畫面的 webview 內執行（以 toString 嵌入），不能使用這個檔的其他變數。 */
function webviewMain({ options: initialOptions, defaults, rules, strings }, findErrors) {
	const api = acquireVsCodeApi();
	const $ = (id) => document.getElementById(id);
	const keys = Object.keys(rules.fields);

	const read = (el) => (el.type === 'checkbox' ? el.checked : el.type === 'number' ? el.valueAsNumber : JSON.parse(el.value));
	const readForm = () => Object.fromEntries(keys.map((key) => [key, read($(key))]));

	function onFormChange() {
		$('bookmarkDepth').disabled = !$('bookmarks').checked;
		// 分頁隱藏後 webview 會重新載入，靠這份狀態還原還沒匯出的調整
		api.setState(readForm());
	}

	function writeForm(options) {
		for (const key of keys) {
			const el = $(key);
			if (el.type === 'checkbox') {
				el.checked = options[key];
			} else {
				el.value = el.type === 'number' ? options[key] : JSON.stringify(options[key]);
			}
		}
		onFormChange();
	}

	function showErrors(errors) {
		for (const key of keys.filter((k) => rules.fields[k].max)) {
			$(`${key}-error`).textContent = errors[key] || '';
			$(key).setAttribute('aria-invalid', String(key in errors));
		}
	}

	$('form').addEventListener('input', () => {
		onFormChange();
		showErrors(findErrors(readForm(), rules));
	});
	$('form').addEventListener('submit', (e) => {
		e.preventDefault();
		const options = readForm();
		const errors = findErrors(options, rules);
		showErrors(errors);
		const [firstInvalid] = Object.keys(errors);
		if (firstInvalid) {
			$(firstInvalid).focus();
			return;
		}
		api.postMessage({ type: 'export', options });
	});
	$('reset').addEventListener('click', () => {
		writeForm(defaults);
		showErrors({});
	});
	$('cancel').addEventListener('click', () => api.postMessage({ type: 'cancel' }));
	$('openSettings').addEventListener('click', () => api.postMessage({ type: 'openSettings' }));

	addEventListener('message', ({ data: status }) => {
		const busyChanged = $('options').disabled !== !!status.busy;
		$('fileName').textContent = status.fileName;
		$('filePath').textContent = status.filePath;
		$('options').disabled = $('export').disabled = $('reset').disabled = !!status.busy;
		$('progress').hidden = !status.busy;
		$('notice').textContent = status.busy ? strings.exporting : status.notice || '';
		$('error').textContent = status.error || '';
		$('openSettings').hidden = !status.openSettings;
		$('cancel').textContent = status.busy ? strings.cancelExport : strings.cancel;
		if (busyChanged && document.hasFocus()) {
			// 原本有焦點的欄位或按鈕被停用後，鍵盤操作要能接著下一步
			$(status.busy ? 'cancel' : 'export').focus();
		}
	});

	writeForm(api.getState() || initialOptions);
	api.postMessage({ type: 'ready' });
}

/** Markdown 檔，或目前正用內建 Markdown Editor 開著的檔案（副檔名不限）。 */
async function isExportable(uri, activeInput) {
	if (activeInput?.viewType === MARKDOWN_EDITOR && activeInput.uri.toString() === uri.toString()) {
		return true;
	}
	try {
		return (await vscode.workspace.openTextDocument(uri)).languageId === 'markdown';
	} catch {
		// 圖片等二進位檔，或檔案已不存在
		return false;
	}
}

/** 建立匯出指令的處理函式；getBaseCss 回傳和 Markdown Editor 相同的樣式覆寫。 */
function createExportPdfCommand(context, getBaseCss) {
	let panel;
	let fileUri;
	let status = {};
	// 有值代表正在匯出（從按下匯出到寫完檔案）
	let controller;

	const fileName = () => path.basename(fileUri.fsPath);
	const setStatus = (next) => {
		status = next;
		panel?.webview.postMessage({ ...status, fileName: fileName(), filePath: fileUri.fsPath });
	};

	function openPanel() {
		const defaults = defaultOptions(fileUri);
		panel = vscode.window.createWebviewPanel('markdownEditorTweaks.pdfOptions', '', vscode.ViewColumn.Beside, { enableScripts: true, localResourceRoots: [] });
		panel.webview.onDidReceiveMessage(onMessage);
		panel.onDidDispose(() => {
			panel = undefined;
			controller?.abort();
		});
		panel.webview.html = buildHtml({
			options: restoreOptions(context.globalState.get(STATE_KEY), defaults),
			defaults,
			rules: RULES,
			strings: { exporting: t('Exporting PDF…'), cancel: t('Cancel'), cancelExport: t('Cancel Export') },
		});
	}

	function onMessage({ type, options }) {
		if (type === 'ready') {
			setStatus(status);
		} else if (type === 'export') {
			startExport(options);
		} else if (type === 'openSettings') {
			vscode.commands.executeCommand('workbench.action.openSettings', `${SECTION}.pdfBrowserPath`);
		} else if (type === 'cancel') {
			controller ? controller.abort() : panel.dispose();
		}
	}

	async function startExport(options) {
		if (controller) {
			return;
		}
		const errors = Object.entries(findErrors(options, RULES));
		if (errors.length) {
			setStatus({ error: errors.map(([key, error]) => `${FIELDS[key].label}: ${error}`).join('\n') });
			return;
		}
		controller = new AbortController();
		const { signal } = controller;
		setStatus({ busy: true });
		let target;
		let result = {};
		try {
			await context.globalState.update(STATE_KEY, options);
			const customPath = String(vscode.workspace.getConfiguration(SECTION).get('pdfBrowserPath') || '').trim();
			const browserPath = pdfExport.findBrowser(customPath);
			if (!browserPath) {
				result = {
					openSettings: true,
					error: customPath
						? t('The browser set in markdownEditorTweaks.pdfBrowserPath was not found: {0}', customPath)
						: t('Exporting needs Chrome, Edge or Chromium, but none was found. Install one, or set its path in markdownEditorTweaks.pdfBrowserPath.'),
				};
				return;
			}
			target = await exportDocument(options, browserPath, signal);
		} catch (err) {
			if (signal.aborted) {
				result = { notice: t('Export cancelled.') };
			} else if (err.name === 'TimeoutError') {
				result = { error: t('The export took too long and was stopped.') };
			} else {
				result = { error: t('Could not export the PDF: {0}', err.message) };
			}
		} finally {
			controller = undefined;
			setStatus(result);
		}
		if (target) {
			panel?.dispose();
			const open = t('Open');
			if (await vscode.window.showInformationMessage(t('PDF exported: {0}', target.fsPath), open) === open) {
				// 傳 Uri 時 VS Code 會把檔名裡的 # 和 ? 重複編碼而找不到檔案，所以傳編碼好的字串
				vscode.env.openExternal(target.toString());
			}
		}
	}

	/** 回傳寫好的 PDF 位置；在存檔視窗取消時回傳 undefined。 */
	async function exportDocument(options, browserPath, signal) {
		// 文件還開著時拿到的是編輯中的內容，包含未存檔的修改
		const document = await vscode.workspace.openTextDocument(fileUri);
		const text = document.getText();
		const renderedHtml = await vscode.commands.executeCommand('markdown.api.render', document);
		signal.throwIfAborted();
		const { dir, name } = path.parse(fileUri.fsPath);
		const target = await vscode.window.showSaveDialog({
			title: t('Export PDF'),
			saveLabel: t('Export PDF'),
			defaultUri: vscode.Uri.file(path.join(dir, `${name}.pdf`)),
			filters: { PDF: ['pdf'] },
		});
		signal.throwIfAborted();
		if (!target) {
			return undefined;
		}
		const pdf = await pdfExport.exportPdf({
			appRoot: vscode.env.appRoot,
			browserPath,
			docPath: fileUri.fsPath,
			text,
			renderedHtml,
			baseCss: getBaseCss(),
			options,
			typography: readTypography(fileUri),
			signal,
		});
		signal.throwIfAborted();
		await fs.promises.writeFile(target.fsPath, pdf);
		return target;
	}

	return async (arg) => {
		// 從編輯器標題列執行時會帶入檔案；從命令選擇區執行時取目前分頁
		const activeInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
		const uri = arg instanceof vscode.Uri ? arg : activeInput?.uri;
		if (!uri) {
			panel ? panel.reveal() : vscode.window.showInformationMessage(t('Open the Markdown file you want to export first.'));
			return;
		}
		// 遠端視窗裡的檔案在 extension host 看起來也是 file，要另外排除
		if (uri.scheme !== 'file' || vscode.env.remoteName) {
			vscode.window.showWarningMessage(t('Only files saved on this computer can be exported to PDF.'));
			return;
		}
		if (!await isExportable(uri, activeInput)) {
			vscode.window.showWarningMessage(t('This file cannot be exported to PDF. Use a Markdown file, or open this file in the Markdown Editor first.'));
			return;
		}
		if (controller && uri.toString() !== fileUri.toString()) {
			panel?.reveal();
			vscode.window.showInformationMessage(t('{0} is still being exported. Wait for it to finish or cancel it first.', fileName()));
			return;
		}
		if (!controller) {
			fileUri = uri;
			status = {};
		}
		panel ? panel.reveal() : openPanel();
		panel.title = t('Export PDF: {0}', fileName());
		setStatus(status);
	};
}

module.exports = { createExportPdfCommand };
