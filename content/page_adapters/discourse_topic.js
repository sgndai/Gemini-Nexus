(function () {
    const SUPPORTED_HOSTS = new Set(['linux.do', 'connect.linux.do', 'idcflare.com']);
    const REQUEST_TIMEOUT_MS = 20000;
    const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
    const POST_BATCH_SIZE = 200;
    const DEFAULT_TOP_LIKED_COUNT = 30;
    const UNIT_PREVIEW_LIMIT = 120;
    let topicCache = null;
    let cacheDirty = false;
    let cacheObserverInstalled = false;

    class DiscourseTopicAdapterError extends Error {
        constructor(message, code = 'DISCOURSE_TOPIC_ADAPTER_ERROR') {
            super(message);
            this.name = 'DiscourseTopicAdapterError';
            this.code = code;
            this.adapter = 'discourse';
        }
    }

    function toUrl(value = window.location.href) {
        try {
            return value instanceof URL ? value : new URL(String(value), window.location.href);
        } catch {
            return null;
        }
    }

    function isSupportedHost(hostname = '') {
        const normalized = String(hostname || '').toLowerCase();
        return SUPPORTED_HOSTS.has(normalized);
    }

    function extractTopicId(value = window.location.href) {
        const url = toUrl(value);
        if (!url || !isSupportedHost(url.hostname)) return null;
        const match =
            /\/nested\/topic\/(\d+)/i.exec(url.pathname) ||
            /\/topic\/(\d+)/i.exec(url.pathname) ||
            /\/t\/(?:[^/]+\/)?(\d+)(?:\/|$)/i.exec(url.pathname);
        return match ? match[1] : null;
    }

    function matches(value = window.location.href) {
        const url = toUrl(value);
        return Boolean(url && isSupportedHost(url.hostname) && extractTopicId(url));
    }

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function getRequestOptions() {
        const csrf = document.querySelector('meta[name="csrf-token"]')?.content;
        const headers = {
            'x-requested-with': 'XMLHttpRequest',
        };
        if (csrf) headers['x-csrf-token'] = csrf;
        return { headers };
    }

    async function fetchJson(url, options = {}) {
        let lastError = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
            try {
                const response = await fetch(url, {
                    credentials: 'include',
                    ...options,
                    signal: controller.signal,
                });
                if (response.ok) return await response.json();

                const error = new DiscourseTopicAdapterError(
                    `Discourse request failed (HTTP ${response.status}).`,
                    `DISCOURSE_HTTP_${response.status}`
                );
                lastError = error;
                if (!RETRYABLE_STATUS.has(response.status) || attempt === 2) throw error;

                const retryAfterSeconds = Number(response.headers.get('retry-after'));
                await sleep(
                    retryAfterSeconds > 0
                        ? retryAfterSeconds * 1000
                        : Math.min(500 * 2 ** attempt, 3000)
                );
            } catch (error) {
                if (error?.name === 'AbortError') {
                    lastError = new DiscourseTopicAdapterError(
                        'Discourse topic request timed out.',
                        'DISCOURSE_REQUEST_TIMEOUT'
                    );
                } else {
                    lastError = error;
                }
                if (attempt === 2 || error instanceof DiscourseTopicAdapterError) {
                    throw lastError;
                }
                await sleep(Math.min(500 * 2 ** attempt, 3000));
            } finally {
                clearTimeout(timeout);
            }
        }
        throw lastError || new DiscourseTopicAdapterError('Unable to read Discourse topic.');
    }

    function absoluteUrl(value) {
        const raw = String(value || '').trim();
        if (!raw) return '';
        try {
            return new URL(raw, window.location.origin).href;
        } catch {
            return raw;
        }
    }

    function topicBaseUrl(topicId, slug = '') {
        const cleanedSlug = String(slug || '').trim();
        return cleanedSlug
            ? `${window.location.origin}/t/${encodeURIComponent(cleanedSlug)}/${topicId}`
            : `${window.location.origin}/t/${topicId}`;
    }

    function nodeContainsTopicPost(node) {
        if (!node || node.nodeType !== 1) return false;
        return Boolean(
            node.matches?.('article[data-post-id], .topic-post, [data-post-id]') ||
            node.querySelector?.('article[data-post-id], .topic-post, [data-post-id]')
        );
    }

    function installCacheInvalidationObserver() {
        if (cacheObserverInstalled) return;
        cacheObserverInstalled = true;
        window.addEventListener('popstate', () => {
            cacheDirty = true;
        });
        if (typeof MutationObserver === 'undefined' || !document.documentElement) return;
        const observer = new MutationObserver((mutations) => {
            const changed = mutations.some((mutation) =>
                [...mutation.addedNodes, ...mutation.removedNodes].some(nodeContainsTopicPost)
            );
            if (changed) cacheDirty = true;
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
    }

    function getLikeCount(post) {
        const actions = Array.isArray(post?.actions_summary) ? post.actions_summary : [];
        const like = actions.find((action) => Number(action?.id) === 2);
        return Number(like?.count) || 0;
    }

    function getReactionStats(post) {
        return (Array.isArray(post?.reactions) ? post.reactions : [])
            .map((reaction) => ({
                id: String(reaction?.id || ''),
                type: String(reaction?.type || ''),
                count: Number(reaction?.count) || 0,
            }))
            .filter((reaction) => reaction.id && reaction.count > 0);
    }

    function extractPolls(post) {
        return (Array.isArray(post?.polls) ? post.polls : [])
            .map((poll) => ({
                name: String(poll?.name || 'poll'),
                type: String(poll?.type || 'regular'),
                voters: Number(poll?.voters) || 0,
                options: (Array.isArray(poll?.options) ? poll.options : [])
                    .map((option) => ({
                        label: String(option?.html || '')
                            .replace(/<[^>]+>/g, '')
                            .trim(),
                        votes: Number(option?.votes) || 0,
                    }))
                    .filter((option) => option.label),
            }))
            .filter((poll) => poll.options.length > 0);
    }

    function isDecorativeImage(url) {
        return /\/user_avatar\/|\/emoji\/|\.svg(?:$|[?#])/i.test(String(url || ''));
    }

    function codeFence(code, language = '') {
        const source = String(code || '').replace(/\n$/, '');
        const longestRun = (source.match(/`+/g) || []).reduce(
            (maximum, run) => Math.max(maximum, run.length),
            2
        );
        const fence = '`'.repeat(Math.max(3, longestRun + 1));
        return `${fence}${language}\n${source}\n${fence}`;
    }

    function cookedToMarkdown(cookedHtml, assetMap, postNumber) {
        const parser = new DOMParser();
        const documentValue = parser.parseFromString(String(cookedHtml || ''), 'text/html');
        const root = documentValue.body;

        function serialize(node, inPre = false) {
            if (!node) return '';
            if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
            if (node.nodeType !== Node.ELEMENT_NODE) return '';

            const element = node;
            const tag = element.tagName.toLowerCase();
            if (element.matches('.post-menu-area, .topic-map, .onebox-avatar')) return '';
            if (tag === 'br') return '\n';

            if (tag === 'img') {
                const parentLink = element.closest('a.lightbox, a[href]');
                const rawUrl =
                    parentLink?.getAttribute('href') ||
                    element.getAttribute('data-src') ||
                    element.getAttribute('src') ||
                    '';
                const url = absoluteUrl(rawUrl);
                if (!url || isDecorativeImage(url)) return '';
                const alt = String(element.getAttribute('alt') || 'image')
                    .replace(/[\[\]]/g, '')
                    .trim();
                if (!assetMap.has(url)) {
                    assetMap.set(url, {
                        id: `discourse-image-${postNumber}-${assetMap.size + 1}`,
                        kind: 'image',
                        url,
                        name: alt || `post-${postNumber}-image`,
                        postNumber,
                    });
                }
                return `\n![${alt || 'image'}](${url})\n`;
            }

            if (tag === 'a') {
                if (element.querySelector('img')) {
                    return [...element.childNodes].map((child) => serialize(child, inPre)).join('');
                }
                const text = [...element.childNodes]
                    .map((child) => serialize(child, inPre))
                    .join('')
                    .trim();
                const url = absoluteUrl(element.getAttribute('href') || '');
                if (!url) return text;
                return text && text !== url ? `[${text}](${url})` : url;
            }

            if (tag === 'pre') {
                const code = element.querySelector('code');
                const className = code?.getAttribute('class') || '';
                const language = (className.match(/lang(?:uage)?-([a-z0-9_+-]+)/i) || [])[1] || '';
                return `\n${codeFence(code?.textContent || element.textContent || '', language)}\n\n`;
            }

            if (tag === 'code') {
                if (inPre) return element.textContent || '';
                const content = String(element.textContent || '').replace(/\n/g, ' ');
                const ticks = '`'.repeat(
                    Math.max(1, ((content.match(/`+/g) || [''])[0] || '').length + 1)
                );
                return content ? `${ticks}${content}${ticks}` : '';
            }

            if (tag === 'blockquote') {
                const inner = [...element.childNodes]
                    .map((child) => serialize(child, inPre))
                    .join('')
                    .trim();
                return inner
                    ? `\n${inner
                          .split('\n')
                          .map((line) => `> ${line}`)
                          .join('\n')}\n\n`
                    : '';
            }

            if (/^h[1-6]$/.test(tag)) {
                const level = Math.min(6, Number(tag.slice(1)) + 3);
                const text = String(element.textContent || '').trim();
                return text ? `\n${'#'.repeat(level)} ${text}\n\n` : '';
            }

            if (tag === 'li') {
                const inner = [...element.childNodes]
                    .map((child) => serialize(child, inPre))
                    .join('')
                    .trim();
                return inner ? `- ${inner}\n` : '';
            }

            if (tag === 'ul' || tag === 'ol') {
                return `\n${[...element.childNodes]
                    .map((child) => serialize(child, inPre))
                    .join('')}\n`;
            }

            if (tag === 'p') {
                const inner = [...element.childNodes]
                    .map((child) => serialize(child, inPre))
                    .join('')
                    .trim();
                return inner ? `${inner}\n\n` : '\n';
            }

            if (tag === 'table') {
                const rows = [...element.querySelectorAll('tr')].map((row) =>
                    [...row.querySelectorAll('th,td')].map((cell) =>
                        String(cell.textContent || '')
                            .replace(/\s+/g, ' ')
                            .trim()
                    )
                );
                if (rows.length === 0) return '';
                const width = Math.max(...rows.map((row) => row.length));
                const normalizedRows = rows.map((row) => [
                    ...row,
                    ...Array(Math.max(0, width - row.length)).fill(''),
                ]);
                const header = normalizedRows[0];
                const lines = [
                    `| ${header.join(' | ')} |`,
                    `| ${header.map(() => '---').join(' | ')} |`,
                    ...normalizedRows.slice(1).map((row) => `| ${row.join(' | ')} |`),
                ];
                return `\n${lines.join('\n')}\n\n`;
            }

            if (tag === 'details') {
                const summary = element.querySelector(':scope > summary')?.textContent?.trim();
                const content = [...element.childNodes]
                    .filter(
                        (child) =>
                            child.nodeType !== Node.ELEMENT_NODE || child.tagName !== 'SUMMARY'
                    )
                    .map((child) => serialize(child, inPre))
                    .join('')
                    .trim();
                return `\n${summary ? `**${summary}**\n\n` : ''}${content}\n\n`;
            }

            if (tag === 'del' || tag === 's' || tag === 'strike') {
                const inner = [...element.childNodes]
                    .map((child) => serialize(child, inPre))
                    .join('');
                return inner ? `~~${inner}~~` : '';
            }

            const nextInPre = inPre || tag === 'pre';
            return [...element.childNodes].map((child) => serialize(child, nextInPre)).join('');
        }

        return [...root.childNodes]
            .map((node) => serialize(node, false))
            .join('')
            .replace(/\r\n/g, '\n')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }

    function plainTextFromCooked(cookedHtml) {
        const parser = new DOMParser();
        const documentValue = parser.parseFromString(String(cookedHtml || ''), 'text/html');
        documentValue
            .querySelectorAll('script,style,.post-menu-area')
            .forEach((node) => node.remove());
        return String(documentValue.body?.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function extractCodeBlocks(cookedHtml) {
        const parser = new DOMParser();
        const documentValue = parser.parseFromString(String(cookedHtml || ''), 'text/html');
        return [...documentValue.querySelectorAll('pre code')].map((element) => ({
            language:
                (String(element.getAttribute('class') || '').match(
                    /lang(?:uage)?-([a-z0-9_+-]+)/i
                ) || [])[1] || '',
            content: String(element.textContent || ''),
        }));
    }

    function extractImageCount(cookedHtml) {
        const parser = new DOMParser();
        const documentValue = parser.parseFromString(String(cookedHtml || ''), 'text/html');
        return [...documentValue.querySelectorAll('img')].filter((element) => {
            const url = absoluteUrl(
                element.closest('a.lightbox, a[href]')?.getAttribute('href') ||
                    element.getAttribute('data-src') ||
                    element.getAttribute('src') ||
                    ''
            );
            return url && !isDecorativeImage(url);
        }).length;
    }

    function buildReplyCountMap(posts) {
        const counts = new Map();
        for (const post of posts) {
            const parent = Number(post?.reply_to_post_number) || 0;
            if (parent > 0) counts.set(parent, (counts.get(parent) || 0) + 1);
        }
        return counts;
    }

    function hasConclusionSignal(text) {
        return /(总结|结论|所以|因此|建议|推荐|最终|解决|已解决|可行|不建议|坑|注意|关键|重点|原因|复盘)/i.test(
            text || ''
        );
    }

    function hasProblemSignal(text) {
        return /(报错|错误|异常|失败|bug|error|exception|traceback|failed|timeout|无法|不能|崩溃|复现|环境|版本|依赖)/i.test(
            text || ''
        );
    }

    function scorePostImportance(post, replyCountMap) {
        const text = String(post?.plainText || '');
        const compactLength = text.replace(/\s+/g, '').length;
        const likeCount = Number(post?.likeCount) || 0;
        const boostCount = Number(post?.boostCount) || 0;
        const reactionTotal = (post?.reactionStats || []).reduce(
            (sum, reaction) => sum + (Number(reaction.count) || 0),
            0
        );
        const replyReceived = replyCountMap.get(post.postNumber) || 0;
        const codeCount = post.codeBlocks.length;
        const signals = [];
        let score = 0;
        if (likeCount > 0) {
            score += Math.min(34, Math.round(Math.log2(likeCount + 1) * 8));
            signals.push(`👍${likeCount}`);
        }
        if (boostCount > 0) {
            score += Math.min(24, boostCount * 10);
            signals.push(`🚀${boostCount}`);
        }
        if (reactionTotal > 0) {
            score += Math.min(18, Math.round(Math.log2(reactionTotal + 1) * 5));
            signals.push(`反应${reactionTotal}`);
        }
        if (replyReceived > 0) {
            score += Math.min(22, replyReceived * 5);
            signals.push(`被回复${replyReceived}`);
        }
        if (post.isMainPost) {
            score += 12;
            signals.push('楼主/主楼');
        }
        if (codeCount > 0) {
            score += Math.min(20, codeCount * 8);
            signals.push(`代码${codeCount}`);
        }
        if (post.imageCount > 0) {
            score += 8;
            signals.push('图片');
        }
        if (post.polls.length > 0) {
            score += 7;
            signals.push('投票');
        }
        if (/<a\b|https?:\/\//i.test(post.cooked || text)) {
            score += 4;
            signals.push('链接');
        }
        if (hasProblemSignal(text)) {
            score += 9;
            signals.push('问题/报错');
        }
        if (hasConclusionSignal(text)) {
            score += 9;
            signals.push('结论/建议');
        }
        if (compactLength >= 800) {
            score += 14;
            signals.push('长内容');
        } else if (compactLength >= 300) {
            score += 8;
            signals.push('中长内容');
        } else if (compactLength < 20 && likeCount === 0 && boostCount === 0) {
            score -= 8;
            signals.push('短水楼');
        }
        return { score: Math.max(0, Math.round(score)), signals };
    }

    function enrichPosts(topic, rawPosts) {
        const byNumber = new Map(rawPosts.map((post) => [Number(post.post_number), post]));
        const replyCountMap = buildReplyCountMap(rawPosts);
        const posts = rawPosts.map((post) => {
            const postNumber = Number(post.post_number) || 0;
            const replyTarget = byNumber.get(Number(post.reply_to_post_number) || 0);
            const reactionStats = getReactionStats(post);
            const enriched = {
                id: String(post.id || postNumber),
                postNumber,
                username: String(post.username || ''),
                name: String(post.name || ''),
                createdAt: post.created_at || null,
                updatedAt: post.updated_at || null,
                cooked: String(post.cooked || ''),
                plainText: plainTextFromCooked(post.cooked || ''),
                likeCount: getLikeCount(post),
                reactionStats,
                reactionSummary: reactionStats
                    .map((reaction) => `${reaction.id}:${reaction.count}`)
                    .join(', '),
                reactionTotal: reactionStats.reduce(
                    (sum, reaction) => sum + (Number(reaction.count) || 0),
                    0
                ),
                boostCount: Array.isArray(post.boosts) ? post.boosts.length : 0,
                replyToPostNumber: Number(post.reply_to_post_number) || 0,
                replyToUsername: String(replyTarget?.username || ''),
                replyReceivedCount: replyCountMap.get(postNumber) || 0,
                codeBlocks: extractCodeBlocks(post.cooked || ''),
                imageCount: extractImageCount(post.cooked || ''),
                polls: extractPolls(post),
                isMainPost: postNumber === 1,
                isOp: postNumber === 1 || String(post.username || '') === topic.opUsername,
                raw: post,
            };
            const importance = scorePostImportance(enriched, replyCountMap);
            enriched.importanceScore = importance.score;
            enriched.importanceSignals = importance.signals;
            return enriched;
        });
        return posts.sort((left, right) => left.postNumber - right.postNumber);
    }

    async function fetchAllPosts(topicId) {
        const requestOptions = getRequestOptions();
        const [idData, mainData] = await Promise.all([
            fetchJson(
                `${window.location.origin}/t/${topicId}/post_ids.json?post_number=0&limit=99999`,
                requestOptions
            ),
            fetchJson(`${window.location.origin}/t/${topicId}.json`, requestOptions),
        ]);
        const postIds = Array.isArray(idData?.post_ids) ? [...idData.post_ids] : [];
        const firstPost = mainData?.post_stream?.posts?.[0];
        if (firstPost?.id && !postIds.includes(firstPost.id)) postIds.unshift(firstPost.id);
        if (postIds.length === 0 && Array.isArray(mainData?.post_stream?.stream)) {
            postIds.push(...mainData.post_stream.stream);
        }

        const postMap = new Map();
        if (firstPost) postMap.set(firstPost.id, firstPost);
        for (let offset = 0; offset < postIds.length; offset += POST_BATCH_SIZE) {
            const chunk = postIds.slice(offset, offset + POST_BATCH_SIZE);
            const query = chunk
                .map((postId) => `post_ids[]=${encodeURIComponent(postId)}`)
                .join('&');
            const data = await fetchJson(
                `${window.location.origin}/t/${topicId}/posts.json?${query}&include_suggested=false`,
                requestOptions
            );
            for (const post of data?.post_stream?.posts || []) {
                if (post?.id) postMap.set(post.id, post);
            }
        }

        const opUsername = String(
            mainData?.details?.created_by?.username || firstPost?.username || ''
        );
        const topic = {
            topicId: String(topicId),
            title: String(mainData?.title || document.title || 'Untitled topic'),
            category:
                String(mainData?.category_name || '') ||
                String(document.querySelector('.badge-category__name')?.textContent || '').trim(),
            tags: Array.isArray(mainData?.tags)
                ? mainData.tags.map(String)
                : [...document.querySelectorAll('.discourse-tag')]
                      .map((element) => String(element.textContent || '').trim())
                      .filter(Boolean),
            url: topicBaseUrl(topicId, mainData?.slug || ''),
            slug: String(mainData?.slug || ''),
            opUsername,
            views: Number(mainData?.views) || 0,
            replyCount: Number(mainData?.reply_count) || 0,
            likeCount: Number(mainData?.like_count) || 0,
            createdAt: mainData?.created_at || null,
            lastPostedAt: mainData?.last_posted_at || null,
            highestPostNumber: Number(mainData?.highest_post_number) || 0,
            postsCount: Number(mainData?.posts_count) || postMap.size,
            siteName:
                window.location.hostname === 'linux.do'
                    ? 'LinuxDo'
                    : window.location.hostname === 'connect.linux.do'
                      ? 'LinuxDo Connect'
                      : window.location.hostname === 'idcflare.com'
                        ? 'IDC Flare'
                        : 'Discourse',
        };
        const rawPosts = [...postMap.values()].sort(
            (left, right) => Number(left.post_number) - Number(right.post_number)
        );
        return { topic, posts: enrichPosts(topic, rawPosts) };
    }

    async function loadTopic(topicId, options = {}) {
        installCacheInvalidationObserver();
        const cacheKey = `${window.location.origin}:${topicId}`;
        if (
            options.forceRefresh !== true &&
            !cacheDirty &&
            topicCache?.cacheKey === cacheKey &&
            topicCache.topic &&
            Array.isArray(topicCache.posts)
        ) {
            return topicCache;
        }
        const data = await fetchAllPosts(topicId);
        topicCache = {
            cacheKey,
            ...data,
            snapshotKey: `${topicId}:${data.topic.highestPostNumber}:${data.topic.lastPostedAt || ''}:${data.posts.length}`,
            loadedAt: Date.now(),
        };
        cacheDirty = false;
        return topicCache;
    }

    function normalizeSelection(selection, posts) {
        const requested = selection && typeof selection === 'object' ? selection : {};
        const modes = new Set([
            'top-liked',
            'all',
            'recent',
            'range',
            'op-only',
            'liked',
            'min-likes',
            'author',
            'keyword',
            'manual',
            'important',
        ]);
        const total = posts.length;
        const start = Math.max(1, Number(requested.start) || 1);
        const end = Math.max(start, Number(requested.end) || posts.at(-1)?.postNumber || start);
        const availableIds = new Set(posts.map((post) => `post-${post.id}`));
        return {
            mode: modes.has(requested.mode) ? requested.mode : 'top-liked',
            count: Math.max(1, Math.min(9999, Number(requested.count) || DEFAULT_TOP_LIKED_COUNT)),
            start,
            end,
            minLikes: Math.max(1, Number(requested.minLikes) || 1),
            author: String(requested.author || '').trim(),
            keyword: String(requested.keyword || '').trim(),
            unitIds: Array.isArray(requested.unitIds)
                ? [...new Set(requested.unitIds.map(String))].filter((id) => availableIds.has(id))
                : [],
            manualSort: ['floor', 'likes', 'importance'].includes(requested.manualSort)
                ? requested.manualSort
                : 'floor',
            includeReplyAncestors: requested.includeReplyAncestors === true,
        };
    }

    function addReplyAncestors(selectedPosts, allPosts) {
        const byNumber = new Map(allPosts.map((post) => [post.postNumber, post]));
        const selected = new Map(selectedPosts.map((post) => [post.postNumber, post]));
        for (const post of [...selected.values()]) {
            let parentNumber = post.replyToPostNumber;
            const visited = new Set();
            while (parentNumber > 0 && !visited.has(parentNumber)) {
                visited.add(parentNumber);
                const parent = byNumber.get(parentNumber);
                if (!parent) break;
                selected.set(parent.postNumber, parent);
                parentNumber = parent.replyToPostNumber;
            }
        }
        return [...selected.values()];
    }

    function selectPosts(posts, selection) {
        const opPost =
            posts.find((post) => post.isMainPost === true || post.postNumber === 1) ||
            posts.find((post) => post.isOp);
        let selected = [];
        if (selection.mode === 'all') {
            selected = [...posts];
        } else if (selection.mode === 'recent') {
            selected = posts.slice(Math.max(0, posts.length - selection.count));
        } else if (selection.mode === 'range') {
            selected = posts.filter(
                (post) => post.postNumber >= selection.start && post.postNumber <= selection.end
            );
        } else if (selection.mode === 'op-only') {
            selected = posts.filter((post) => post.isOp);
        } else if (selection.mode === 'liked') {
            selected = posts.filter((post) => post.likeCount > 0);
        } else if (selection.mode === 'min-likes') {
            selected = posts.filter((post) => post.likeCount >= selection.minLikes);
        } else if (selection.mode === 'author') {
            const author = selection.author.toLowerCase();
            selected = author
                ? posts.filter(
                      (post) =>
                          post.username.toLowerCase() === author ||
                          post.name.toLowerCase() === author
                  )
                : [];
        } else if (selection.mode === 'keyword') {
            const keyword = selection.keyword.toLowerCase();
            selected = keyword
                ? posts.filter((post) => post.plainText.toLowerCase().includes(keyword))
                : [];
        } else if (selection.mode === 'manual') {
            const ids = new Set(selection.unitIds);
            selected = posts.filter((post) => ids.has(`post-${post.id}`));
        } else if (selection.mode === 'important') {
            selected = [...posts]
                .sort(
                    (left, right) =>
                        right.importanceScore - left.importanceScore ||
                        left.postNumber - right.postNumber
                )
                .slice(0, selection.count);
        } else {
            const topLiked = posts
                .filter((post) => !post.isMainPost && post.postNumber !== 1 && post.likeCount > 0)
                .sort(
                    (left, right) =>
                        right.likeCount - left.likeCount || left.postNumber - right.postNumber
                )
                .slice(0, selection.count);
            selected = opPost ? [opPost, ...topLiked] : topLiked;
        }

        if (selection.includeReplyAncestors) selected = addReplyAncestors(selected, posts);
        return [...new Map(selected.map((post) => [post.postNumber, post])).values()].sort(
            (left, right) => left.postNumber - right.postNumber
        );
    }

    function summarizeText(value, limit = UNIT_PREVIEW_LIMIT) {
        const normalized = String(value || '')
            .replace(/\s+/g, ' ')
            .trim();
        return normalized.length <= limit
            ? normalized
            : `${normalized.slice(0, Math.max(0, limit - 1))}…`;
    }

    function buildPostUnits(posts) {
        return posts.map((post) => ({
            id: `post-${post.id}`,
            index: post.postNumber,
            postNumber: post.postNumber,
            label: `#${post.postNumber} ${post.username || post.name || ''}`.trim(),
            preview: summarizeText(post.plainText),
            searchText: `${post.username} ${post.name} ${post.plainText}`,
            username: post.username,
            name: post.name,
            isMainPost: post.isMainPost,
            isOp: post.isOp,
            likeCount: post.likeCount,
            boostCount: post.boostCount,
            reactionTotal: post.reactionTotal,
            reactionSummary: post.reactionSummary,
            replyReceivedCount: post.replyReceivedCount,
            replyToPostNumber: post.replyToPostNumber,
            importanceScore: post.importanceScore,
            importanceSignals: post.importanceSignals,
            messageCount: 1,
            userMessageCount: 1,
            assistantMessageCount: 0,
            characterCount: post.plainText.length,
            assetCount: post.imageCount,
        }));
    }

    function selectionDescription(selection, selectedPosts) {
        const selectedNonOp = selectedPosts.filter((post) => post.postNumber !== 1).length;
        if (selection.mode === 'top-liked') return `main + top liked ${selectedNonOp}`;
        if (selection.mode === 'all') return 'all posts';
        if (selection.mode === 'recent') return `recent ${selectedPosts.length}`;
        if (selection.mode === 'range') return `posts ${selection.start}-${selection.end}`;
        if (selection.mode === 'op-only') return 'original poster only';
        if (selection.mode === 'liked') return 'all liked posts';
        if (selection.mode === 'min-likes') return `likes >= ${selection.minLikes}`;
        if (selection.mode === 'author') return `author ${selection.author}`;
        if (selection.mode === 'keyword') return `keyword ${selection.keyword}`;
        if (selection.mode === 'manual') return `selected ${selectedPosts.length}`;
        if (selection.mode === 'important') return `top important ${selectedPosts.length}`;
        return selection.mode;
    }

    function renderPolls(polls) {
        if (!polls.length) return '';
        const lines = ['**Poll results**'];
        for (const poll of polls) {
            lines.push(
                `- ${poll.type === 'multiple' ? 'Multiple choice' : 'Single choice'} · ${poll.voters} voters`
            );
            for (const option of poll.options) {
                lines.push(`  - ${option.label}: ${option.votes}`);
            }
        }
        return lines.join('\n');
    }

    function topicToMarkdown(snapshot, requestedSelection = null) {
        const { topic, posts } = snapshot;
        const selection = normalizeSelection(requestedSelection, posts);
        const selectedPosts = selectPosts(posts, selection);
        const assetMap = new Map();
        const sections = [
            `# ${topic.siteName} Topic`,
            `- Title: ${topic.title}`,
            `- Topic ID: ${topic.topicId}`,
            `- URL: ${topic.url}`,
            topic.category ? `- Category: ${topic.category}` : '',
            topic.tags.length ? `- Tags: ${topic.tags.join(', ')}` : '',
            topic.opUsername ? `- Original poster: @${topic.opUsername}` : '',
            `- Selected posts: ${selectedPosts.length}/${posts.length}`,
            `- Selection: ${selectionDescription(selection, selectedPosts)}`,
        ].filter(Boolean);

        for (const post of selectedPosts) {
            const badges = [
                post.isOp ? 'OP' : '',
                post.likeCount ? `👍${post.likeCount}` : '',
                post.boostCount ? `🚀${post.boostCount}` : '',
                post.reactionSummary ? `reactions ${post.reactionSummary}` : '',
                post.replyReceivedCount ? `replies ${post.replyReceivedCount}` : '',
            ].filter(Boolean);
            sections.push(
                `## #${post.postNumber} · @${post.username || 'unknown'}${badges.length ? ` · ${badges.join(' · ')}` : ''}`
            );
            if (post.replyToPostNumber > 0) {
                sections.push(
                    `> Reply to #${post.replyToPostNumber}${post.replyToUsername ? ` @${post.replyToUsername}` : ''}`
                );
            }
            if (post.createdAt) sections.push(`> Posted: ${post.createdAt}`);
            const body = cookedToMarkdown(post.cooked, assetMap, post.postNumber);
            sections.push(body || '(No textual content)');
            const polls = renderPolls(post.polls);
            if (polls) sections.push(polls);
        }

        return {
            markdown: `${sections.join('\n\n').trim()}\n`,
            selection,
            selectedPosts,
            units: buildPostUnits(posts),
            assets: [...assetMap.values()],
        };
    }

    async function extract(options = {}) {
        const startedAt = performance.now();
        const topicId = extractTopicId();
        if (!topicId) {
            throw new DiscourseTopicAdapterError(
                'Open a supported Discourse topic before reading the page.',
                'DISCOURSE_TOPIC_ID_MISSING'
            );
        }
        const snapshot = await loadTopic(topicId, options);
        const converted = topicToMarkdown(snapshot, options.selection || null);
        const selectedNonOpCount = converted.selectedPosts.filter(
            (post) => post.postNumber !== 1
        ).length;
        const selectedLikedCount = converted.selectedPosts.filter(
            (post) => post.likeCount > 0
        ).length;
        const metadata = {
            topicId: snapshot.topic.topicId,
            title: snapshot.topic.title,
            siteName: snapshot.topic.siteName,
            category: snapshot.topic.category,
            tags: snapshot.topic.tags,
            opUsername: snapshot.topic.opUsername,
            selectedPostCount: converted.selectedPosts.length,
            selectedReplyPostCount: selectedNonOpCount,
            totalPostCount: snapshot.posts.length,
            likedPostCount: snapshot.posts.filter((post) => post.likeCount > 0).length,
            selectedLikedPostCount: selectedLikedCount,
            totalLikeCount: snapshot.posts.reduce(
                (total, post) => total + (Number(post.likeCount) || 0),
                0
            ),
            highestPostNumber: snapshot.topic.highestPostNumber,
            characterCount: converted.markdown.length,
            assetCount: converted.assets.length,
            readDurationMs: Math.round(performance.now() - startedAt),
            selection: converted.selection,
            snapshotKey: snapshot.snapshotKey,
            selectionKind: 'discourse-posts',
        };
        if (typeof options.onAssetsCollected === 'function') {
            await options.onAssetsCollected(converted.assets, {
                adapter: 'discourse',
                metadata,
            });
        }
        return {
            content: converted.markdown,
            adapter: 'discourse',
            metadata,
            units: converted.units,
            selection: converted.selection,
            snapshotKey: snapshot.snapshotKey,
            assets: converted.assets,
            complete: true,
        };
    }

    window.GeminiDiscourseTopicPageAdapter = {
        id: 'discourse',
        matches,
        extract,
        extractTopicId,
        fetchAllPosts,
        normalizeSelection,
        selectPosts,
        buildPostUnits,
        topicToMarkdown,
        scorePostImportance,
    };
})();
