// Streaming download sink for end-to-end encrypted files.
//
// The download page decrypts in JavaScript, but the browser's download
// manager only accepts a URL. This worker turns a MessagePort into a
// Response: the page registers a download under assets/sw/<id>/<name>, opens
// that URL, and feeds decrypted chunks over the port. Each chunk is requested
// with a 'pull' message so the page never runs ahead of the disk.

const downloads = new Map();

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('message', event => {
  const { id, name, size, port } = event.data;
  downloads.set(id, { name, size, port });
  port.postMessage('ready');
});

self.addEventListener('fetch', event => {
  const match = new URL(event.request.url).pathname.match(/\/assets\/sw\/([^/]+)\//);
  if (!match || !downloads.has(match[1])) return;
  const { name, size, port } = downloads.get(match[1]);
  downloads.delete(match[1]);

  const stream = new ReadableStream({
    pull(controller) {
      return new Promise(resolve => {
        port.onmessage = ({ data }) => {
          if (data === null) controller.close();
          else if (data === false) controller.error(new Error('Download aborted'));
          else controller.enqueue(data);
          resolve();
        };
        port.postMessage('pull');
      });
    },
    cancel() {
      port.postMessage('abort');
    }
  });

  event.respondWith(new Response(stream, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(size),
      'Content-Disposition': `attachment; filename*=UTF-8''${ encodeURIComponent(name) }`,
      'Content-Security-Policy': "default-src 'none'",
      'X-Content-Type-Options': 'nosniff'
    }
  }));
});
