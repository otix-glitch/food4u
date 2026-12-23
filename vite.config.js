import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// On Windows, a terminal can report the project path with a lowercase drive letter ("c:\...").
// Vite then fails to match index.html's inline scripts and answers with a 500, so normalize it.
const root = process.cwd().replace(/^[a-z]:/, (drive) => drive.toUpperCase());

export default defineConfig({
	root,
	build: {
		rollupOptions: {
			input: {
				main: resolve(root, 'index.html'),
				admin: resolve(root, 'admin.html')
			}
		}
	},
	server: {
		allowedHosts: ['.trycloudflare.com'],
		proxy: {
			'/api': 'http://127.0.0.1:3001'
		}
	},
	preview: {
		proxy: {
			'/api': 'http://127.0.0.1:3001'
		}
	}
});
