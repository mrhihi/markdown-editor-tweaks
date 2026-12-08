// 由 Markdown Editor Tweaks 附加到內建 Markdown Editor 的 editor.js 末尾，在 webview 內執行。
// 單擊文件中的圖片開啟彈出視窗：
//   工具列 − / + / 符合視窗 / 100% / 關閉；快捷鍵 + − 0 1 Esc；
//   點圖片：大圖「符合視窗 ↔ 100%」、小圖「100% ↔ 200%」；滾輪或觸控板開合縮放；拖曳移動；點背景關閉。
(() => {
	try {
		if (window.__mdtImageZoom) {
			return;
		}
		window.__mdtImageZoom = true;

		const STYLE = `
.mdt-zoom-overlay{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.85);overflow:hidden;cursor:zoom-out;user-select:none;-webkit-user-select:none}
.mdt-zoom-overlay img{position:absolute;left:50%;top:50%;max-width:none;max-height:none;transform-origin:center center;cursor:zoom-in;box-shadow:0 4px 24px rgba(0,0,0,.5);background:#fff}
.mdt-zoom-overlay img.mdt-zoomed{cursor:grab}
.mdt-zoom-overlay img.mdt-dragging{cursor:grabbing}
.mdt-zoom-toolbar{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);display:flex;align-items:center;gap:2px;padding:4px;border-radius:8px;background:rgba(30,30,30,.85);box-shadow:0 2px 12px rgba(0,0,0,.4);opacity:.6;transition:opacity .15s;cursor:default;font:13px/1 var(--vscode-font-family, sans-serif);color:#fff;white-space:nowrap}
.mdt-zoom-toolbar:hover{opacity:1}
.mdt-zoom-toolbar button{all:unset;box-sizing:border-box;min-width:32px;height:28px;padding:0 8px;border-radius:5px;text-align:center;cursor:pointer;color:#fff;font:inherit}
.mdt-zoom-toolbar button:hover{background:rgba(255,255,255,.18)}
.mdt-zoom-toolbar .mdt-zoom-big{font-size:18px}
.mdt-zoom-toolbar .mdt-zoom-level{min-width:52px;text-align:center;font-variant-numeric:tabular-nums}
.mdt-zoom-toolbar .mdt-zoom-sep{width:1px;height:18px;margin:0 4px;background:rgba(255,255,255,.3)}
`;
		const L10N = window.__mdtL10n || {};
		const T = (en) => L10N[en] || en;

		const styleEl = document.createElement('style');
		styleEl.textContent = STYLE;
		document.head.appendChild(styleEl);

		const isZoomableImage = (el) =>
			el instanceof HTMLImageElement &&
			!el.closest('.katex, .mord') && // KaTeX 數學公式
			!el.closest('.mdt-zoom-overlay') &&
			!!el.closest('.md-editor') &&
			el.naturalWidth > 0;

		let overlay = null;

		function open(src, alt) {
			close();
			overlay = document.createElement('div');
			overlay.className = 'mdt-zoom-overlay';
			const img = document.createElement('img');
			img.alt = alt || '';
			const toolbar = document.createElement('div');
			toolbar.className = 'mdt-zoom-toolbar';
			const button = (text, title, onClick, cls) => {
				const b = document.createElement('button');
				b.type = 'button';
				b.textContent = text;
				b.title = title;
				if (cls) {
					b.className = cls;
				}
				b.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); onClick(); });
				return b;
			};
			const sepEl = () => Object.assign(document.createElement('span'), { className: 'mdt-zoom-sep' });
			const level = document.createElement('span');
			level.className = 'mdt-zoom-level';
			level.title = T('Current zoom');
			toolbar.append(
				button('−', T('Zoom out (-)'), () => zoomBy(1 / STEP), 'mdt-zoom-big mdt-zoom-out'),
				level,
				button('+', T('Zoom in (+)'), () => zoomBy(STEP), 'mdt-zoom-big mdt-zoom-in'),
				sepEl(),
				button(T('Fit'), T('Fit to window (0)'), () => fitView(), 'mdt-zoom-fit'),
				button('100%', T('Actual size (1)'), () => actualSize(), 'mdt-zoom-actual'),
				sepEl(),
				button('✕', T('Close (Esc)'), () => close(), 'mdt-zoom-close'),
			);
			overlay.append(img, toolbar);
			document.body.appendChild(overlay);

			const STEP = 1.25;
			let scale = 1, tx = 0, ty = 0, fit = 1;
			const render = () => {
				img.style.transform = `translate(-50%, -50%) translate(${tx}px, ${ty}px) scale(${scale})`;
				img.classList.toggle('mdt-zoomed', scale > fit + 1e-6);
				level.textContent = `${Math.round(scale * 100)}%`;
			};
			const computeFit = () => {
				const pad = 40;
				fit = Math.min(1, (innerWidth - pad) / img.naturalWidth, (innerHeight - pad) / img.naturalHeight);
			};
			const zoomAt = (newScale, clientX, clientY) => {
				newScale = Math.min(20, Math.max(0.05, newScale));
				const px = clientX - innerWidth / 2;
				const py = clientY - innerHeight / 2;
				tx = px - (px - tx) * (newScale / scale);
				ty = py - (py - ty) * (newScale / scale);
				scale = newScale;
				render();
			};
			const near = (a, b) => Math.abs(a - b) < 1e-3;
			// 以視窗中心縮放
			const zoomBy = (factor) => zoomAt(scale * factor, innerWidth / 2, innerHeight / 2);
			const fitView = () => { scale = fit; tx = 0; ty = 0; render(); };
			const actualSize = () => { scale = 1; tx = 0; ty = 0; render(); };
			overlay.__api = { zoomBy, fitView, actualSize, STEP };

			img.addEventListener('load', () => {
				img.width = img.naturalWidth;
				img.height = img.naturalHeight;
				computeFit();
				scale = fit; tx = 0; ty = 0;
				render();
			}, { once: true });
			img.src = src;

			let drag = null;
			overlay.addEventListener('pointerdown', (e) => {
				e.preventDefault();
				if (e.target === img) {
					drag = { x: e.clientX, y: e.clientY, tx, ty, moved: false, id: e.pointerId };
					img.setPointerCapture(e.pointerId);
				} else {
					drag = null;
				}
			});
			overlay.addEventListener('pointermove', (e) => {
				if (!drag) {
					return;
				}
				const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
				if (!drag.moved && Math.hypot(dx, dy) < 4) {
					return;
				}
				drag.moved = true;
				img.classList.add('mdt-dragging');
				tx = drag.tx + dx; ty = drag.ty + dy;
				render();
			});
			overlay.addEventListener('pointerup', (e) => {
				img.classList.remove('mdt-dragging');
				const d = drag;
				drag = null;
				if (e.target instanceof Element && e.target.closest('.mdt-zoom-toolbar')) {
					return; // 工具列由按鈕自己處理
				}
				if (e.target !== img && !d) {
					close(); // 點背景
					return;
				}
				if (d && !d.moved) {
					// 點圖片：在初始大小（符合視窗，小圖為 100%）與放大之間切換，以點擊位置為中心
					if (near(scale, fit)) {
						zoomAt(fit < 1 ? 1 : 2, e.clientX, e.clientY);
					} else {
						fitView();
					}
				}
			});
			overlay.addEventListener('wheel', (e) => {
				e.preventDefault();
				// deltaMode 1 = 以行為單位（部分滑鼠）；觸控板雙指開合會帶 ctrlKey 且 delta 很小，用較大的倍率
				const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
				zoomAt(scale * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.002)), e.clientX, e.clientY);
			}, { passive: false });
			// 不讓任何事件傳到底下的 Editor
			for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'contextmenu']) {
				overlay.addEventListener(type, (e) => { e.stopPropagation(); e.preventDefault(); });
			}
			overlay.__onResize = () => {
				const wasFit = Math.abs(scale - fit) < 1e-6;
				computeFit();
				if (wasFit) {
					scale = fit; tx = 0; ty = 0;
				}
				render();
			};
			addEventListener('resize', overlay.__onResize);
		}

		function close() {
			if (!overlay) {
				return;
			}
			removeEventListener('resize', overlay.__onResize);
			overlay.remove();
			overlay = null;
		}

		// 快捷鍵：+ / = 放大、- 縮小、0 符合視窗、1 原始大小、Esc 關閉；開啟時攔下所有按鍵，避免 Editor 收到
		addEventListener('keydown', (e) => {
			if (!overlay) {
				return;
			}
			e.stopImmediatePropagation();
			e.preventDefault();
			const api = overlay.__api;
			switch (e.key) {
				case 'Escape': close(); break;
				case '+': case '=': api.zoomBy(api.STEP); break;
				case '-': case '_': api.zoomBy(1 / api.STEP); break;
				case '0': api.fitView(); break;
				case '1': api.actualSize(); break;
			}
		}, true);

		// 單擊文件中的圖片開啟；在 capture 階段攔下，避免 Editor 移動游標或切換成原始碼
		const swallow = (e) => {
			if (overlay || e.button !== 0 || !isZoomableImage(e.target)) {
				return;
			}
			e.stopImmediatePropagation();
			e.preventDefault();
			if (e.type === 'click') {
				open(e.target.currentSrc || e.target.src, e.target.alt);
			}
		};
		for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) {
			addEventListener(type, swallow, true);
		}

		// 讓圖片顯示可點擊的游標
		styleEl.textContent += '.md-editor img{cursor:zoom-in}.md-editor :is(.katex,.mord) img,.md-editor img.mord{cursor:auto}';
	} catch (err) {
		console.error('[markdown-editor-tweaks] image zoom failed to initialise', err);
	}
})();
