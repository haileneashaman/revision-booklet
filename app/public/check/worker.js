// Classic Web Worker loaded from a file: echoes a sum back to the page.
self.onmessage = function (e) {
  self.postMessage(e.data.a + e.data.b);
};
