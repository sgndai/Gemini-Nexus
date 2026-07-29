function triggerDownload(url, filename) {
    const safeFilename = filename || 'download.txt';
    const downloadLink = document.createElement('a');
    downloadLink.href = url;
    downloadLink.download = safeFilename;
    document.body.appendChild(downloadLink);

    try {
        downloadLink.click();
        return safeFilename;
    } finally {
        document.body.removeChild(downloadLink);
    }
}

export function downloadFile(url, filename) {
    return triggerDownload(url, filename);
}

export function downloadText(text, filename, contentType = 'text/plain') {
    const safeFilename = filename || 'download.txt';
    const blob = new Blob([text], { type: contentType || 'text/plain' });
    const url = URL.createObjectURL(blob);

    try {
        triggerDownload(url, safeFilename);
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return safeFilename;
    } catch (error) {
        URL.revokeObjectURL(url);
        throw error;
    }
}
