// 把 Markdown 印成和內建 Markdown Editor 外觀一致的 PDF。
// 用本機的 Chrome / Edge（headless）載入 VS Code 內建的 editor.js、editor.css，再透過 CDP 列印。
// 這個檔不依賴 vscode 模組，可以直接用 Node 測試；頁面內的處理在 pdfPage.js。
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const TIMEOUT_MS = 120000;
const PX_PER_MM = 96 / 25.4;
const MM_PER_INCH = 25.4;
// 頁首、頁尾畫在邊界裡，邊界太小會和內文重疊
const MIN_HEADER_MARGIN_MM = 10;
// 直向的寬 × 高 (mm)
const PAPERS = {
	A3: [297, 420],
	A4: [210, 297],
	A5: [148, 210],
	B5: [176, 250],
	Letter: [215.9, 279.4],
	Legal: [215.9, 355.6],
};
const MIME = {
	'.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
// /fs/ 只提供這些類型，文件旁的 .js、.html 等一律拿不到
const MEDIA_MIME = {
	'.png': 'image/png', '.apng': 'image/apng', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
	'.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
	'.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg',
	'.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};

/** 找可用的瀏覽器；customPath 有設但不存在時回傳 undefined，不改用別的。 */
function findBrowser(customPath) {
	const isFile = (p) => {
		try {
			return fs.statSync(p).isFile();
		} catch {
			// 不存在或沒有權限都當成找不到
			return false;
		}
	};
	if (customPath) {
		return isFile(customPath) ? customPath : undefined;
	}
	let candidates;
	if (process.platform === 'darwin') {
		const apps = ['Google Chrome', 'Microsoft Edge', 'Chromium'].map((n) => `Applications/${n}.app/Contents/MacOS/${n}`);
		candidates = ['/', os.homedir()].flatMap((root) => apps.map((app) => path.join(root, app)));
	} else if (process.platform === 'win32') {
		const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
		const apps = ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'Chromium\\Application\\chrome.exe'];
		candidates = apps.flatMap((app) => roots.map((root) => path.join(root, app)));
	} else {
		const names = ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable', 'chromium', 'chromium-browser'];
		const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
		candidates = names.flatMap((name) => dirs.map((dir) => path.join(dir, name)));
	}
	return candidates.find(isFile);
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 紙張、邊界與縮放換算；content* 是縮放後頁面內容區的 CSS px。 */
function pageLayout(options) {
	const [short, long] = PAPERS[options.paper];
	const [paperWidth, paperHeight] = options.landscape ? [long, short] : [short, long];
	const scale = options.scale / 100;
	const top = options.headerFileName ? Math.max(options.marginTop, MIN_HEADER_MARGIN_MM) : options.marginTop;
	const bottom = options.footerPageNumber ? Math.max(options.marginBottom, MIN_HEADER_MARGIN_MM) : options.marginBottom;
	return {
		scale, top, bottom,
		contentWidth: Math.floor((paperWidth - options.marginLeft - options.marginRight) * PX_PER_MM / scale),
		contentHeight: Math.floor((paperHeight - top - bottom) * PX_PER_MM / scale),
	};
}

function printCss(options, contentHeight) {
	const parts = [`
html, body, #editor { height: auto !important; width: auto !important; overflow: visible !important; background: none !important; }
/* 超出頁寬的內容要裁掉，否則 Chrome 會把整份文件縮小來遷就它 */
#editor { scrollbar-gutter: auto !important; overflow-x: clip !important; }
.md-editor-content { padding: 0 !important; }
.md-code-block-actions, .md-sr-only { display: none !important; }
/* 最後一個區塊的下邊界剛好超出頁尾時，會多出一張空白頁；內層只處理一路都是最後一個的元素，表格儲存格內的間距也不變 */
.md-document > :last-child,
.md-document > :last-child :last-child:not(.md-document > :last-child :not(:last-child) *, td *, th *) { margin-bottom: 0 !important; }
.md-heading { break-after: avoid; break-inside: avoid; }
/* 內建樣式把表格後面的隱藏標記放在表格右側外面，會讓表格被誤判成太寬 */
.md-table > .md-glue { display: none !important; }
.md-table tr:first-child { break-after: avoid; }
.md-table tr, .md-html-block tr, .md-math-block, .mdt-mermaid, img { break-inside: avoid; }
/* 圖片大小由 pdfPage.js 依可用寬與頁高等比例計算；百分比的 max-width 會壓扁有寫高度的圖，也會讓表格不替圖片保留欄寬 */
img { max-width: none !important; }
video { max-width: 100%; }
video, .mdt-mermaid svg { max-height: ${contentHeight - 20}px !important; }
.mdt-mermaid { margin: 0 0 16px; }
.mdt-mermaid svg { display: block; margin: 0 auto; }
.mdt-breakable { overflow-wrap: anywhere; }
.md-table-wrapper, .mdt-table, .md-html-block, .md-math-block, .md-code-block { overflow: hidden !important; }`];
	if (options.wrapCode) {
		parts.push('.md-code-block, .md-code-block code, .md-html-block pre { white-space: pre-wrap !important; overflow-wrap: anywhere !important; }');
	}
	if (options.h1PageBreak) {
		parts.push('.md-document > * ~ h1.md-heading { break-before: page; }');
	}
	return parts.join('\n');
}

function buildPage({ urls, nonce, title, highlightCss, text, renderedHtml, baseCss, options, typography, contentHeight }) {
	const initialState = encodeURIComponent(JSON.stringify({
		content: text,
		readonly: true,
		documentReadonly: true,
		readonlyMessage: '',
		highlightActiveBlock: false,
		insertActionsEnabled: false,
		renderWhitespace: false,
		richLinksEnabled: false,
		linkPresentationRules: [],
		lineBreak: text.includes('\r\n') ? '\r\n' : '\n',
		zoomPercent: 100,
		taskProgressLabels: { title: 'Task Progress', summary: '{0} of {1} tasks completed', language: 'en' },
		fontFamily: typography.fontFamily || undefined,
		fontSize: options.fontSize,
		lineHeight: typography.lineHeight || undefined,
	}));
	const pageData = JSON.stringify({
		renderedHtml,
		highlight: options.highlight,
		frontMatter: options.frontMatter,
		bookmarkDepth: options.bookmarkDepth,
		mermaidUrl: `${urls.mermaid}markdown-preview.js`,
		rootUrl: urls.root,
	}).replace(/</g, '\\u003c');
	// VS Code 在執行時才注入的字型變數
	const fontCss = `:root {
  --vscode-font-family: -apple-system, BlinkMacSystemFont, "Segoe WPC", "Segoe UI", system-ui, "Ubuntu", "Droid Sans", sans-serif;
  --vscode-font-size: 13px;${typography.editorFontFamily ? `\n  --vscode-editor-font-family: ${typography.editorFontFamily};` : ''}
}`;
	const css = [highlightCss, baseCss, fontCss, printCss(options, contentHeight)].join('\n').replace(/<\//g, '<\\/');
	return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="vscode-markdown-editor-script-nonce" content="${nonce}">
<meta name="vscode-markdown-editor-message-secret" content="${crypto.randomUUID()}">
<meta id="vscode-markdown-editor-initial-state" content="${initialState}">
<title>${escapeHtml(title)}</title>
<base href="${urls.doc}">
<link rel="stylesheet" href="${urls.editor}editor.css">
<style>${css}</style>
</head>
<body class="vscode-light" data-vscode-theme-kind="vscode-light">
<div id="editor"></div>
<script type="application/json" id="mdt-data">${pageData}</script>
<script nonce="${nonce}" src="${urls.root}page.js"></script>
<script nonce="${nonce}" type="module" src="${urls.editor}editor.js"></script>
</body>
</html>`;
}

/** 只聽 127.0.0.1 的暫時 server；網址帶隨機 token，page() 產生主頁面。 */
async function startServer({ appRoot, docPath, page }) {
	const nonce = crypto.randomBytes(16).toString('hex');
	const dirs = {
		editor: path.join(appRoot, 'extensions', 'markdown-language-features', 'markdown-editor-out'),
		mermaid: path.join(appRoot, 'extensions', 'mermaid-markdown-features', 'webview-out'),
	};
	let urls;
	let csp;

	const resolve = (pathname) => {
		if (pathname === '') {
			return { body: page({ urls, nonce }), type: 'text/html; charset=utf-8' };
		}
		if (pathname === 'page.js') {
			return { file: path.join(__dirname, 'pdfPage.js'), type: MIME['.js'] };
		}
		const slash = pathname.indexOf('/');
		const kind = pathname.slice(0, slash);
		const name = decodeURIComponent(pathname.slice(slash + 1));
		const ext = path.extname(name).toLowerCase();
		if (kind === 'fs') {
			// 頁面改寫的 /fs/Users/… 解碼後少了開頭的 /，補成絕對路徑（Windows 的 C:/… 不變）
			return { file: path.resolve('/', name), type: MEDIA_MIME[ext] };
		}
		// 兩個內建資料夾都沒有子目錄，只取檔名就不會跑到外面
		return Object.hasOwn(dirs, kind) ? { file: path.join(dirs[kind], path.basename(name)), type: MIME[ext] } : {};
	};

	const server = http.createServer((req, res) => {
		const notFound = () => res.writeHead(404).end();
		const prefix = new URL(urls.root).pathname;
		try {
			const { pathname } = new URL(req.url, urls.root);
			const { body, file, type } = req.method === 'GET' && pathname.startsWith(prefix) ? resolve(pathname.slice(prefix.length)) : {};
			if (!type) {
				notFound();
				return;
			}
			const headers = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': csp };
			if (body !== undefined) {
				res.writeHead(200, headers).end(body);
				return;
			}
			const stream = fs.createReadStream(file);
			stream.once('open', () => stream.pipe(res.writeHead(200, headers)));
			stream.once('error', () => (res.headersSent ? res.destroy() : notFound()));
			res.once('close', () => stream.destroy());
		} catch {
			notFound();
		}
	});
	await new Promise((resolveListen, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', resolveListen);
	});

	const root = `http://127.0.0.1:${server.address().port}/${crypto.randomBytes(16).toString('hex')}/`;
	// /fs/ 後面接完整的絕對路徑（POSIX 是 /fs//Users/…，Windows 是 /fs/C:/…）
	const doc = `${root}fs/${docPath.split(path.sep).map(encodeURIComponent).join('/')}`;
	urls = { root, editor: `${root}editor/`, mermaid: `${root}mermaid/`, fs: `${root}fs/`, doc };
	csp = [
		"default-src 'none'",
		`script-src 'nonce-${nonce}' ${urls.editor} ${urls.mermaid}`,
		`style-src 'unsafe-inline' ${urls.editor}`,
		`font-src ${urls.editor} data:`,
		`img-src ${urls.fs} https: data:`,
		`media-src ${urls.fs} https: data:`,
	].join('; ');
	return {
		url: root,
		close: () => new Promise((done) => {
			server.close(done);
			server.closeAllConnections();
		}),
	};
}

/** 啟動 headless 瀏覽器並用 --remote-debugging-pipe 收發 CDP（fd 3 寫入、fd 4 讀出，訊息以 \0 分隔）。 */
function launchBrowser(browserPath, userDataDir) {
	const windows = process.platform === 'win32';
	const child = spawn(browserPath, [
		'--headless', '--remote-debugging-pipe', `--user-data-dir=${userDataDir}`,
		'--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
		'--disable-background-networking', '--disable-component-update', '--disable-breakpad',
		'--use-mock-keychain', '--password-store=basic', '--mute-audio', 'about:blank',
	], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], detached: !windows });
	const [, , , input, output] = child.stdio;

	let fail;
	const failed = new Promise((_, reject) => { fail = reject; });
	failed.catch(() => {});
	let running = true;
	const exited = new Promise((resolve) => {
		const onEnd = (err) => {
			running = false;
			fail(err);
			resolve();
		};
		child.once('error', onEnd);
		child.once('exit', (code, sig) => onEnd(new Error(`The browser exited unexpectedly (${sig || code})`)));
	});
	input.on('error', fail);
	output.on('error', fail);

	let nextId = 0;
	const pending = new Map();
	const bindings = new Map();
	let chunks = [];
	const onMessage = (msg) => {
		if (msg.method === 'Runtime.bindingCalled') {
			bindings.get(msg.params.name)?.(msg.params.payload);
			return;
		}
		const request = pending.get(msg.id);
		if (request) {
			pending.delete(msg.id);
			msg.error ? request.reject(new Error(msg.error.message)) : request.resolve(msg.result);
		}
	};
	output.on('data', (data) => {
		let start = 0;
		for (let end; (end = data.indexOf(0, start)) >= 0; start = end + 1) {
			chunks.push(data.subarray(start, end));
			onMessage(JSON.parse(Buffer.concat(chunks).toString('utf8')));
			chunks = [];
		}
		chunks.push(data.subarray(start));
	});

	const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
		const id = ++nextId;
		pending.set(id, { resolve, reject });
		input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
	});

	const close = async () => {
		if (running) {
			send('Browser.close').catch(() => {});
			const timer = setTimeout(() => {
				windows ? spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => {}) : child.kill('SIGKILL');
			}, 3000);
			await exited;
			clearTimeout(timer);
		}
		if (!windows && child.pid) {
			// 主程序結束後，同群組的 helper 可能還沒收掉
			try {
				process.kill(-child.pid, 'SIGKILL');
			} catch {}
		}
	};

	return { send, failed, close, onBinding: (name, fn) => bindings.set(name, fn) };
}

