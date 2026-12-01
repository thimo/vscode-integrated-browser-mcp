/**
 * Smoke test for the shipped MCP server: spawns the built `dist/mcp-server.mjs`
 * and checks that it answers an MCP `initialize` over stdio. A crash at startup,
 * or a stray write to stdout before the reply, fails it.
 *
 * Run with `npm run test:smoke`, after a build (`npm run package` or `npm run compile`).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const SERVER = 'dist/mcp-server.mjs';
if (!fs.existsSync(SERVER)) {
	console.log(`FAIL ${SERVER} is missing. Build it first with \`npm run package\`.`);
	process.exit(1);
}

const child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'inherit'] });

/** Ends the test. Kills the server instead of closing stdin, so that it does not contact a running bridge on exit. */
const finish = failure => {
	clearTimeout(timer);
	child.kill('SIGKILL');
	console.log(failure ? `FAIL ${failure}` : 'MCP server answers initialize over stdio');
	process.exit(failure ? 1 : 0);
};
const timer = setTimeout(() => finish('no response to initialize within 10s'), 10_000);

child.on('exit', code => finish(`server exited with code ${code} before answering`));

let stdout = '';
child.stdout.setEncoding('utf-8');
child.stdout.on('data', chunk => {
	stdout += chunk;
	const newline = stdout.indexOf('\n');
	if (newline === -1) return;
	let message;
	try {
		message = JSON.parse(stdout.slice(0, newline));
	} catch {
		finish(`first stdout line is not JSON-RPC: ${stdout.slice(0, newline)}`);
		return;
	}
	if (message.id !== 1 || !message.result?.serverInfo?.name) {
		finish(`unexpected response: ${JSON.stringify(message)}`);
		return;
	}
	finish();
});

child.stdin.write(JSON.stringify({
	jsonrpc: '2.0',
	id: 1,
	method: 'initialize',
	params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-smoke', version: '0' } },
}) + '\n');
