// Page side of public/assets/sw.js: returns a WritableStream whose bytes land
// in the browser's download manager as a file named `name`.

async function worker(baseURI) {
  const reg = await navigator.serviceWorker.register(baseURI + '/assets/sw.js');
  const sw = reg.active || reg.waiting || reg.installing;
  if (sw.state !== 'activated') {
    await new Promise(resolve => sw.addEventListener('statechange', () => sw.state === 'activated' && resolve()));
  }
  return sw;
}

export async function saveStream(baseURI, name, size) {
  const sw = await worker(baseURI);
  const id = crypto.randomUUID();
  const { port1, port2 } = new MessageChannel();

  let pulls = 0;
  let notify = null;
  let aborted = false;
  const ready = new Promise(resolve => {
    port1.onmessage = ({ data }) => {
      if (data === 'ready') return resolve();
      if (data === 'abort') aborted = true; else pulls++;
      if (notify) notify();
    };
  });
  sw.postMessage({ id, name, size, port: port2 }, [port2]);
  await ready;

  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.src = `${ baseURI }/assets/sw/${ id }/${ encodeURIComponent(name) }`;
  document.body.appendChild(frame);

  const waitForPull = async () => {
    while (pulls === 0 && !aborted) await new Promise(resolve => { notify = resolve; });
    if (aborted) throw new Error('Download cancelled');
    pulls--;
  };

  return new WritableStream({
    async write(chunk) {
      await waitForPull();
      port1.postMessage(chunk, [chunk.buffer]);
    },
    close() {
      port1.postMessage(null);
      setTimeout(() => frame.remove(), 60000);
    },
    abort() {
      port1.postMessage(false);
      frame.remove();
    }
  });
}