async function printPage(browser, url, options, layout, docPath) {
	const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
	const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
	const send = (method, params) => browser.send(method, params, sessionId);

	const pageDone = new Promise((resolve, reject) => {
		browser.onBinding('mdtPdfDone', (error) => (error ? reject(new Error(error)) : resolve()));
	});
	pageDone.catch(() => {});
	await send('Runtime.enable');
	await send('Runtime.addBinding', { name: 'mdtPdfDone' });
	// 畫面寬度先設成和紙張內容區一樣，頁面內量到的寬度才會和列印時相同
	await send('Emulation.setDeviceMetricsOverride', {
		width: layout.contentWidth, height: layout.contentHeight, deviceScaleFactor: 1, mobile: false,
	});
	const { errorText } = await send('Page.navigate', { url });
	if (errorText) {
		throw new Error(errorText);
	}
	await pageDone;

	const [paperWidth, paperHeight] = PAPERS[options.paper];
	const band = (content) => `<div style="width: 100%; text-align: center; font: 9px sans-serif; color: #57606a;">${content}</div>`;
	const { data } = await send('Page.printToPDF', {
		paperWidth: paperWidth / MM_PER_INCH,
		paperHeight: paperHeight / MM_PER_INCH,
		landscape: options.landscape,
		scale: layout.scale,
		marginTop: layout.top / MM_PER_INCH,
		marginBottom: layout.bottom / MM_PER_INCH,
		marginLeft: options.marginLeft / MM_PER_INCH,
		marginRight: options.marginRight / MM_PER_INCH,
		printBackground: options.background,
		displayHeaderFooter: options.headerFileName || options.footerPageNumber,
		// 沒開的那一個要給空內容，否則 Chrome 會印預設的日期、標題與網址
		headerTemplate: options.headerFileName ? band(escapeHtml(path.basename(docPath))) : '<span></span>',
		footerTemplate: options.footerPageNumber ? band('<span class="pageNumber"></span> / <span class="totalPages"></span>') : '<span></span>',
		generateDocumentOutline: options.bookmarks,
		generateTaggedPDF: options.bookmarks,
	});
	return Buffer.from(data, 'base64');
}

