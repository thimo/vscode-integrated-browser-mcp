/**
 * Unit tests for the pure functions that parse or transform untrusted input.
 *
 * These four are the ones that fail *silently* — a mis-implemented PNG
 * un-filter or AX filter returns plausible-looking data rather than throwing,
 * so a caller confidently reports the wrong answer. Everything else in the
 * extension needs a live browser and is covered by manual testing.
 *
 * Run with `npm run test:unit`. No test framework: the modules import `vscode`,
 * which only exists inside the extension host, so each is bundled with esbuild
 * against a stub. That is also why this is a plain script rather than
 * `vscode-test` — none of this needs an extension host.
 */
import * as esbuild from 'esbuild';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import zlib from 'zlib';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

const VSCODE_STUB = `
	export const workspace = { getConfiguration: () => ({ get: (_k, d) => d }) };
	export const window = {};
	export const lm = {};
	export const debug = {};
	export class CancellationTokenSource { constructor() { this.token = {}; } cancel() {} dispose() {} }
	export class EventEmitter { constructor() { this.event = () => ({ dispose() {} }); } fire() {} dispose() {} }
`;

const stubVscode = {
	name: 'stub-vscode',
	setup(build) {
		build.onResolve({ filter: /^vscode$/ }, () => ({ path: 'vscode', namespace: 'stub' }));
		build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: VSCODE_STUB, loader: 'js' }));
	},
};

/** `entry` is a file, or a line of exports to bundle several files together so that they share their classes. */
async function load(entry) {
	const result = await esbuild.build({
		...(entry.startsWith('export ') ? { stdin: { contents: entry, resolveDir: process.cwd(), loader: 'ts' } } : { entryPoints: [entry] }),
		bundle: true,
		write: false,
		format: 'cjs',
		platform: 'node',
		logLevel: 'silent',
		external: ['express', 'ws'],
		plugins: [stubVscode],
	});
	const module = { exports: {} };
	new Function('module', 'exports', 'require', result.outputFiles[0].text)(
		module, module.exports, createRequire(import.meta.url),
	);
	return module.exports;
}

let failures = 0;
let checks = 0;
const eq = (name, actual, expected) => {
	checks++;
	const a = JSON.stringify(actual);
	const e = JSON.stringify(expected);
	if (a === e) return;
	failures++;
	console.log(`  FAIL ${name}\n    expected ${e}\n    actual   ${a}`);
};
const throws = (name, fn) => {
	checks++;
	try { fn(); failures++; console.log(`  FAIL ${name} (expected a throw)`); } catch { /* expected */ }
};
const section = name => console.log(`\n${name}`);

// ---------------------------------------------------------------- cdp-tab
{
	section('stripComposedLabel — BrowserTab.title is an editor label, not document.title');
	const { stripComposedLabel: strip } = await load('src/cdp-tab.ts');

	eq('strips the origin suffix', strip('Google (https://www.google.com/)', 'https://www.google.com/?gws_rd=ssl'), 'Google');
	eq('handles a query on the tab url', strip('Search - Microsoft Bing (https://www.bing.com/)', 'https://www.bing.com/?toWww=1'), 'Search - Microsoft Bing');
	eq('keeps parentheses inside the title', strip('Profit (Q3) (https://x.com/)', 'https://x.com/a'), 'Profit (Q3)');
	// The guard that matters: only strip when the suffix really is this page.
	eq('leaves a foreign url alone', strip('Foo (https://evil.com)', 'https://good.com/'), 'Foo (https://evil.com)');
	eq('leaves a real parenthetical alone', strip('Rust (programming language)', 'https://en.wikipedia.org/wiki/Rust'), 'Rust (programming language)');
	eq('passes through an unsuffixed title', strip('Plain Title', 'https://x.com/'), 'Plain Title');
	eq('needs a url to compare against', strip('Google (https://www.google.com/)', ''), 'Google (https://www.google.com/)');
	eq('handles about:blank', strip('Untitled (about:blank)', 'about:blank'), 'Untitled');
	// Regressions the origin-only compare got wrong: a same-origin real path,
	// and two distinct opaque-origin (file:) urls that both compared as "null".
	eq('keeps a same-origin url with a real path', strip('Careers (https://x.com/jobs)', 'https://x.com/home'), 'Careers (https://x.com/jobs)');
	eq('keeps a foreign file url on a file page', strip('Report (file:///b.html)', 'file:///a.html'), 'Report (file:///b.html)');
	// Tolerates a non-normalized composed origin (explicit default port).
	eq('tolerates a default port in the composed origin', strip('Local (http://localhost:80/)', 'http://localhost/app'), 'Local');
}

// -------------------------------------------------------------------- cdp-tab: exceptions
{
	section('exceptionToConsoleEntry — Runtime.exceptionThrown -> ConsoleEntry, issue #21');
	const { exceptionToConsoleEntry } = await load('src/cdp-tab.ts');

	eq('prefers the description (message + stack)', exceptionToConsoleEntry({
		exceptionDetails: {
			text: 'Uncaught',
			url: 'https://example.com/app.js',
			lineNumber: 12,
			columnNumber: 4,
			exception: { description: 'TypeError: x is not a function\n    at app.js:12:4' },
		},
	}, 1000), {
		type: 'exception',
		text: 'TypeError: x is not a function\n    at app.js:12:4',
		timestamp: 1000,
		url: 'https://example.com/app.js',
		lineNumber: 12,
		columnNumber: 4,
	});

	// `throw "a string"` has no `.description` — falls back to text + value.
	eq('falls back to text + thrown value when there is no description', exceptionToConsoleEntry({
		exceptionDetails: { text: 'Uncaught', exception: { value: 'boom' } },
	}, 2000), { type: 'exception', text: 'Uncaught boom', timestamp: 2000 });

	// No exception object at all (e.g. a rejected promise with no value).
	eq('falls back to bare text with nothing else present', exceptionToConsoleEntry({
		exceptionDetails: { text: 'Uncaught (in promise)' },
	}, 3000), { type: 'exception', text: 'Uncaught (in promise)', timestamp: 3000 });

	eq('tolerates a missing exceptionDetails entirely', exceptionToConsoleEntry({}, 4000), { type: 'exception', text: '', timestamp: 4000 });

	// `throw { code: 42 }`: description is just the class name, which alone says less than `text`.
	eq('a thrown plain object keeps the Uncaught marker', exceptionToConsoleEntry({
		exceptionDetails: { text: 'Uncaught', exception: { className: 'Object', description: 'Object' } },
	}, 5000), { type: 'exception', text: 'Uncaught Object', timestamp: 5000 });
}

