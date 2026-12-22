// 由 pdfExport.js 開的 headless 頁面載入：先提供假的 acquireVsCodeApi 讓內建 editor.js 畫出內容，
// 再補上色、mermaid、書籤層級與頁內連結，最後呼叫 mdtPdfDone（由 CDP 注入）通知可以列印。
(() => {
	const RESOURCE_TIMEOUT_MS = 15000;
	const MERMAID_TIMEOUT_MS = 30000;
	const MIN_TABLE_IMAGE_WIDTH = 120;
	// 畫面高度由 pdfExport.js 設成紙張內容區的高度；留一點給圖片所在行的行距與儲存格邊界
	const PAGE_HEIGHT = innerHeight - 20;
	const data = JSON.parse(document.getElementById('mdt-data').textContent);
	const renderedDoc = new DOMParser().parseFromString(data.renderedHtml, 'text/html');

	window.acquireVsCodeApi = () => ({ postMessage() {}, getState() {}, setState() {} });

	let scriptError;
	window.addEventListener('error', (e) => { scriptError ??= e.message; });

	const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))]);
	const normalize = (s) => s.replace(/\r\n?/g, '\n').trim();

	/**
	 * Editor 會把清單縮排或引用的「> 」留在程式碼每一行前面，markdown.api.render 則不會。
	 * 結尾 fence 前面那段就是這個前綴，回傳它和去掉前綴後的內容。
	 */
	function readCode(code) {
		const copy = code.cloneNode(true);
		copy.querySelectorAll('.md-marker').forEach((el) => el.remove());
		const lines = copy.textContent.split('\n');
		const prefix = /^[\s>]*$/.test(lines.at(-1)) ? lines.at(-1) : '';
		const strip = (line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line === prefix.trimEnd() ? '' : line);
		return { prefix, text: normalize(lines.map(strip).join('\n')) };
	}

	/** 展開所有收合的 <details>。Editor 收合時不會畫出內容，所以要在複製 DOM 之前透過它自己的展開鈕處理；內層在外層展開後才出現。 */
	function expandDetails() {
		for (let depth = 0; depth < 100; depth++) {
			const toggles = document.querySelectorAll('.md-details-collapsed > .md-details-header > .md-details-toggle');
			if (!toggles.length) {
				break;
			}
			toggles.forEach((toggle) => toggle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })));
		}
		// 寫在同一段 HTML 裡的 <details> 是瀏覽器原生元素
		document.querySelectorAll('details').forEach((el) => { el.open = true; });
	}

	/**
	 * Editor 的標題沒有 id，所以從 markdown.api.render 結果的標題 id 依序對應過來，回傳 id → Editor 標題。
	 * 兩邊對公式、引號與 emoji 的處理不同，只比對文字與數字。
	 */
	function pairHeadings() {
		const collect = (root) => [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((el) => {
			const copy = el.cloneNode(true);
			copy.querySelectorAll('.md-marker, .md-glue, .katex').forEach((hidden) => hidden.remove());
			return { el, key: el.tagName + copy.textContent.replace(/[^\p{L}\p{N}]/gu, '') };
		});
		const rendered = collect(renderedDoc);
		const targets = new Map();
		let next = 0;
		for (const { el, key } of collect(document)) {
			const index = rendered.findIndex((r, i) => i >= next && r.key === key);
			if (index >= 0) {
				const { id } = rendered[index].el;
				if (id && !targets.has(id)) {
					targets.set(id, el);
				}
				next = index + 1;
			}
		}
		return targets;
	}

	/** 把 markdown.api.render 結果裡的程式碼與 mermaid 區塊，依序配對到 Editor 畫出的程式碼區塊。 */
	function pairBlocks() {
		const rendered = [...renderedDoc.querySelectorAll('pre > code, .mermaid')]
			.map((el) => ({ el, text: normalize(el.textContent) }));
		const pairs = [];
		let next = 0;
		for (const block of document.querySelectorAll('.md-code-block-container')) {
			const code = block.querySelector('.md-code-block code');
			const { prefix, text } = code ? readCode(code) : {};
			const index = text ? rendered.findIndex((r, i) => i >= next && r.text === text) : -1;
			// 找不到時不移動位置，後面的區塊才不會跟著錯位
			if (index >= 0) {
				pairs.push({ block, code, prefix, source: rendered[index].el });
				next = index + 1;
			}
		}
		return pairs;
	}

	async function drawMermaid(pairs) {
		if (!pairs.length) {
			return;
		}
		const config = document.createElement('span');
		config.id = 'markdown-mermaid';
		// 沿用使用者的 mermaid 設定（主題等），只關掉紙上用不到的操作元件
		const userConfig = JSON.parse(renderedDoc.getElementById('markdown-mermaid')?.dataset.config || '{}');
		config.dataset.config = JSON.stringify({ ...userConfig, showControls: 'never', resizable: false });
		document.body.append(config);
		const diagrams = pairs.map(({ block, source }) => {
			const holder = document.createElement('div');
			holder.className = 'mdt-mermaid';
			const target = document.createElement('div');
			target.className = 'mermaid';
			target.textContent = source.textContent;
			holder.append(target);
			block.replaceWith(holder);
			return { block, holder, target };
		});
		const settled = ({ target }) => target.querySelector('svg, .mermaid-error');
		const allSettled = new Promise((resolve) => {
			const check = () => diagrams.every(settled) && resolve();
			new MutationObserver(check).observe(document.body, { childList: true, subtree: true });
		});
		const loadFailed = new Promise((resolve) => {
			import(data.mermaidUrl).catch(resolve);
		});
		await within(Promise.race([allSettled, loadFailed]), MERMAID_TIMEOUT_MS);
		for (const { block, holder, target } of diagrams) {
			const svg = target.querySelector('svg');
			if (svg && !target.querySelector('.mermaid-error')) {
				// 只留下圖，拿掉互動用的外層（它的高度與位移是依畫面算的）
				holder.replaceChildren(svg);
			} else {
				holder.replaceWith(block);
			}
		}
	}

	/** Editor 裡 / 開頭的圖片與影音是本機絕對路徑，在這裡要改走 /fs/ 才讀得到。 */
	function rewriteAbsolutePaths(root) {
		for (const el of root.querySelectorAll('[src], [srcset]')) {
			if (/^\/(?!\/)/.test(el.getAttribute('src'))) {
				el.setAttribute('src', `${data.rootUrl}fs${el.getAttribute('src')}`);
			}
			if (el.hasAttribute('srcset')) {
				el.setAttribute('srcset', el.getAttribute('srcset').replace(/(^|,)(\s*)\/(?!\/)/g, `$1$2${data.rootUrl}fs/`));
			}
		}
	}

	/** 圖片等比例縮到 limitOf(img) 回傳的 [最大寬, 最大高] 以內；放得下就維持原樣。先量完再改，避免反覆重新排版。 */
	function fitImages(images, limitOf) {
		const ratios = images.map((img) => {
			const { width, height } = img.getBoundingClientRect();
			const [maxWidth, maxHeight] = limitOf(img);
			return { width, height, ratio: Math.min(1, maxWidth / width, maxHeight / height) };
		});
		images.forEach((img, i) => {
			const { width, height, ratio } = ratios[i];
			if (ratio < 1) {
				img.style.width = `${width * ratio}px`;
				img.style.height = `${height * ratio}px`;
			}
		});
	}

	/** el 所在區塊的內容寬；行內的外層（連結、粗體等）略過。 */
	function availableWidth(el) {
		let box = el.parentElement;
		while (getComputedStyle(box).display.startsWith('inline')) {
			box = box.parentElement;
		}
		return box.clientWidth - horizontalPadding(box);
	}

	const horizontalPadding = (el) => {
		const { paddingLeft, paddingRight } = getComputedStyle(el);
		return parseFloat(paddingLeft) + parseFloat(paddingRight);
	};

	/** 表格裡每張圖可用的寬度：沒有圖的欄先拿走文字需要的寬度（最多三分之一），剩下的由有圖的欄平分。 */
	function tableImageWidth(box, images) {
		const table = box.querySelector('table');
		const cells = [...new Set(images.map((img) => img.closest('td, th')))].filter(Boolean);
		images.forEach((img) => { img.style.display = 'none'; });
		table.style.width = 'max-content';
		// 用畫面位置認欄，合併儲存格也適用；同一欄的標題、圖說在圖的上下方，不會和圖搶寬度
		let textWidth = table.offsetWidth;
		let end = -Infinity;
		const rects = cells.map((cell) => cell.getBoundingClientRect()).sort((a, b) => a.left - b.left);
		for (const { left, right } of rects) {
			textWidth -= Math.max(0, right - Math.max(left, end));
			end = Math.max(end, right);
		}
		table.style.width = '';
		images.forEach((img) => { img.style.display = ''; });
		const columns = new Set(rects.map((rect) => Math.round(rect.left))).size || 1;
		const width = availableWidth(box);
		const padding = Math.max(0, ...cells.map(horizontalPadding));
		return Math.max(MIN_TABLE_IMAGE_WIDTH, (width - Math.min(textWidth, width / 3)) / columns - padding - 1);
	}

	/** 圖片可用的高度：扣掉同格的文字與會跟著同頁的標題列，讓整列放得進一頁；文字或其他圖已佔掉半頁以上就不勉強，由列內分頁處理。 */
	function tableImageHeight(img) {
		const cell = img.closest('td, th');
		if (!cell) {
			return PAGE_HEIGHT;
		}
		const content = document.createRange();
		content.selectNodeContents(cell);
		const firstRow = cell.closest('table').rows[0];
		const headerHeight = firstRow.contains(cell) ? 0 : firstRow.offsetHeight;
		const { paddingTop, paddingBottom } = getComputedStyle(cell);
		const height = PAGE_HEIGHT - headerHeight - parseFloat(paddingTop) - parseFloat(paddingBottom) - (content.getBoundingClientRect().height - img.getBoundingClientRect().height);
		return height > PAGE_HEIGHT / 2 ? height : PAGE_HEIGHT;
	}

	/** 紙張不能橫向捲動：表格太寬時依序斷開長字串、縮小圖片、縮小整張表，還是放不下才讓所有字都能斷開。 */
	function fitTable(box) {
		const overflows = () => box.scrollWidth > box.clientWidth;
		const breakWords = (minLength) => {
			// innerText 不含隱藏的 Markdown 標記與連結網址；它會觸發排版，所以全部讀完才改 class
			const cells = [...box.querySelectorAll('th, td')].filter((cell) => cell.innerText.split(/\s+/).some((word) => word.length >= minLength));
			cells.forEach((cell) => cell.classList.add('mdt-breakable'));
		};
		// 框線不會等比例縮小，沒辦法一次算出倍率，所以逐步縮到放得下
		let percent = 100;
		const shrink = (minPercent) => {
			while (overflows() && percent > minPercent) {
				percent -= 5;
				box.style.zoom = `${percent}%`;
			}
		};

		const images = [...box.querySelectorAll('table img')];
		let imageWidth = images.length ? tableImageWidth(box, images) : 0;
		const fitWidth = () => fitImages(images, () => [imageWidth, PAGE_HEIGHT]);
		fitWidth();
		if (overflows()) {
			breakWords(20);
		}
		while (overflows() && imageWidth > MIN_TABLE_IMAGE_WIDTH) {
			imageWidth = Math.max(imageWidth * 0.9, MIN_TABLE_IMAGE_WIDTH);
			fitWidth();
		}
		fitImages(images, (img) => [Infinity, tableImageHeight(img)]);
		shrink(60);
		if (overflows()) {
			breakWords(1);
			shrink(20);
		}
	}

	function fitToPage() {
		fitImages([...document.querySelectorAll('img:not(table img)')], (img) => [availableWidth(img), PAGE_HEIGHT]);
		// HTML 寫的表格沒有外框，補上後才能逐張調整，不會連同 <details> 等區塊裡的其他內容一起縮小
		for (const table of document.querySelectorAll('.md-html-block table:not(.md-table, table table)')) {
			const box = document.createElement('div');
			box.className = 'mdt-table';
			table.replaceWith(box);
			box.append(table);
		}
		document.querySelectorAll('.md-table-wrapper, .mdt-table').forEach(fitTable);
		for (const box of document.querySelectorAll('.md-math-block')) {
			if (box.scrollWidth > box.clientWidth) {
				box.style.fontSize = `${Math.floor(box.clientWidth / box.scrollWidth * 98)}%`;
			}
		}
	}

	/** 頁內連結指到標題的網址片段；和 Editor 一樣先照原文找，再不分大小寫找。 */
	function findHeading(fragment, headings) {
		let id = fragment;
		try {
			id = decodeURIComponent(fragment);
		} catch {
			// 不是合法的編碼，照原文找
		}
		return headings.get(id) ?? headings.get(id.toLowerCase());
	}

	/** 頁內連結改用標題的新 id，Chrome 會轉成 PDF 內部跳轉；其他相對連結會被解析成暫時 server 的網址，沒有用又會洩漏本機路徑，只留文字。 */
	function fixLinks(headings) {
		const { origin } = new URL(data.rootUrl);
		let headingCount = 0;
		for (const link of document.querySelectorAll('a')) {
			// mermaid 圖裡的連結是 SVG 的 <a>，網址放在 xlink:href
			for (const name of ['href', 'xlink:href']) {
				const url = link.getAttribute(name);
				const heading = url?.startsWith('#') && findHeading(url.slice(1), headings);
				if (heading) {
					heading.id ||= `mdt-heading-${++headingCount}`;
					link.setAttribute(name, `#${heading.id}`);
				} else if (url !== null && URL.parse(url, document.baseURI)?.origin === origin) {
					link.removeAttribute(name);
				}
			}
		}
	}

	async function main() {
		const editor = document.querySelector('.md-editor');
		if (!editor?.querySelector('.md-document')) {
			throw new Error(`The built-in Markdown Editor did not render the document${scriptError ? `: ${scriptError}` : ''}`);
		}
		expandDetails();
		// Editor 稍後載入嵌入式編輯器時會重畫程式碼區塊，蓋掉下面的修改，所以改用一份脫離 Editor 的複本
		const copy = editor.cloneNode(true);
		rewriteAbsolutePaths(copy);
		editor.replaceWith(copy);

		if (!data.frontMatter) {
			document.querySelector('.md-front-matter')?.remove();
		}
		const headings = pairHeadings();
		const pairs = pairBlocks();
		const isMermaid = ({ source }) => source.matches('.mermaid');
		if (data.highlight) {
			for (const { code, prefix, source } of pairs.filter((p) => !isMermaid(p) && p.source.childElementCount)) {
				// 補回前綴與開頭的換行（接在隱藏的 fence 後面），文字才會和 Editor 顯示的一樣
				const texts = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
				while (texts.nextNode()) {
					texts.currentNode.data = texts.currentNode.data.replaceAll('\n', `\n${prefix}`);
				}
				code.replaceChildren(`\n${prefix}`, ...source.childNodes);
			}
		}
		await drawMermaid(pairs.filter(isMermaid));

		// 先排版一次讓字型開始載入；圖片與字型都到齊後，量到的寬度才準
		document.body.getBoundingClientRect();
		const images = [...document.images].map((img) => img.decode().catch(() => {}));
		await within(Promise.all([document.fonts.ready, ...images]), RESOURCE_TIMEOUT_MS);

		fitToPage();
		fixLinks(headings);
		// 改成非標題的角色後 Chrome 就不會收進書籤，外觀不變
		for (const heading of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
			if (Number(heading.tagName[1]) > data.bookmarkDepth) {
				heading.setAttribute('role', 'presentation');
			}
		}
	}

	addEventListener('DOMContentLoaded', () => main().then(() => mdtPdfDone(''), (err) => mdtPdfDone(String(err?.message || err))));
})();
