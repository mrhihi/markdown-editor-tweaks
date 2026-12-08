// 由 Markdown Editor Tweaks 附加到內建 Markdown Editor 的 editor.js 末尾，在 webview 內執行。
// 單擊文件中的圖片開啟彈出視窗：點圖片切換「符合視窗 / 原始大小」、滾輪縮放、拖曳移動、Esc 或點背景關閉。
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
.mdt-zoom-hint{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);padding:4px 10px;border-radius:4px;background:rgba(0,0,0,.6);color:#fff;font:12px/1.4 var(--vscode-font-family, sans-serif);pointer-events:none;white-space:nowrap}
`;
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
			const hint = document.createElement('div');
			hint.className = 'mdt-zoom-hint';
			overlay.append(img, hint);
			document.body.appendChild(overlay);

			let scale = 1, tx = 0, ty = 0, fit = 1;
			const render = () => {
				img.style.transform = `translate(-50%, -50%) translate(${tx}px, ${ty}px) scale(${scale})`;
				img.classList.toggle('mdt-zoomed', scale > fit + 1e-6);
				hint.textContent = `${Math.round(scale * 100)}%　點圖片：符合視窗 / 原始大小　滾輪：縮放　拖曳：移動　Esc：關閉`;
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
				if (e.target !== img && !d) {
					close(); // 點背景
					return;
				}
				if (d && !d.moved) {
					// 點圖片：符合視窗 <-> 原始大小（以點擊位置為中心）
					if (Math.abs(scale - fit) < 1e-6 && fit < 1) {
						zoomAt(1, e.clientX, e.clientY);
					} else {
						scale = fit; tx = 0; ty = 0;
						render();
					}
				}
			});
			overlay.addEventListener('wheel', (e) => {
				e.preventDefault();
				zoomAt(scale * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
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

		// Esc 關閉；開啟時攔下所有按鍵，避免 Editor 收到
		addEventListener('keydown', (e) => {
			if (!overlay) {
				return;
			}
			e.stopImmediatePropagation();
			e.preventDefault();
			if (e.key === 'Escape') {
				close();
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
