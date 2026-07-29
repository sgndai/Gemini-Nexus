const SENSITIVE_KEY =
    /^(authorization|cookie|set-cookie|x-api-key|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|token|secret|password)$/i;

function redactText(value) {
    return String(value || '')
        .replace(/\b(Bearer\s+)[^\s,"']+/gi, '$1[REDACTED]')
        .replace(
            /([?&](?:key|api_key|access_token|refresh_token|token|secret|password)=)[^&#\s]+/gi,
            '$1[REDACTED]'
        );
}

function sanitize(value, seen = new WeakSet()) {
    if (typeof value === 'string') return redactText(value);
    if (!value || typeof value !== 'object') return value;
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    if (Array.isArray(value)) return value.map((item) => sanitize(item, seen));
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
            key,
            SENSITIVE_KEY.test(key) ? '[REDACTED]' : sanitize(item, seen),
        ])
    );
}

export function formatLogDownloadText(logs = [], diagnostics = {}) {
    const header = [
        '# Gemini Nexus Diagnostic Log',
        `Exported: ${new Date().toISOString()}`,
        '',
        '## Runtime diagnostics',
        JSON.stringify(sanitize(diagnostics), null, 2),
        '',
        `## Captured logs (${logs.length})`,
    ];
    const lines = logs.map((log) => {
        const safe = sanitize(log || {});
        const time = new Date(safe.timestamp || Date.now()).toISOString();
        const dataStr = safe.data ? ` | Data: ${JSON.stringify(safe.data)}` : '';
        return `[${time}] [${safe.level || 'INFO'}] [${safe.context || 'Unknown'}] ${safe.message || ''}${dataStr}`;
    });
    if (lines.length === 0)
        lines.push('(No captured logs. Runtime diagnostics are included above.)');
    return [...header, ...lines, ''].join('\n');
}