/**
 * 產生 PDF 並回傳 Buffer。signal 中止時丟出它的 reason（預設是 AbortError），
 * 超過 timeoutMs 則丟出 TimeoutError；不論結果如何，都會清掉瀏覽器、server 與暫存資料夾。
 */
async function exportPdf({ appRoot, browserPath, docPath, text, renderedHtml, baseCss, options, typography, signal, timeoutMs = TIMEOUT_MS }) {
	const stop = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
	stop.throwIfAborted();
	const stopped = new Promise((_, reject) => stop.addEventListener('abort', () => reject(stop.reason), { once: true }));
	stopped.catch(() => {});

	const layout = pageLayout(options);
	const highlightCss = fs.readFileSync(path.join(appRoot, 'extensions', 'markdown-language-features', 'media', 'highlight.css'), 'utf8');
	let server;
	let userDataDir;
	let browser;
	try {
		server = await startServer({
			appRoot, docPath,
			page: ({ urls, nonce }) => buildPage({
				urls, nonce, title: path.basename(docPath), highlightCss, text, renderedHtml, baseCss, options, typography, contentHeight: layout.contentHeight,
			}),
		});
		userDataDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'markdown-editor-tweaks-pdf-'));
		browser = launchBrowser(browserPath, userDataDir);
		return await Promise.race([printPage(browser, server.url, options, layout, docPath), browser.failed, stopped]);
	} finally {
		await browser?.close();
		await server?.close();
		if (userDataDir) {
			// 刪不掉暫存資料夾（例如被防毒軟體鎖住）不該讓已完成的匯出失敗
			await fs.promises.rm(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
				.catch((err) => console.warn(`[markdownEditorTweaks] could not remove ${userDataDir}:`, err));
		}
	}
}

module.exports = { findBrowser, exportPdf };
