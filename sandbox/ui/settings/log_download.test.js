import { describe, expect, it } from 'vitest';
import { formatLogDownloadText } from './log_download.js';

describe('log download helpers', () => {
    it('includes runtime diagnostics and log entries', () => {
        const output = formatLogDownloadText(
            [
                {
                    timestamp: '2026-01-02T03:04:05.000Z',
                    level: 'info',
                    context: 'ui',
                    message: 'hello',
                    data: { a: 1 },
                },
            ],
            { extensionVersion: '5.1.0.2' }
        );

        expect(output).toContain('# Gemini Nexus Diagnostic Log');
        expect(output).toContain('"extensionVersion": "5.1.0.2"');
        expect(output).toContain('[2026-01-02T03:04:05.000Z] [info] [ui] hello | Data: {"a":1}');
    });

    it('exports an empty-log diagnostic file and redacts secrets', () => {
        const output = formatLogDownloadText([], {
            token: 'secret-token',
            url: 'https://example.test/?api_key=query-secret',
        });

        expect(output).toContain('(No captured logs. Runtime diagnostics are included above.)');
        expect(output).toContain('[REDACTED]');
        expect(output).not.toContain('secret-token');
        expect(output).not.toContain('query-secret');
    });
});
