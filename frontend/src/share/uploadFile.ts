/**
 * @file uploadFile.ts
 * @description Sends one file to a file request: small files in a multipart request (with progress), larger ones through the resumable tus endpoint in 8 MB chunks. Resolves when the server has stored the file; rejects with a message a person can read.
 * Based on docs/api/sharing.md
 *
 * No sign-in is involved: the request's token is the only credential, sent in the path (batch) or the upload metadata (tus).
 * Used by: the file request page.
 */

/** Files smaller than this go in one request. */
export const BATCH_LIMIT = 4 * 1024 * 1024;
const CHUNK = 8 * 1024 * 1024;

export interface UploadHandlers {
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

function messageOf(text: string, fallback: string): string {
  try {
    const body = JSON.parse(text) as { message?: string };
    if (body.message) return body.message;
  } catch {
    // Not JSON: the fallback stands.
  }
  return fallback;
}

function sendBatch(token: string, uploader: string, file: File, { onProgress, signal }: UploadHandlers): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/public/r/${encodeURIComponent(token)}/upload`);
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    xhr.onerror = () => reject(new Error('Could not reach the server. Check your connection.'));
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'));
    xhr.onload = () => {
      if (xhr.status !== 200) {
        reject(new Error(messageOf(xhr.responseText, 'The file could not be sent')));
        return;
      }
      try {
        const body = JSON.parse(xhr.responseText) as { results: { status: string; error?: string }[] };
        const result = body.results[0];
        if (result && result.status === 'error') reject(new Error(result.error ?? 'The file could not be stored'));
        else resolve();
      } catch {
        reject(new Error('The server answered in a way we did not expect'));
      }
    };
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    // The sender's name comes first, so the server can place the file before it reads its bytes.
    const body = new FormData();
    body.append('name', uploader);
    body.append('files', file, file.name);
    xhr.send(body);
  });
}

async function sendResumable(token: string, uploader: string, file: File, { onProgress, signal }: UploadHandlers): Promise<void> {
  const { Upload } = await import('tus-js-client');
  await new Promise<void>((resolve, reject) => {
    const upload = new Upload(file, {
      endpoint: '/api/public/r-tus/',
      chunkSize: CHUNK,
      retryDelays: [0, 1000, 3000],
      metadata: { name: file.name, filetype: file.type, requestToken: token, uploader },
      onProgress: (sent, total) => onProgress(total > 0 ? sent / total : 0),
      onError: (error) => {
        const response = 'originalResponse' in error ? (error as { originalResponse?: { getBody: () => string } }).originalResponse : undefined;
        reject(new Error(response ? messageOf(response.getBody(), 'The file could not be sent') : 'The upload was interrupted. Check your connection.'));
      },
      onSuccess: () => resolve(),
    });
    signal.addEventListener('abort', () => void upload.abort(), { once: true });
    upload.start();
  });
}

export function uploadFile(token: string, uploader: string, file: File, handlers: UploadHandlers): Promise<void> {
  return file.size < BATCH_LIMIT ? sendBatch(token, uploader, file, handlers) : sendResumable(token, uploader, file, handlers);
}
