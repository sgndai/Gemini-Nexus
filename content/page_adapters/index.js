(function () {
    function normalizeText(text) {
        return String(text || '')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }

    function getAdapters() {
        return [window.GeminiChatGptPageAdapter, window.GeminiDiscourseTopicPageAdapter].filter(
            (adapter) => adapter && typeof adapter.matches === 'function'
        );
    }

    async function extract(options = {}) {
        const adapter = getAdapters().find((candidate) => candidate.matches(window.location.href));
        if (adapter) return await adapter.extract(options);

        const content = normalizeText(document.body?.innerText || document.body?.textContent || '');
        return {
            content,
            adapter: 'generic',
            metadata: {
                title: document.title || '',
                characterCount: content.length,
            },
            assets: [],
            complete: false,
        };
    }

    window.GeminiPageAdapters = {
        extract,
        getAdapters,
    };
})();