// ------------------------------------------------------------------------ input
{
	section('input — key names, modifiers, drag interpolation for real pointer/keyboard events (issue #21)');
	const { keyDefinition, modifiersBitmask, interpolate, clampSteps, SUPPORTED_KEY_NAMES } = await load('src/input.ts');

	eq('Escape has no text (not a printable insert)', keyDefinition('Escape'), { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
	eq('Enter inserts \\r, matching /type\'s submit', keyDefinition('Enter'), { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
	eq('F5 maps to the right vk', keyDefinition('F5'), { key: 'F5', code: 'F5', windowsVirtualKeyCode: 116, nativeVirtualKeyCode: 116 });
	eq('a lowercase letter', keyDefinition('a'), { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, text: 'a', unmodifiedText: 'a' });
	eq('an uppercase letter shares the physical key with lowercase', keyDefinition('A'), { key: 'A', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, text: 'A', unmodifiedText: 'A' });
	eq('a digit', keyDefinition('1'), { key: '1', code: 'Digit1', windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49, text: '1', unmodifiedText: '1' });
	eq('punctuation gets the real Windows VK, not the character code', keyDefinition('/'), { key: '/', code: 'Slash', windowsVirtualKeyCode: 191, nativeVirtualKeyCode: 191, text: '/', unmodifiedText: '/' });
	eq('a shifted symbol shares the physical key with its base', keyDefinition('?'), { key: '?', code: 'Slash', windowsVirtualKeyCode: 191, nativeVirtualKeyCode: 191, text: '?', unmodifiedText: '?' });
	eq('a shifted digit sits on the digit key', keyDefinition('@'), { key: '@', code: 'Digit2', windowsVirtualKeyCode: 50, nativeVirtualKeyCode: 50, text: '@', unmodifiedText: '@' });
	eq('an unmapped printable character sends no VK rather than a wrong one', keyDefinition('€'), { key: '€', code: '', windowsVirtualKeyCode: 0, nativeVirtualKeyCode: 0, text: '€', unmodifiedText: '€' });
	eq('the Space name reports the DOM key value, a literal space', keyDefinition('Space'), { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32, text: ' ', unmodifiedText: ' ' });
	eq('Space is named, not the punctuation fallback', keyDefinition(' '), { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32, text: ' ', unmodifiedText: ' ' });
	eq('unknown multi-character name is rejected', keyDefinition('Fooble'), undefined);
	eq('every supported name actually resolves', SUPPORTED_KEY_NAMES.every(name => keyDefinition(name) !== undefined), true);

	eq('no modifiers is zero', modifiersBitmask([]), 0);
	eq('no modifiers argument at all', modifiersBitmask(), 0);
	eq('single modifier', modifiersBitmask(['Shift']), 8);
	eq('combined modifiers OR together', modifiersBitmask(['Control', 'Alt']), 3);
	eq('all four', modifiersBitmask(['Alt', 'Control', 'Meta', 'Shift']), 15);
	eq('an unknown modifier name contributes nothing', modifiersBitmask(['NotAModifier']), 0);

	eq('one step is just the endpoint', interpolate({ x: 0, y: 0 }, { x: 100, y: 0 }, 1), [{ x: 100, y: 0 }]);
	const four = interpolate({ x: 0, y: 0 }, { x: 100, y: 200 }, 4);
	eq('N steps produces N points', four.length, 4);
	eq('the last point is exactly `to`, not an approximation', four[3], { x: 100, y: 200 });
	eq('the first point is partway, not `from` itself', four[0], { x: 25, y: 50 });
	eq('clampSteps: absent means the default', clampSteps(undefined), 10);
	eq('clampSteps: garbage means the default', clampSteps('lots'), 10);
	eq('clampSteps: below the minimum clamps to 1', clampSteps(0), 1);
	eq('clampSteps: above the maximum clamps to 100', clampSteps(500), 100);
	eq('clampSteps: fractions truncate', clampSteps(7.9), 7);
}

// -------------------------------------------------------------------- emulation
{
	section('emulation — zoom compensation for /emulate, issue #22');
	const { detectZoom, compensateForZoom } = await load('src/emulation.ts');
	const req = { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false };

	eq('the reported numbers: 1152 px and DPR 1.25 mean 125% zoom', detectZoom(req, { innerWidth: 1152, devicePixelRatio: 1.25 }), 1.25);
	eq('an exact match is not zoom', detectZoom(req, { innerWidth: 1440, devicePixelRatio: 1 }), undefined);
	eq('a dropped width (natural viewport, DPR unchanged) is not zoom', detectZoom(req, { innerWidth: 901, devicePixelRatio: 1 }), undefined);
	eq('DPR and width must agree before anything is scaled', detectZoom(req, { innerWidth: 1152, devicePixelRatio: 2 }), undefined);
	eq('a requested DPR other than 1 is factored out', detectZoom({ width: 1440, deviceScaleFactor: 2 }, { innerWidth: 1152, devicePixelRatio: 2.5 }), 1.25);
	eq('a degenerate probe is ignored', detectZoom(req, { innerWidth: 0, devicePixelRatio: 0 }), undefined);

	eq('compensation is what the reporter found by hand: 1800×1125 at DPR 0.8', compensateForZoom(req, 1.25), { width: 1800, height: 1125, deviceScaleFactor: 0.8, mobile: false });
	eq('non-integer products are rounded, CDP wants integers', compensateForZoom({ width: 1000, height: 700, deviceScaleFactor: 1, mobile: true }, 1.1), { width: 1100, height: 770, deviceScaleFactor: 1 / 1.1, mobile: true });
}

// -------------------------------------------------------------------- cdp
{
	section('compactIcon — an inlined favicon dwarfs every other field in a tab listing');
	const { compactIcon } = await load('src/cdp.ts');

	// Theme-icon ids and ordinary URLs are already short: pass them through.
	eq('keeps a theme icon id', compactIcon('globe'), 'globe');
	eq('keeps a favicon URL', compactIcon('https://example.com/favicon.ico'), 'https://example.com/favicon.ico');
	eq('keeps undefined', compactIcon(undefined), undefined);
	// A short data URI is harmless; only the long ones are the problem.
	eq('keeps a short data URI', compactIcon('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');

	const long = 'data:image/vnd.microsoft.icon;base64,' + 'A'.repeat(9000);
	eq('drops the payload of an inlined favicon', compactIcon(long), 'data:image/vnd.microsoft.icon');
	// The shape VS Code actually hands back: the separators are percent-encoded,
	// so matching only literal `;` and `,` found neither and kept the whole blob.
	const encoded = 'data:image/vnd.microsoft.icon%3Bbase64%2C' + 'A'.repeat(9000);
	eq('percent-encoded separators', compactIcon(encoded), 'data:image/vnd.microsoft.icon');
	eq('lowercase percent-encoding', compactIcon('data:image/png%3bbase64%2c' + 'A'.repeat(9000)), 'data:image/png');
	eq('without a media type', compactIcon('data:;base64,' + 'A'.repeat(9000)), 'data:');
	eq('no semicolon, only a comma', compactIcon('data:image/png,' + 'A'.repeat(9000)), 'data:image/png');
	// A non-data URI that is somehow enormous still gets bounded.
	eq('bounds a huge non-data value', compactIcon('https://x.com/' + 'a'.repeat(9000)).length, 256);
}

// ------------------------------------------------------------ http-server
{
	section('projectAXNodes — a raw SPA tree is six figures of characters');
	const { projectAXNodes: project, descendantsOf } = await load('src/http-server.ts');
	const v = value => ({ value });

	const nodes = [
		{ nodeId: '1', role: v('RootWebArea'), name: v('PrintStream'), childIds: ['2', '3'] },
		{ nodeId: '2', role: v('button'), name: v('Save'), properties: [
			{ name: 'disabled', value: v(false) }, { name: 'focused', value: v(true) }, { name: 'live', value: v('polite') },
		] },
		{ nodeId: '3', role: v('generic'), name: v(''), childIds: ['4'] },
		{ nodeId: '4', role: v('textbox'), name: v('Search'), value: v('abc') },
		{ nodeId: '5', role: v('StaticText'), name: v('hidden'), ignored: true },
		{ nodeId: '6', role: v('button'), name: v('') },
		{ nodeId: '7', role: v('InlineTextBox'), name: v('duplicate of parent') },
	];

	eq('drops ignored, unnamed generics and duplicate roles', project(nodes).map(n => n.nodeId), ['1', '2', '4', '6']);
	eq('flattens the value wrappers', project(nodes)[2], { nodeId: '4', role: 'textbox', name: 'Search', value: 'abc' });
	eq('keeps informative properties, drops defaults', project(nodes)[1], { nodeId: '2', role: 'button', name: 'Save', focused: true });
	// An unnamed button is still actionable (and an a11y bug worth surfacing).
	eq('keeps unnamed actionable nodes', project(nodes)[3], { nodeId: '6', role: 'button' });
	eq('interactiveOnly keeps only actionable roles', project(nodes, { interactiveOnly: true }).map(n => n.role), ['button', 'textbox', 'button']);
	eq('includeIgnored restores them', project(nodes, { includeIgnored: true }).map(n => n.nodeId), ['1', '2', '4', '5', '6']);

	eq('descendantsOf includes root and children', descendantsOf(nodes, '3').map(n => n.nodeId), ['3', '4']);
	eq('descendantsOf tolerates an unknown root', descendantsOf(nodes, 'nope'), []);
	eq('descendantsOf survives a cyclic tree', descendantsOf([{ nodeId: 'a', childIds: ['b'] }, { nodeId: 'b', childIds: ['a'] }], 'a').map(n => n.nodeId), ['a', 'b']);
	// Siblings must come back in document order, not reversed by the LIFO stack.
	const ordered = [{ nodeId: 'r', childIds: ['a', 'b', 'c'] }, { nodeId: 'a' }, { nodeId: 'b' }, { nodeId: 'c' }];
	eq('descendantsOf preserves sibling order', descendantsOf(ordered, 'r').map(n => n.nodeId), ['r', 'a', 'b', 'c']);

	// Tristate props arrive as strings; "false" must drop like a boolean false,
	// "true" must normalise to a boolean, and a numeric value must survive.
	const tri = [
		{ nodeId: 'c1', role: v('checkbox'), name: v('A'), properties: [{ name: 'checked', value: v('false') }] },
		{ nodeId: 'c2', role: v('checkbox'), name: v('B'), properties: [{ name: 'checked', value: v('true') }] },
		{ nodeId: 'c3', role: v('checkbox'), name: v('C'), properties: [{ name: 'checked', value: v('mixed') }] },
		{ nodeId: 's1', role: v('slider'), name: v('Vol'), value: v(42) },
	];
	eq('drops tristate "false"', project(tri)[0], { nodeId: 'c1', role: 'checkbox', name: 'A' });
	eq('normalises tristate "true" to boolean', project(tri)[1], { nodeId: 'c2', role: 'checkbox', name: 'B', checked: true });
	eq('keeps tristate "mixed"', project(tri)[2], { nodeId: 'c3', role: 'checkbox', name: 'C', checked: 'mixed' });
	eq('keeps a numeric value', project(tri)[3], { nodeId: 's1', role: 'slider', name: 'Vol', value: 42 });

	// The point of the exercise: framework wrappers must collapse to nothing.
	const spa = [];
	for (let i = 0; i < 1000; i++) spa.push({ nodeId: `g${i}`, role: v('generic'), name: v('') });
	for (let i = 0; i < 20; i++) spa.push({ nodeId: `b${i}`, role: v('button'), name: v(`Action ${i}`) });
	eq('only meaningful nodes survive', project(spa).length, 20);
}

// ---------------------------------------------------------- http-server: host
{
	section('isLoopbackHost — DNS-rebinding guard on the HTTP API');
	const { isLoopbackHost } = await load('src/http-server.ts');

	eq('127.0.0.1 with port', isLoopbackHost('127.0.0.1:3788'), true);
	eq('localhost without port (unix-socket clients send this)', isLoopbackHost('localhost'), true);
	eq('localhost is case-insensitive', isLoopbackHost('LocalHost:3788'), true);
	eq('IPv6 loopback', isLoopbackHost('[::1]:3788'), true);
	eq('absent Host (HTTP/1.0)', isLoopbackHost(undefined), true);
	// A rebound page sends its own hostname, whatever IP it resolved to.
	eq('a foreign host is refused', isLoopbackHost('evil.com:3788'), false);
	eq('a loopback-prefixed host is refused', isLoopbackHost('127.0.0.1.evil.com'), false);
	eq('a localhost-prefixed host is refused', isLoopbackHost('localhost.evil.com:3788'), false);
	eq('another IPv6 address is refused', isLoopbackHost('[::2]:3788'), false);
	eq('an empty Host is refused', isLoopbackHost(''), false);
}

{
	section('isBrowserRequest — which requests the HTTP API refuses');
	const { isBrowserRequest } = await load('src/http-server.ts');
	const host = '127.0.0.1:3788';

	// What the real clients send (measured: http.request over TCP and over the socket).
	eq('MCP server over TCP passes', isBrowserRequest({ host }), false);
	eq('MCP server over the unix socket passes', isBrowserRequest({ host: 'localhost' }), false);
	eq('a URL the user typed in a browser passes', isBrowserRequest({ host, secFetchSite: 'none' }), false);

	eq('any Origin is refused', isBrowserRequest({ host, origin: 'https://evil.com' }), true);
	eq('an opaque Origin is refused', isBrowserRequest({ host, origin: 'null' }), true);
	eq('a rebound Host is refused', isBrowserRequest({ host: 'evil.com:3788' }), true);
	// The gap Origin + Host leave open: <img src="http://127.0.0.1:3788/...">.
	eq('a cross-site GET without Origin is refused', isBrowserRequest({ host, secFetchSite: 'cross-site' }), true);
	eq('a same-site GET (a localhost dev page) is refused', isBrowserRequest({ host, secFetchSite: 'same-site' }), true);
	eq('same-origin is refused too: the bridge serves no pages', isBrowserRequest({ host, secFetchSite: 'same-origin' }), true);
}

// -------------------------------------------------------------------- png
{
	section('decodePng — a wrong un-filter yields plausible but wrong colours');
	const { decodePng, pixelAt } = await load('src/png.ts');

	// Encode by hand so the test does not depend on an encoder we also wrote.
	const table = (() => {
		const t = [];
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
			t[n] = c >>> 0;
		}
		return t;
	})();
	const crc32 = buf => {
		let x = 0xFFFFFFFF;
		for (const b of buf) x = table[(x ^ b) & 0xFF] ^ (x >>> 8);
		return (x ^ 0xFFFFFFFF) >>> 0;
	};
	const chunk = (type, data) => {
		const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
		const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
		return Buffer.concat([len, body, crc]);
	};
	const makePng = (w, h, pixels, filterRow) => {
		const ihdr = Buffer.alloc(13);
		ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
		ihdr[8] = 8;  // bit depth
		ihdr[9] = 6;  // RGBA
		const rows = [];
		for (let y = 0; y < h; y++) {
			const raw = Buffer.alloc(w * 4);
			for (let x = 0; x < w; x++) {
				const p = pixels[y * w + x];
				for (let c = 0; c < 4; c++) raw[x * 4 + c] = p[c];
			}
			rows.push(filterRow(raw, y, pixels, w));
		}
		return Buffer.concat([
			Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			chunk('IHDR', ihdr),
			chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
			chunk('IEND', Buffer.alloc(0)),
		]);
	};

	const pixels = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [18, 52, 86, 128]];
	const none = raw => Buffer.concat([Buffer.from([0]), raw]);
	const image = decodePng(makePng(2, 2, pixels, none));

	eq('reads the header', [image.width, image.height, image.channels], [2, 2, 4]);
	eq('red', pixelAt(image, 0, 0), { r: 255, g: 0, b: 0, a: 255, hex: '#ff0000' });
	eq('green', pixelAt(image, 1, 0), { r: 0, g: 255, b: 0, a: 255, hex: '#00ff00' });
	eq('blue', pixelAt(image, 0, 1), { r: 0, g: 0, b: 255, a: 255, hex: '#0000ff' });
	eq('alpha and zero-padded hex', pixelAt(image, 1, 1), { r: 18, g: 52, b: 86, a: 128, hex: '#123456' });
	eq('clamps out-of-range coordinates', pixelAt(image, 99, 99), { r: 18, g: 52, b: 86, a: 128, hex: '#123456' });

	// Chromium picks filters per scanline, so the un-filters must all agree.
	const sub = makePng(2, 2, pixels, raw => {
		const out = Buffer.from(raw);
		for (let i = raw.length - 1; i >= 4; i--) out[i] = (raw[i] - raw[i - 4]) & 0xff;
		return Buffer.concat([Buffer.from([1]), out]);
	});
	eq('filter 1 (Sub)', pixelAt(decodePng(sub), 1, 1), { r: 18, g: 52, b: 86, a: 128, hex: '#123456' });

	const up = makePng(2, 2, pixels, (raw, y, px, w) => {
		if (y === 0) return Buffer.concat([Buffer.from([0]), raw]);
		const prev = Buffer.alloc(w * 4);
		for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) prev[x * 4 + c] = px[x][c];
		const out = Buffer.alloc(raw.length);
		for (let i = 0; i < raw.length; i++) out[i] = (raw[i] - prev[i]) & 0xff;
		return Buffer.concat([Buffer.from([2]), out]);
	});
	eq('filter 2 (Up)', pixelAt(decodePng(up), 0, 1), { r: 0, g: 0, b: 255, a: 255, hex: '#0000ff' });

	// Average and Paeth are what Chromium emits most; a single-row image keeps
	// the previous row zero so the encoder just inverts the decoder's maths.
	const row2 = [[10, 20, 30, 40], [200, 100, 50, 255]];
	const avg = makePng(2, 1, row2, raw => {
		const out = Buffer.from(raw);
		for (let i = 0; i < raw.length; i++) { const left = i >= 4 ? raw[i - 4] : 0; out[i] = (raw[i] - (left >> 1)) & 0xff; }
		return Buffer.concat([Buffer.from([3]), out]);
	});
	eq('filter 3 (Average)', pixelAt(decodePng(avg), 1, 0), { r: 200, g: 100, b: 50, a: 255, hex: '#c86432' });

	const pae = makePng(2, 1, row2, raw => {
		const out = Buffer.from(raw);
		for (let i = 4; i < raw.length; i++) out[i] = (raw[i] - raw[i - 4]) & 0xff;
		return Buffer.concat([Buffer.from([4]), out]);
	});
	eq('filter 4 (Paeth)', pixelAt(decodePng(pae), 1, 0), { r: 200, g: 100, b: 50, a: 255, hex: '#c86432' });

	// RGB (colour type 2, 3 channels): alpha must default to 255.
	const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const rgbIhdr = Buffer.alloc(13); rgbIhdr.writeUInt32BE(1, 0); rgbIhdr.writeUInt32BE(1, 4); rgbIhdr[8] = 8; rgbIhdr[9] = 2;
	const rgbPng = Buffer.concat([sig, chunk('IHDR', rgbIhdr), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 10, 20, 30]))), chunk('IEND', Buffer.alloc(0))]);
	eq('RGB colour type defaults alpha to 255', pixelAt(decodePng(rgbPng), 0, 0), { r: 10, g: 20, b: 30, a: 255, hex: '#0a141e' });

	// A stream that inflates short must throw, not silently zero-fill.
	const shortIhdr = Buffer.alloc(13); shortIhdr.writeUInt32BE(2, 0); shortIhdr.writeUInt32BE(2, 4); shortIhdr[8] = 8; shortIhdr[9] = 6;
	const shortPng = Buffer.concat([sig, chunk('IHDR', shortIhdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(9))), chunk('IEND', Buffer.alloc(0))]);
	throws('rejects truncated image data', () => decodePng(shortPng));

	// A crafted oversized header must be rejected before allocating gigabytes.
	const bigIhdr = Buffer.alloc(13); bigIhdr.writeUInt32BE(40000, 0); bigIhdr.writeUInt32BE(40000, 4); bigIhdr[8] = 8; bigIhdr[9] = 6;
	const bigPng = Buffer.concat([sig, chunk('IHDR', bigIhdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(4))), chunk('IEND', Buffer.alloc(0))]);
	throws('rejects an oversized header', () => decodePng(bigPng));

	throws('rejects a non-PNG', () => decodePng(Buffer.from('definitely not a png')));
}

// -------------------------------------------------------------- instances
{
	section('instance selection — which VS Code window a call is routed to');
	const { selectInstance, isInsideWorkspace, resolveTarget, foreignWindowNote, readInstances, parentChain, elapsedMs } = await load('src/instances.ts');
	const inst = (workspace, extra = {}) => ({ workspace, pid: 1, startedAt: '2026-01-01T00:00:00.000Z', port: 3788, ...extra });

	const natrium = inst('/Users/x/src/electrolyte-natrium', { port: 3792, startedAt: '2026-08-18T10:01:00.000Z' });
	const energica = inst('/Users/x/src/energica-tool', { port: 3789, startedAt: '2026-08-17T17:03:53.000Z' });
	const src = inst('/Users/x/src', { port: 3790, startedAt: '2026-08-14T19:36:00.000Z' });
	const magnesium = inst('/Users/x/src/electrolyte-magnesium', { port: 3788, startedAt: '2026-08-17T14:03:29.000Z' });

	eq('exact workspace match', selectInstance([energica, natrium], '/Users/x/src/electrolyte-natrium').match, 'cwd');
	eq('cwd inside the workspace', selectInstance([energica, natrium], '/Users/x/src/electrolyte-natrium/app/models').instance.port, 3792);
	// The bug this whole block exists for: no window is registered for the
	// caller's directory, so an unrelated window gets driven.
	eq('no match falls back to the newest', selectInstance([magnesium, energica], '/Users/x/src/electrolyte-natrium').instance.port, 3789);
	eq('and says it fell back', selectInstance([magnesium, energica], '/Users/x/other').match, 'fallback');
	eq('deepest workspace wins over a parent', selectInstance([src, natrium], '/Users/x/src/electrolyte-natrium').instance.port, 3792);
	// A sibling directory sharing a prefix is not inside the workspace.
	eq('matches on a path boundary', selectInstance([natrium], '/Users/x/src/electrolyte-natrium-old').match, 'fallback');
	eq('nothing registered at all', selectInstance([], '/Users/x/src').instance, null);

	// Path rules are injected so Windows and case-sensitive POSIX both run on
	// every host. `realpath` is a fake symlink table; anything else "does not exist".
	const noFs = p => { throw new Error(`ENOENT ${p}`); };
	const win = { path: path.win32, caseInsensitive: true, realpath: noFs };
	const posixCs = { path: path.posix, caseInsensitive: false, realpath: noFs };
	// Existing paths → their real path; `/link/app` and `/tmp` are symlinks.
	const disk = { '/': '/', '/link/app': '/real/app', '/real/app': '/real/app', '/tmp/proj': '/private/tmp/proj', '/private/tmp/proj': '/private/tmp/proj' };
	const posixLinked = { path: path.posix, caseInsensitive: false, realpath: p => { if (disk[p]) return disk[p]; throw new Error('ENOENT'); } };
	const macLike = { ...posixLinked, caseInsensitive: true };

	// The bug PR #24 addresses: VS Code stores `uri.fsPath`, which lowercases
	// the Windows drive letter, while a shell's cwd uppercases it.
	eq('a drive-letter case difference matches on Windows',
		selectInstance([inst('d:\\Projects\\app', { port: 3795 })], 'D:\\Projects\\app\\src', win).match, 'cwd');
	eq('but not on a case-sensitive volume',
		selectInstance([inst('/x/Foo', { port: 3795 })], '/x/foo', posixCs).match, 'fallback');
	// Exact match must win before folding, so a case-sensitive volume's two
	// directories that differ only by case stay distinct.
	eq('an exact-case match beats a folded one',
		selectInstance([inst('D:\\x\\Foo', { port: 3801, startedAt: '2026-01-02T00:00:00.000Z' }),
			inst('D:\\x\\foo', { port: 3802, startedAt: '2026-01-01T00:00:00.000Z' })], 'D:\\x\\foo', win).instance.port, 3802);
	eq('a drive-root workspace contains its subfolders',
		selectInstance([inst('C:\\', { port: 3796 })], 'C:\\work', win).match, 'cwd');
	eq('a POSIX root workspace contains its subfolders',
		selectInstance([inst('/', { port: 3796 })], '/Users/x', posixCs).match, 'cwd');
	eq('a workspace opened through a symlink matches the real cwd',
		selectInstance([inst('/link/app', { port: 3797 })], '/real/app/src', posixLinked).match, 'cwd');
	eq('a non-string workspace is skipped, not thrown on',
		selectInstance([inst({}, { port: 3798 }), inst('/x/app', { port: 3799 })], '/x/app', posixCs).instance.port, 3799);

	// isInsideWorkspace: the outputPath / download-path scope check.
	eq('outputPath with the other drive-letter case is inside',
		isInsideWorkspace('D:\\Projects\\app\\tmp\\out.md', 'd:\\Projects\\app', win), true);
	eq('a prefix-sharing sibling is outside',
		isInsideWorkspace('d:\\Projects\\app-old\\out.md', 'd:\\Projects\\app', win), false);
	eq('case is not folded on a case-sensitive volume',
		isInsideWorkspace('/x/APP/out.md', '/x/app', posixCs), false);
	eq('a new file under a symlinked workspace, as given',
		isInsideWorkspace('/link/app/tmp/new.md', '/link/app', posixLinked), true);
	eq('a new file under a symlinked workspace, by its real path',
		isInsideWorkspace('/real/app/tmp/new.md', '/link/app', posixLinked), true);
	eq('a new file through a symlinked parent of a real-path workspace',
		isInsideWorkspace('/tmp/proj/out.md', '/private/tmp/proj', posixLinked), true);
	eq('.. cannot escape the workspace',
		isInsideWorkspace('/x/app/../secret', '/x/app', posixCs), false);
	// Folding is a guess (a macOS volume can be case-sensitive), fine for picking
	// a window but not for a write scope: only the drive letter is folded. That
	// holds for components that do not exist yet; an existing folder is matched
	// by its real path, which on a case-insensitive volume carries the on-disk
	// case (fs.realpathSync.native on NTFS) — same folder, so it passes.
	eq('scope check does not fold case of a new path even on a case-insensitive host',
		isInsideWorkspace('/real/APP/out.md', '/real/app', macLike), false);
	eq('nor beyond the drive letter on Windows when the folder does not exist',
		isInsideWorkspace('D:\\Projects\\APP\\out.md', 'd:\\Projects\\app', win), false);
	const ntfs = { ...win, realpath: p => { if (/^d:\\projects\\app$/i.test(p)) return 'D:\\Projects\\app'; throw new Error('ENOENT'); } };
	eq('an existing case-variant folder on Windows matches by its real path',
		isInsideWorkspace('D:\\Projects\\APP\\out.md', 'd:\\Projects\\app', ntfs), true);

	// resolveTarget: env pin wins, and still names the window it points at.
	const pinned = { BROWSER_BRIDGE_SOCKET: '/tmp/a.sock' };
	const socketInst = inst('/Users/x/src/pottagold', { port: undefined, socketPath: '/tmp/a.sock' });
	eq('env socket pin', resolveTarget(pinned, '/Users/x/elsewhere', [socketInst, energica]).match, 'env');
	eq('env pin resolves the window', resolveTarget(pinned, '/Users/x/elsewhere', [socketInst, energica]).instance.workspace, '/Users/x/src/pottagold');
	eq('env port pin', resolveTarget({ BROWSER_BRIDGE_PORT: '3789' }, '/Users/x/elsewhere', [energica]).endpoints, [{ port: 3789 }]);
	eq('ignores a junk env port', resolveTarget({ BROWSER_BRIDGE_PORT: 'nope' }, '/Users/x/src/energica-tool', [energica]).match, 'cwd');
	// A discovered instance is authoritative: no silent 3788 fallback appended,
	// because 3788 is a different workspace's bridge in a multi-window setup.
	eq('discovered socket only', resolveTarget({}, '/Users/x/src/pottagold', [socketInst, energica]).endpoints, [{ socketPath: '/tmp/a.sock' }]);
	eq('nothing discovered uses the default port', resolveTarget({}, '/Users/x/src', []).endpoints, [{ port: 3788 }]);

	// resolveTarget: a window whose extension host started this session wins over the cwd.
	const host = inst('', { pid: 500, port: 3793, startedAt: '2026-08-18T11:00:00.000Z' });
	const chain = (...pids) => new Map(pids.map(pid => [pid, undefined]));
	eq('an ancestor extension host wins over a cwd match', resolveTarget({}, '/Users/x/src/energica-tool', [energica, host], chain(40, 500)).instance.port, 3793);
	eq('and says so', resolveTarget({}, '/Users/x/src/energica-tool', [energica, host], chain(500)).match, 'process');
	eq('an env pin still wins over a process match', resolveTarget(pinned, '/Users/x/elsewhere', [socketInst, host], chain(500)).match, 'env');
	eq('no ancestor among the windows routes by cwd', resolveTarget({}, '/Users/x/src/energica-tool', [energica, host], chain(40)).match, 'cwd');
	// The own window wins where the cwd match or the newest window would pick another one.
	const newer = inst('/Users/x/other', { pid: 600, port: 3800, startedAt: '2026-08-19T09:00:00.000Z' });
	eq('own window without a folder wins over the newest window', resolveTarget({}, '/Users/x/elsewhere', [host, newer], chain(500)).instance.port, 3793);
	const olderSame = inst('/Users/x/src/energica-tool', { pid: 501, port: 3801, startedAt: '2026-08-16T09:00:00.000Z' });
	eq('same folder in 2 windows: the own, older window wins', resolveTarget({}, '/Users/x/src/energica-tool', [olderSame, energica], chain(501)).instance.port, 3801);
	const parentFolder = inst('/Users/x/src', { pid: 502, port: 3803 });
	eq('own window wins over a window whose folder contains the cwd more narrowly', resolveTarget({}, '/Users/x/src/energica-tool', [parentFolder, energica], chain(502)).instance.port, 3803);
	// A crashed window's file whose PID a newer process reuses: its bridge started before that process.
	const hostStart = Date.parse('2026-08-18T10:59:50.000Z');
	eq('a file written after the process started matches', resolveTarget({}, '/Users/x/elsewhere', [host], new Map([[500, hostStart]])).match, 'process');
	eq('a file older than the process is skipped', resolveTarget({}, '/Users/x/src/energica-tool', [energica, host], new Map([[500, Date.parse('2026-08-18T12:00:00.000Z')]])).match, 'cwd');

	// parentChain: walk the process table upward from the parent.
	const ps = '    1     0\n  300     1\n  500   300\n  700   500\n  800   700\n  999   999\n';
	eq('collects every ancestor up to PID 1', [...parentChain(ps, 800).keys()], [800, 700, 500, 300]);
	eq('stops on a cycle', [...parentChain(ps, 999).keys()], [999]);
	eq('a PID missing from the table has no chain', [...parentChain(ps, 4242).keys()], []);
	// Windows: a parent created after its child is a reused PID, not the parent.
	const win32 = '4 0 100\n600 4 200\n610 600 300\n620 610 250\n';
	eq('follows parents created earlier, with their creation times', [...parentChain(win32, 610)], [[610, 300], [600, 200], [4, 100]]);
	eq('stops at a parent created later', [...parentChain(win32, 620).keys()], [620]);
	eq('elapsed mm:ss', elapsedMs('05:07'), 307_000);
	eq('elapsed dd-hh:mm:ss', elapsedMs('2-03:04:05'), (2 * 86_400 + 3 * 3600 + 4 * 60 + 5) * 1000);

	// ancestors() reads the real process table: `ps` on macOS and Linux, PowerShell on Windows.
	// A parent process waits 2.5s, so that its age stands out from the 1s resolution of `ps`,
	// then runs ancestors() in a child and reports its own PID and start time with the chain.
	const ancestorsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ibm-ancestors-'));
	const bundle = path.join(ancestorsDir, 'instances.cjs');
	await esbuild.build({ entryPoints: ['src/instances.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent' });
	const parentScript = path.join(ancestorsDir, 'parent.cjs');
	fs.writeFileSync(parentScript, `
		const { execFileSync } = require('child_process');
		const started = Date.now() - process.uptime() * 1000;
		const child = 'require(process.argv[1]).ancestors().then(chain => console.log(JSON.stringify([...chain])))';
		setTimeout(() => {
			const chain = execFileSync(process.execPath, ['-e', child, process.argv[2]], { encoding: 'utf-8' });
			console.log(JSON.stringify({ pid: process.pid, started, chain: JSON.parse(chain) }));
		}, 2500);
	`);
	const parent = JSON.parse(execFileSync(process.execPath, [parentScript, bundle], { encoding: 'utf-8' }));
	const parentCreated = new Map(parent.chain).get(parent.pid);
	eq('the chain of a child process contains its parent', new Map(parent.chain).has(parent.pid), true);
	eq('with the creation time of the parent', Math.abs(parentCreated - parent.started) < 1500, true);

	// The note: only when the choice was genuinely ambiguous.
	const ambiguous = resolveTarget({}, '/Users/x/src/electrolyte-natrium', [magnesium, energica]);
	const note = foreignWindowNote(ambiguous);
	eq('warns on a fallback with several windows', typeof note, 'string');
	eq('names the window that got the call', note.includes('/Users/x/src/energica-tool'), true);
	eq('names the caller directory', note.includes('/Users/x/src/electrolyte-natrium'), true);
	eq('silent on a cwd match', foreignWindowNote(resolveTarget({}, '/Users/x/src/energica-tool', [energica, magnesium])), null);
	// One window open: the age fallback is the ordinary case, not an accident.
	eq('silent with a single window', foreignWindowNote(resolveTarget({}, '/Users/x/elsewhere', [energica])), null);
	eq('silent on an env pin', foreignWindowNote(resolveTarget(pinned, '/Users/x/elsewhere', [socketInst, energica])), null);

	// readInstances: a window that died leaves its file behind until swept.
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ibm-instances-'));
	fs.writeFileSync(path.join(dir, 'live.json'), JSON.stringify(inst('/Users/x/live', { pid: 100 })));
	fs.writeFileSync(path.join(dir, 'dead.json'), JSON.stringify(inst('/Users/x/dead', { pid: 200 })));
	fs.writeFileSync(path.join(dir, 'corrupt.json'), '{ not json');
	fs.writeFileSync(path.join(dir, 'odd.json'), JSON.stringify(inst({}, { pid: 101 })));
	fs.writeFileSync(path.join(dir, 'ignore.txt'), 'not an instance file');
	eq('skips dead and corrupt instances', readInstances(dir, pid => pid === 100).map(i => i.workspace), ['/Users/x/live']);
	eq('a non-string workspace becomes "no workspace"', readInstances(dir, pid => pid === 101).map(i => i.workspace), ['']);
	eq('missing dir is not an error', readInstances(path.join(dir, 'nope')), []);
	fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- clients
{
	section('ClientRegistry — per-session active tab, ownership, and the fallback-path lease');
	const { ClientRegistry, leaseBusyError, FALLBACK_LEASE_TTL_MS } = await load('src/clients.ts');

	// Active-tab resolution
	{
		const reg = new ClientRegistry();
		eq('unknown client, no fallback, resolves to nothing', reg.resolveActive('a', new Set(['t1']), null), null);
		eq('unknown client falls back on the single-tab path', reg.resolveActive('a', new Set(['t1']), 't1'), 't1');

		reg.setActive('a', 't1');
		eq('own active tab wins, no fallback needed', reg.resolveActive('a', new Set(['t1', 't2']), 't2'), 't1');
		eq('never another client\'s tab even without one of its own', reg.resolveActive('b', new Set(['t1']), null), null);

		eq('active tab that closed drops out', reg.resolveActive('a', new Set(['t2']), null), null);
	}

	// Ownership
	{
		const reg = new ClientRegistry();
		eq('unclaimed tab has no owner', reg.owner('t1'), undefined);
		reg.claimIfUnowned('t1', 'a');
		eq('first claim wins', reg.owner('t1'), 'a');
		reg.claimIfUnowned('t1', 'b');
		eq('a later claim on an owned tab is a no-op', reg.owner('t1'), 'a');
		reg.setOwner('t1', 'b');
		eq('setOwner reassigns outright (unlike claimIfUnowned)', reg.owner('t1'), 'b');

		// "the most recent other tab it owns": falls back to an owned tab once
		// the active one is gone, most-recently-claimed first.
		reg.setOwner('t2', 'c');
		reg.setOwner('t3', 'c');
		eq('falls back to the most recently claimed owned tab', reg.resolveActive('c', new Set(['t2', 't3']), null), 't3');
		reg.setActive('c', 't2');
		eq('an explicitly active tab still wins over ownership recency', reg.resolveActive('c', new Set(['t2', 't3']), null), 't2');
	}

	// Removing a tab (closed / revoked / untracked)
	{
		const reg = new ClientRegistry();
		reg.setActive('a', 't1');
		reg.setOwner('t1', 'a');
		reg.setOwner('t2', 'a');
		reg.removeTab('t1');
		eq('removed tab loses its owner', reg.owner('t1'), undefined);
		eq('removed active tab clears to null, not silently to another owned tab', reg.activeTabId('a'), null);
		eq('other ownership untouched', reg.owner('t2'), 'a');
		eq('falls back to the surviving owned tab once active is gone', reg.resolveActive('a', new Set(['t2']), null), 't2');
	}

	// Fallback-path lease
	{
		const reg = new ClientRegistry();
		const t0 = 1_000_000;
		eq('first controlling call claims the lease', reg.claimLease('a', t0), { ok: true });
		eq('the same client refreshes its own lease', reg.claimLease('a', t0 + 1000), { ok: true });
		const blocked = reg.claimLease('b', t0 + 2000);
		eq('a different client is refused while the lease is live', blocked, { ok: false, since: t0 + 1000 });
		// A blocked attempt has no side effect: the lease is still 'a's, unmoved.
		eq('a refused claim does not steal the lease', reg.claimLease('b', t0 + 2000), { ok: false, since: t0 + 1000 });
	}
	{
		// touchLease: refreshes only the current holder, never a bystander.
		const reg = new ClientRegistry();
		const t0 = 1_000_000;
		reg.claimLease('a', t0);
		reg.touchLease('b', t0 + 3000); // b does not hold it — no-op
		eq('touchLease is a no-op for a client that does not hold the lease', reg.claimLease('b', t0 + 3000).ok, false);
		reg.touchLease('a', t0 + 3000); // a refreshes its own
		eq('touchLease refreshes the holder\'s lease', reg.claimLease('b', t0 + 3000 + FALLBACK_LEASE_TTL_MS - 1).ok, false);
	}
	{
		// Past the TTL from the last refresh, the tab is up for grabs again.
		const reg = new ClientRegistry();
		const t0 = 1_000_000;
		reg.claimLease('a', t0);
		eq('lease expires after the TTL', reg.claimLease('b', t0 + FALLBACK_LEASE_TTL_MS + 1), { ok: true });
	}
	{
		// release() frees a held lease immediately, without waiting out the TTL.
		const reg = new ClientRegistry();
		const t0 = 1_000_000;
		reg.claimLease('a', t0);
		reg.release('a');
		eq('release frees a held lease immediately', reg.claimLease('b', t0 + 1), { ok: true });
	}
	{
		// The client cap evicts the least-recently-used session, not the
		// oldest busy one, and takes its ownership claims with it.
		const reg = new ClientRegistry();
		reg.setOwner('t1', 'a');
		for (let i = 0; i < 199; i++) reg.setActive(`c${i}`, 'x');
		reg.setActive('a', 't1');
		reg.setActive('late', 'x');
		eq('a recently used client survives the cap', reg.activeTabId('a'), 't1');
		eq('the least-recently-used client is evicted', reg.activeTabId('c0'), null);
		for (let i = 0; i < 200; i++) reg.setActive(`d${i}`, 'x');
		eq('an evicted client loses its ownership claims', reg.owner('t1'), undefined);
	}
	{
		// The lease guards the one fallback tab; once that tab is gone, the
		// next session must be able to drive the tab it relaunches.
		const reg = new ClientRegistry();
		const t0 = 1_000_000;
		reg.claimLease('a', t0);
		reg.removeTab('tab-main');
		eq('closing the fallback tab frees its lease', reg.claimLease('b', t0 + 1), { ok: true });
	}

	// release() also drops ownership and active-tab state
	{
		const reg = new ClientRegistry();
		reg.setActive('a', 't1');
		reg.setOwner('t1', 'a');
		reg.setOwner('t2', 'a');
		reg.release('a');
		eq('released client has no active tab', reg.activeTabId('a'), null);
		eq('released client\'s ownership claims are gone', [reg.owner('t1'), reg.owner('t2')], [undefined, undefined]);
	}

	// leaseBusyError: pure formatting, checked without the HTTP layer.
	eq('reports a fresh lease in seconds', leaseBusyError(0, 15_000).includes('15s ago'), true);
	eq('reports an older lease in minutes', leaseBusyError(0, 3 * 60_000).includes('3m ago'), true);
	eq('names the two ways it frees up', leaseBusyError(0, 0).includes('frees up when that session ends or after 5 minutes idle'), true);
}

// ------------------------------------------------------------- claude-config
{
	section('readClaudeConfig — never treat an unreadable ~/.claude.json as empty');
	const { readClaudeConfig } = await load('src/claude-config.ts');
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ibm-claude-config-'));
	const file = name => path.join(dir, name);
	try {
		eq('a missing file starts fresh', await readClaudeConfig(file('missing.json')), {});

		fs.writeFileSync(file('ok.json'), JSON.stringify({ projects: { a: 1 }, mcpServers: {} }));
		eq('a valid file is returned as-is', await readClaudeConfig(file('ok.json')), { projects: { a: 1 }, mcpServers: {} });

		// The failures that used to come back as {} and get written over the
		// user's real config: Claude Code mid-write, hand-edited, or BOM'd.
		fs.writeFileSync(file('partial.json'), '{"projects": {"a": 1');
		eq('a truncated file is refused', await readClaudeConfig(file('partial.json')), null);
		fs.writeFileSync(file('comma.json'), '{"projects": {},}');
		eq('a trailing comma is refused', await readClaudeConfig(file('comma.json')), null);
		fs.writeFileSync(file('bom.json'), '﻿{"projects": {}}');
		eq('a BOM is refused', await readClaudeConfig(file('bom.json')), null);
		fs.writeFileSync(file('array.json'), '[]');
		eq('a non-object top level is refused', await readClaudeConfig(file('array.json')), null);
		eq('a directory (EISDIR) is refused, not treated as missing', await readClaudeConfig(dir), null);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

// ------------------------------------------------- cdp-tab: event buffering
{
	section('CDPTab buffers — redirects and duplicate download events');
	const { CDPTab } = await load('src/cdp-tab.ts');
	const newTab = () => new CDPTab('t', { appendLine() {} });
	// handleEvent is private in TS only; driving it exercises the real routing.
	const emit = (tab, method, params) => tab.handleEvent(method, params);
	const request = (requestId, url, redirectResponse) => ({
		requestId, type: 'Document', request: { method: 'GET', url },
		...(redirectResponse ? { redirectResponse } : {}),
	});

	{
		const tab = newTab();
		emit(tab, 'Network.requestWillBeSent', request('r1', 'http://x.com/'));
		emit(tab, 'Network.requestWillBeSent', request('r1', 'https://x.com/', { status: 301, statusText: 'Moved Permanently' }));
		emit(tab, 'Network.responseReceived', { requestId: 'r1', response: { status: 200, statusText: 'OK' } });
		eq('each redirect hop gets its own status', tab.network.map(e => [e.url, e.status]), [['http://x.com/', 301], ['https://x.com/', 200]]);
	}

	{
		// The first hop is evicted while the second is still in flight: the
		// eviction must not take the live hop's map slot with it.
		const tab = newTab();
		emit(tab, 'Network.requestWillBeSent', request('r1', 'http://x.com/'));
		for (let i = 0; i < 199; i++) emit(tab, 'Network.requestWillBeSent', request(`f${i}`, `https://x.com/f${i}`));
		emit(tab, 'Network.requestWillBeSent', request('r1', 'https://x.com/', { status: 302, statusText: 'Found' }));
		emit(tab, 'Network.responseReceived', { requestId: 'r1', response: { status: 200, statusText: 'OK' } });
		eq('buffer stays capped', tab.network.length, 200);
		eq('evicting an old hop keeps the live hop recording', tab.network.at(-1).status, 200);
	}

	{
		const tab = newTab();
		const begin = { guid: 'g1', url: 'https://x.com/a.zip', suggestedFilename: 'a.zip' };
		emit(tab, 'Page.downloadWillBegin', begin);
		emit(tab, 'Browser.downloadWillBegin', begin);
		emit(tab, 'Browser.downloadProgress', { guid: 'g1', state: 'completed', totalBytes: 10, receivedBytes: 10 });
		eq('Page.* + Browser.* announce one download once', tab.downloads.length, 1);
		eq('the single entry receives progress', tab.downloads[0].state, 'completed');
	}
}

// ------------------------------------------------------ http-server: endpoint
{
	section('bridge endpoint — the bridge answers over its platform transport (unix socket / named pipe)');
	const { socketPathFor, ensureSocketsDir } = await load('src/extension.ts');
	const { BridgeServer } = await load('src/http-server.ts');
	await ensureSocketsDir();
	const socketPath = socketPathFor(`unit-test-${process.pid}`);
	const server = new BridgeServer({}, { appendLine() {} });
	await server.startOnSocket(socketPath);
	try {
		const status = await new Promise((resolve, reject) => {
			const req = http.get({ socketPath, path: '/unit-test', timeout: 5000 }, res => { res.resume(); resolve(res.statusCode); });
			req.on('timeout', () => req.destroy(new Error('no response within 5s')));
			req.on('error', reject);
		});
		eq('a request over the endpoint gets an HTTP response', status, 404);
	} finally {
		await server.stop();
	}
}

// -------------------------------------------------------------- window size
{
	section('CDPTab window size — a page sees its own size as the window size (#32)');
	const { CDPTab } = await load('src/cdp-tab.ts');
	const tab = new CDPTab('tab-test', { appendLine() {} });
	const sent = [];
	tab._pageSessionId = 'page';
	tab._browserTabSession = {
		sendMessage: async m => { sent.push(m); tab.handleMessage({ id: m.id, result: { identifier: '7' } }); },
		close: async () => {},
	};
	await tab.reportPageSizeAsWindowSize();
	eq('registered for later pages and run in the current one', sent.map(m => m.method), ['Page.addScriptToEvaluateOnNewDocument', 'Runtime.evaluate']);

	const run = (real, page, screen = { width: 2056, height: 1329 }) => {
		const window = { innerWidth: page[0], innerHeight: page[1] };
		['outerWidth', 'outerHeight'].forEach((name, i) => Object.defineProperty(window, name, { configurable: true, get: () => real[i] }));
		window.top = window;
		const runScript = () => new Function('window', 'screen', sent[0].params.source)(window, screen);
		runScript();
		runScript();
		return window;
	};
	const page = run([2056, 1254], [1341, 1144]);
	eq('the window size is the page size, also when the script runs twice', [page.outerWidth, page.outerHeight], [1341, 1144]);
	page.innerWidth = 900;
	eq('and follows a resize', page.outerWidth, 900);
	page.outerWidth = 5;
	eq('a page can still overwrite it', page.outerWidth, 5);
	const phone = run([390, 844], [980, 2121], { width: 390, height: 844 });
	eq('under mobile emulation it stays the device size', [phone.outerWidth, phone.outerHeight], [390, 844]);

	await tab.disconnect();
	eq('the registration is removed on disconnect', [sent.at(-1).method, sent.at(-1).params], ['Page.removeScriptToEvaluateOnNewDocument', { identifier: '7' }]);
}

// ------------------------------------------------------------------ dialogs
{
	section('CDPTab dialogs — an open dialog fails page commands at once instead of after the timeout');
	const { CDPTab, BridgeServer } = await load("export { CDPTab } from './src/cdp-tab'; export { BridgeServer } from './src/http-server';");
	const newTab = () => {
		const tab = new CDPTab('tab-test', { appendLine() {} });
		const sent = [];
		tab._browserTabSession = { sendMessage: async m => { sent.push(m); }, close: async () => {} };
		tab._pageSessionId = 'page';
		return { tab, sent, reply: (m, result = {}) => tab.handleMessage({ id: m.id, result }) };
	};
	const opening = { type: 'confirm', message: 'sure?', defaultPrompt: '' };
	const outcome = p => p.then(() => 'resolved', err => err.message);

	{
		const { tab, sent, reply } = newTab();
		const evaluate = outcome(tab.send('Runtime.evaluate', {}));
		const network = outcome(tab.send('Network.enable'));
		tab.handleEvent('Page.javascriptDialogOpening', opening);
		eq('a command that waits for the page fails with the dialog text', (await evaluate).includes('confirm dialog open: "sure?"'), true);
		eq('a new page command is refused without being sent', [(await outcome(tab.send('Runtime.evaluate', {}))).includes('sure?'), sent.length], [true, 2]);
		reply(sent[1]);
		eq('a command the browser process handles is not affected', await network, 'resolved');
		eq('a confirm has no default text', tab.dialog, { type: 'confirm', message: 'sure?' });

		const queued = outcome(tab.send('Input.dispatchMouseEvent', {}, { queueBehindDialog: true }));
		const answer = tab.answerDialog(true);
		eq('the answer is sent', [sent[3].method, sent[3].params], ['Page.handleJavaScriptDialog', { accept: true }]);
		tab.handleEvent('Page.javascriptDialogClosed', {});
		tab.handleEvent('Page.javascriptDialogOpening', { type: 'prompt', message: 'name?', defaultPrompt: 'x' });
		reply(sent[3]);
		await answer;
		eq('a dialog that opens before the answer returns is kept', tab.dialog, { type: 'prompt', message: 'name?', defaultPrompt: 'x' });
		reply(sent[2]);
		eq('queued input is not refused by a dialog', await queued, 'resolved');
		const accept = tab.answerDialog(true);
		eq('accepting a prompt without a text keeps the pre-filled one', sent[4].params, { accept: true, promptText: 'x' });
		reply(sent[4]);
		await accept;
	}
	{
		const { tab, sent } = newTab();
		tab.handleEvent('Page.javascriptDialogOpening', opening);
		const answer = outcome(tab.answerDialog(false));
		tab.handleMessage({ id: sent[0].id, error: { message: 'No dialog is showing' } });
		eq('answering a dialog that is gone reports the error', await answer, 'No dialog is showing');
		eq('and clears it, so the tab is usable again', tab.dialog, null);

		tab.handleEvent('Page.javascriptDialogOpening', opening);
		const failed = outcome(tab.answerDialog(false));
		tab.handleMessage({ id: sent[1].id, error: { message: 'Transport error' } });
		await failed;
		eq('after any other error the dialog can still be answered', tab.dialog?.message, 'sure?');
	}
	{
		const { tab, sent } = newTab();
		tab.handleEvent('Page.javascriptDialogOpening', opening);
		await tab.setTitlePrefix('(1) ');
		eq('the title is not touched while a dialog is open', sent.length, 0);
		tab.handleEvent('Page.javascriptDialogClosed', {});
		eq('and marked when it closes', [sent.length, sent[0]?.params.expression.includes('(1) ')], [1, true]);
	}
	{
		// Runs /click-like steps against a page that opens a dialog at step `at`.
		const run = async (at, between = false) => {
			const { tab, sent, reply } = newTab();
			tab._browserTabSession.sendMessage = async m => {
				sent.push(m);
				if (m.params?.expression === '0') { reply(m); return; }
				if (sent.length === at) {
					if (between) reply(m);
					tab.handleEvent('Page.javascriptDialogOpening', opening);
				} else if (!tab.dialog) { reply(m); }
			};
			const release = { method: 'up', params: {} };
			const result = await BridgeServer.prototype.sendInput.call({}, tab, [{ method: 'move', params: {} }, { method: 'down', params: {}, release }, release]);
			return [result.sent, Boolean(result.dialog), sent.map(m => m.method).filter(m => m !== 'Runtime.evaluate')];
		};
		{
			const { tab, sent, reply } = newTab();
			tab._browserTabSession.sendMessage = async m => { sent.push(m); if (m.method !== 'move') reply(m); };
			const result = await BridgeServer.prototype.sendInput.call({}, tab, [{ method: 'move', params: {}, maxWaitMs: 5 }, { method: 'down', params: {} }]);
			eq('a move the page does not confirm does not hold up the press', [result.sent, sent.map(m => m.method)], [2, ['move', 'down', 'Runtime.evaluate']]);
			tab.pending.forEach(p => p.resolve());
		}
		{
			const { tab, sent } = newTab();
			const running = BridgeServer.prototype.sendInput.call({}, tab, [{ method: 'move', params: {}, maxWaitMs: 5 }, { method: 'down', params: {}, release: { method: 'up', params: {} } }]);
			await new Promise(resolve => setTimeout(resolve, 30));
			tab.handleEvent('Page.javascriptDialogOpening', { type: 'confirm', message: 'hover' });
			const result = await running;
			eq('a dialog from an unconfirmed move means the press was dropped', [result.sent, result.dialog.message, sent.map(m => m.method)], [1, 'hover', ['move', 'down']]);
		}
		{
			const { tab, sent, reply } = newTab();
			tab._browserTabSession.sendMessage = async m => {
				sent.push(m);
				if (m.method === 'move') setTimeout(() => tab.pending.get(m.id).reject(new Error('late')), 15);
				else if (m.method === 'down') setTimeout(() => reply(m), 30);
				else reply(m);
			};
			const outcome = await BridgeServer.prototype.sendInput.call({}, tab, [{ method: 'move', params: {}, maxWaitMs: 5 }, { method: 'down', params: {} }]).catch(err => err.message);
			eq('a move that fails after its wait fails the call', outcome, 'late');
		}
		{
			const steps = [{ params: { type: 'mouseMoved' } }, { params: { type: 'mousePressed' } }];
			const limits = async value => (await BridgeServer.prototype.limitMoves.call({}, { send: async () => ({ result: { value } }) }, steps)).map(s => s.maxWaitMs);
			eq('only moves in a hidden page get a limited wait', [await limits('hidden'), await limits('visible')], [[50, undefined], [undefined, undefined]]);
		}
		eq('no dialog: every step is sent once', await run(0), [3, false, ['move', 'down', 'up']]);
		eq('a dialog on hover stops before the press, without a stray release', await run(1), [1, true, ['move']]);
		eq('a dialog on press queues the release', await run(2), [2, true, ['move', 'down', 'up']]);
		eq('a dialog right after the press does too', await run(2, true), [2, true, ['move', 'down', 'up']]);
		eq('a dialog on release does not send a second one', await run(3), [3, true, ['move', 'down', 'up']]);
	}
}

// ------------------------------------------------------------------ key notes
{
	section('forwardedKeyNote — which keys VS Code takes over');
	const { forwardedKeyNote } = await load('src/input.ts');
	eq('a plain key has no note', forwardedKeyNote('Enter', ['Shift']), undefined);
	eq('Escape names the versions', forwardedKeyNote('Escape', []).includes('1.151 and older'), true);
	eq('an F-key gets the general note', forwardedKeyNote('F5', []).includes('keybindings'), true);
	eq('a chord gets the general note', forwardedKeyNote('Escape', ['Meta']).includes('keybindings'), true);
}

// ------------------------------------------------------------------ manifest
{
	section('manifest — every contributed command is registered and every setting is read');
	const manifest = JSON.parse(fs.readFileSync('package.json', 'utf-8'));
	const source = fs.readdirSync('src')
		.filter(file => file.endsWith('.ts'))
		.map(file => fs.readFileSync(path.join('src', file), 'utf-8'))
		.join('\n');
	// extension.ts registers each command through `registerCmd('<name>', …)`, under both namespaces.
	for (const { command } of manifest.contributes.commands) {
		const name = command.slice(command.indexOf('.') + 1);
		eq(`command ${command} is registered`, source.includes(`registerCmd('${name}'`) || source.includes(`registerCommand('${command}'`), true);
	}
	// A setting is read with `get`, `inspect` or `migratedGet`: by its full key, or by its
	// short key on a configuration scoped to the namespace.
	for (const key of [manifest.contributes.configuration].flat().flatMap(c => Object.keys(c.properties ?? {}))) {
		const name = key.slice(key.indexOf('.') + 1);
		const read = new RegExp(`\\b(get|inspect|migratedGet)(<[^>]*>)?\\('(${key}|${name})'`);
		eq(`setting ${key} is read`, read.test(source), true);
	}
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
	console.log(`${failures} FAILED`);
	process.exit(1);
}
